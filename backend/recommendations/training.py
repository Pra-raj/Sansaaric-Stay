"""Offline jobs for the recommendation system (runs inside the reco worker).

- ``build_cooccurrence``    : event-weighted item–item matrix -> shared cache
- ``build_ctr``             : 30-day impression/click aggregates -> shared cache
- ``build_features_cache``  : HotelFeatures extraction -> shared cache
- ``rotate_metrics``        : nightly conversion snapshot, first-touch attribution

Events are written straight to ``TrackingEvent`` by the HTTP intake, so there
is no buffer to drain. Everything here is deliberately single-threaded and
holds one DB connection — the Supabase pooler allowance is small (docs §10.1).
"""
import logging
from datetime import timedelta

from django.core.cache import cache
from django.db.models import Count
from django.utils import timezone

from . import engines
from . import features as features_module
from .models import MetricSnapshot, TrackingEvent

logger = logging.getLogger(__name__)

COOC_MAX_PEERS_PER_ROW = 500

SURFACES = ("home", "similar", "search", "feed", "detail", "saved", "other")
ATTRIBUTION_WINDOW_DAYS = 7
CTR_WINDOW_DAYS = 30



# --- interaction weights (shared between co-occurrence and the gate) ---------


def _subject_key(user_id, anon_key):
    """Bookings/reviews key on the user; events may key on the anon device."""
    return f"u:{user_id}" if user_id else f"a:{str(anon_key or '')}"


def interactions_map(item_type: str = "hotel") -> dict[str, dict[str, float]]:
    """``{subject_key: {item_id: signed_weight}}`` from all three signal sources.

    Bookings/reviews keep the engine's exact semantics (status/rating weights,
    recency-decayed). Tracked events add their smaller weights for the same
    subject, so the matrix sees browsing intent, not just purchases.
    """
    cfg = engines.config()
    from bookings.models import Booking
    from reviews.models import Review

    weights: dict[str, dict[str, float]] = {}

    def subject(user_id, anon_key=None):
        return weights.setdefault(_subject_key(user_id, anon_key), {})

    for booking in (
        Booking.objects.select_related("room")
        .filter(room__hotel__isnull=False)
        .values_list("user_id", "room__hotel_id", "status", "check_in")
    ):
        user_id, hotel_id, status, check_in = booking
        bump = subject(user_id, None)
        signed = engines.BOOKING_WEIGHTS.get(status, 0.5) * engines._recency_weight(
            check_in, cfg["RECENCY_HALF_LIFE_DAYS"]
        )
        bump[str(hotel_id)] = bump.get(str(hotel_id), 0.0) + signed

    for review in Review.objects.values_list("user_id", "hotel_id", "rating", "created_at"):
        user_id, hotel_id, rating, created_at = review
        bump = subject(user_id, None)
        signed = engines.REVIEW_WEIGHTS.get(rating, 1.0) * engines._recency_weight(
            created_at, cfg["RECENCY_HALF_LIFE_DAYS"]
        )
        bump[str(hotel_id)] = bump.get(str(hotel_id), 0.0) + signed

    signals = TrackingEvent.objects.filter(
        item_type=item_type,
        created_at__gte=timezone.now() - timedelta(days=engines.EVENT_HORIZON_DAYS),
    ).values_list("user_id", "anon_key", "item_id", "action", "created_at")
    if item_type == "hotel":
        event_weights = cfg.get("EVENT_DONE_WEIGHT", engines.EVENT_DONE_WEIGHT)
    else:
        event_weights = cfg.get("REEL_EVENT_DONE_WEIGHT", engines.REEL_EVENT_DONE_WEIGHT)
    for user_id, anon_key, item_id, action, created_at in signals:
        weight = event_weights.get(action)
        if not weight:
            continue
        bump = subject(user_id, anon_key)
        bump[str(item_id)] = bump.get(str(item_id), 0.0) + weight
    return weights


# --- nightly builds ----------------------------------------------------------


def build_cooccurrence(item_type: str = "hotel"):
    """Leveled item–item co-occurrence, stored as one shared-cache value.

    Score for a pair (j, i) is Σ_subjects min(w_j, w_i) — a conservative vote
    that needs *both* observations to count, not just a hot item. Rows are
    normalized to their own max so request-time blending stays scale-free.
    """
    interactions = interactions_map(item_type)
    if not interactions:
        logger.info("No interactions yet; co-occurrence skipped")
        return 0

    pairmap: dict[str, dict[str, float]] = {}
    for _subject, items in interactions.items():
        if len(items) < 2:
            continue
        keys = list(items)
        for a_index, first in enumerate(keys):
            w_a = items[first]
            if not w_a:
                continue
            for second in keys[a_index + 1 :]:
                w_b = items[second]
                if not w_b:
                    continue
                vote = min(abs(w_a), abs(w_b))
                pairmap.setdefault(first, {}).setdefault(second, 0.0)
                pairmap.setdefault(second, {}).setdefault(first, 0.0)
                pairmap[first][second] += vote
                pairmap[second][first] += vote

    rows = {}
    for item, peers in pairmap.items():
        best = max(peers.values())
        if best <= 0:
            continue
        leveled = {
            peer: round(score / best, 4)
            for peer, score in sorted(peers.items(), key=lambda kv: -kv[1])[:COOC_MAX_PEERS_PER_ROW]
            if score > 0
        }
        if leveled:
            rows[item] = leveled

    key = f"{engines.COOC_KEY_PREFIX}:{item_type}"
    cache.set(key, rows, None)
    logger.info("cooccurrence %s rows=%d", item_type, len(rows))
    return len(rows)


def build_ctr(item_type: str = "hotel"):
    """30-day impression/click levels per item, stored in the shared cache."""
    from .registry import HOTEL

    since = timezone.now() - timedelta(days=CTR_WINDOW_DAYS)
    counts = {}
    # Reels have no generic "click": their conversion action is click_hotel.
    click_action = "click" if item_type == HOTEL else "click_hotel"
    for action in ("impression", click_action):
        rows = (
            TrackingEvent.objects.filter(
                item_type=item_type, action=action, created_at__gte=since
            )
            .values("item_id")
            .annotate(n=Count("id"))
            .values_list("item_id", "n")
        )
        for item_id, n in rows:
            entry = counts.setdefault(str(item_id), {"impressions": 0, "clicks": 0})
            key = "clicks" if action == click_action else action
            entry[key] = n or 0

    mapping = {}
    for item_id, entry in counts.items():
        impressions = entry["impressions"]
        clicks = entry["clicks"]
        ctr_raw = clicks / (1 + impressions)
        mapping[item_id] = {
            "impressions": impressions,
            "clicks": clicks,
            "ctr_raw": round(ctr_raw, 4),
            # 25% CTR saturates the level — exceeded ctr cannot dominate.
            "ctr_level": round(min(1.0, ctr_raw / 0.25), 4),
        }

    key = f"{engines.CTR_KEY_PREFIX}:{item_type}"
    cache.set(key, mapping, None)
    logger.info("ctr %s items=%d", item_type, len(mapping))
    return len(mapping)


def build_reel_engagement_map(item_type: str = "reel", days: int = CTR_WINDOW_DAYS) -> dict[str, dict]:
    """Build engagement counts per reel from TrackingEvent.

    Returns ``{str(hotel_id): {"view": n, "like": n, "save": n, "click_hotel": n}}``
    over the last ``days`` days. Used by the nightly feature-cache build.
    """
    since = timezone.now() - timedelta(days=days)
    rows = (
        TrackingEvent.objects.filter(
            item_type=item_type,
            action__in=("view", "like", "save", "click_hotel"),
            created_at__gte=since,
        )
        .values("item_id", "action")
        .annotate(n=Count("id"))
        .values_list("item_id", "action", "n")
    )
    result: dict[str, dict] = {}
    for item_id, action, n in rows:
        result.setdefault(str(item_id), {})[action] = n
    return result


def build_features_cache():
    """Refresh the cached HotelFeatures map from the published catalog."""
    from api.visibility import visible_hotel_list

    cfg = engines.config()
    features = features_module.hotel_features(
        visible_hotel_list(None), cfg["RATING_PRIOR"], cfg["RATING_PRIOR_WEIGHT"]
    )
    features_module.save_features(features)
    logger.info("feature cache refreshed: %d hotels", len(features))
    return len(features)


def build_reel_features_cache():
    """Refresh the cached ReelFeatures map from the published catalog.

    Engagement counts come from the last 30 days of reel tracking events.
    """
    from api.visibility import visible_hotel_list

    cfg = engines.config()
    engagement = build_reel_engagement_map("reel", cfg.get("CTR_WINDOW_DAYS", 30))
    features = features_module.reel_features(
        visible_hotel_list(None), engagement,
        cfg["RATING_PRIOR"], cfg["RATING_PRIOR_WEIGHT"],
    )
    features_module.save_reel_features(features)
    logger.info("feature cache refreshed: %d reels", len(features))
    return len(features)


def training_gate(item_type: str = "hotel") -> tuple[bool, str]:
    """Evaluate the v2 (ALS) viability gate; nothing else changes behaviour.

    Co-occurrence and CTR work at any size; ALS needs a real matrix. This is a
    report-only check for now — v2 training lands when the gate first passes
    (design §10.2).
    """
    cfg = engines.config()
    from api.visibility import visible_hotel_list

    items = (
        visible_hotel_list(None).count()
        if item_type == "hotel"
        else visible_hotel_list(None).filter(video__isnull=False).count()
    )
    interactions = sum(len(items_map) for items_map in interactions_map(item_type).values())
    ok = (
        items >= cfg.get("TRAINING_GATE_MIN_ITEMS", 50)
        and interactions >= cfg.get("TRAINING_GATE_MIN_INTERACTIONS", 10_000)
    )
    report = f"items={items} interactions={interactions}"
    return ok, report


# --- conversion snapshot -----------------------------------------------------


def _day_bounds(day):
    """Midnight-to-midnight bounds for a date, in the active timezone."""
    start = timezone.make_aware(timezone.datetime(day.year, day.month, day.day))
    return start, start + timedelta(days=1)


def _attributed_bookings(first_day, last_day, item_type: str) -> dict[tuple, int]:
    """``{(impression_day, surface): count}`` for bookings in the window.

    Recomputed from scratch so a booking made days after its first impression
    is still credited, and re-running a night never double-counts it. Only
    bookings that could attribute to ``[first_day, last_day]`` are scanned.
    """
    from bookings.models import Booking

    start, _ = _day_bounds(first_day)
    _, end = _day_bounds(last_day + timedelta(days=ATTRIBUTION_WINDOW_DAYS + 1))
    counts: dict[tuple, int] = {}
    for user_id, hotel_id, created_at in (
        Booking.objects.filter(created_at__gte=start, created_at__lt=end)
        .values_list("user_id", "room__hotel_id", "created_at")
    ):
        attribution = _first_touch(user_id, str(hotel_id), created_at, item_type)
        if attribution is None:
            continue
        impression_day, surface = attribution
        if first_day <= impression_day <= last_day:
            key = (impression_day, surface)
            counts[key] = counts.get(key, 0) + 1
    return counts


def rotate_metrics(day=None):
    """Rebuild :class:`MetricSnapshot` rows for the last attribution window.

    Impressions and clicks are bucketed by their own day and surface in context.
    Bookings use first-touch attribution: the row for the *impression's* day and
    surface is credited, even when the booking happens days later. Every row in
    ``[day - 7, day]`` is recomputed, which makes re-runs idempotent.
    """
    if day is None:
        day = (timezone.now() - timedelta(days=1)).date()
    target_days = [day - timedelta(days=offset) for offset in range(ATTRIBUTION_WINDOW_DAYS + 1)]

    rows: list[MetricSnapshot] = []

    for item_type in ("hotel", "reel"):
        click_action = "click" if item_type == "hotel" else "click_hotel"
        # target_days runs newest-first: [-1] is the oldest day.
        booked = _attributed_bookings(target_days[-1], target_days[0], item_type)

        for target_day in target_days:
            start, end = _day_bounds(target_day)
            impressions = _surface_counts(target_day, "impression", start, end, item_type)
            clicks = _surface_counts(target_day, click_action, start, end, item_type)

            for surface in SURFACES:
                impressions_n = impressions.get(surface, 0)
                clicks_n = clicks.get(surface, 0)
                bookings_n = booked.get((target_day, surface), 0)
                rows.append(
                    MetricSnapshot(
                        date=target_day,
                        surface=surface,
                        item_type=item_type,
                        impressions=impressions_n,
                        clicks=clicks_n,
                        bookings=bookings_n,
                        ctr=clicks_n / (1 + impressions_n),
                        conversion=bookings_n / (1 + impressions_n),
                    )
                )

    # One bulk upsert instead of 80 individual update_or_create calls.
    MetricSnapshot.objects.bulk_create(
        rows,
        update_conflicts=True,
        update_fields=["impressions", "clicks", "bookings", "ctr", "conversion"],
        unique_fields=["date", "surface", "item_type"],
    )
    return {
        "rows": len(rows),
        "attributed": sum(row.bookings for row in rows),
    }


def _surface_counts(day, action, start, end, item_type: str = "hotel") -> dict[str, int]:
    """Count events per surface for a given item_type and action.

    Hotel events carry ``source_surface`` in context; reel events carry
    ``surface``. Both are bucketed into the same SURFACES set.
    """
    rows = TrackingEvent.objects.filter(
        item_type=item_type, action=action, created_at__gte=start, created_at__lt=end
    )
    counts: dict[str, int] = {}
    for event in rows.iterator():
        context = event.context or {}
        if item_type == "reel":
            surface = context.get("surface") if isinstance(context, dict) else None
        else:
            surface = context.get("source_surface") if isinstance(context, dict) else None
        if surface not in SURFACES:
            surface = "other"
        counts[surface] = counts.get(surface, 0) + 1
    return counts


def _first_touch(user_id, item_id, before, item_type: str = "hotel"):
    """Earliest impression in the attribution window ``((date, surface)|None)``.

    First-touch, per the client decision: credit belongs to the first surface
    that showed the item, not to the last click before purchase.
    """
    impression = (
        TrackingEvent.objects.filter(
            user_id=user_id,
            item_type=item_type,
            item_id=item_id,
            action="impression",
            created_at__gte=before - timedelta(days=ATTRIBUTION_WINDOW_DAYS),
            created_at__lt=before,
        )
        .order_by("created_at")
        .first()
    )
    if impression is None:
        return None
    context = impression.context or {}
    if item_type == "reel":
        surface = context.get("surface") if isinstance(context, dict) else None
    else:
        surface = context.get("source_surface") if isinstance(context, dict) else None
    if surface not in SURFACES:
        surface = "other"
    return (impression.created_at.date(), surface)


# --- orchestration -----------------------------------------------------------


def run_training(features=True, cooc=True, ctr=True, metrics=True) -> str:
    """One full nightly cycle; returns a short human-readable report."""
    report = []
    if features:
        report.append(f"features={build_features_cache()}")
        report.append(f"reel_features={build_reel_features_cache()}")
    if cooc:
        report.append(f"cooc={build_cooccurrence('hotel')}")
        report.append(f"reel_cooc={build_cooccurrence('reel')}")
    if ctr:
        report.append(f"ctr={build_ctr('hotel')}")
        report.append(f"reel_ctr={build_ctr('reel')}")
    if metrics:
        report.append(f"metrics={rotate_metrics()}")
    gate_ok, gate_report = training_gate("hotel")
    if gate_ok:
        logger.info("training gate PASSED (%s): v2 (ALS) can be implemented", gate_report)
    else:
        logger.info("training gate not yet passed (%s)", gate_report)
    gate_ok, gate_report = training_gate("reel")
    if gate_ok:
        logger.info("reel training gate PASSED (%s): v2 (ALS) can be implemented", gate_report)
    else:
        logger.info("reel training gate not yet passed (%s)", gate_report)

    # Freshness marker: an unchanged timestamp means the nightly build stopped.
    cache.set(
        "reco:last_build",
        {"at": timezone.now().isoformat(), "report": " | ".join(report)},
        None,
    )
    return " | ".join(report)
