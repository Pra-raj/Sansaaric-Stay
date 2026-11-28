"""Offline jobs for the recommendation system (runs inside the reco worker).

- ``drain_buffer``          : Redis buffer -> TrackingEvent rows (idempotent by id)
- ``build_cooccurrence``    : event-weighted item–item matrix -> Redis (the v1
                              learned layer; ALS is the design gate's v2)
- ``build_ctr``             : 30-day impression/click aggregates -> Redis
- ``build_features_cache``  : HotelFeatures extraction -> Redis hash
- ``rotate_metrics``        : nightly conversion snapshot, first-touch attribution

Everything here is deliberately single-threaded and holds one DB connection —
the Supabase pooler allowance is small (docs §10.1).
"""
import json
import logging
from datetime import timedelta

from django.db.models import Count
from django.utils import timezone

from . import engines
from . import events as events_module
from . import features as features_module
from .models import MetricSnapshot, TrackingEvent

logger = logging.getLogger(__name__)

BUFFER_KEY = events_module._BUFFER_KEY
MAX_DRAIN_PER_TICK = 5_000
COOC_MAX_PEERS_PER_ROW = 500

SURFACES = ("home", "similar", "search", "feed", "other")
ATTRIBUTION_WINDOW_DAYS = 7
CTR_WINDOW_DAYS = 30


# --- buffer drain ------------------------------------------------------------


def drain_buffer() -> int:
    """Insert buffered events until the buffer is empty or the tick cap bites.

    Idempotent: the client's event id is the primary key, replayed batches
    collapse via ``ignore_conflicts=True``.
    """
    client = events_module.get_redis()
    if client is None:
        return 0
    total = 0
    while total < MAX_DRAIN_PER_TICK:
        raw = client.lpop(BUFFER_KEY)
        if not raw:
            break
        total += _store_lines(raw)
    return total


def _store_lines(raw) -> int:
    """Parse one RPUSH payload (newline-delimited rows) and insert it."""
    rows = []
    for line in str(raw).splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            rows.append(json.loads(line))
        except ValueError:
            logger.warning("Skipping malformed buffered event line")
            continue
    if not rows:
        return 0

    from django.contrib.auth import get_user_model
    from .models import TrackingEvent

    User = get_user_model()
    user_ids = {row["user_id"] for row in rows if row.get("user_id")}
    by_id = {user.pk: user for user in User.objects.filter(id__in=user_ids)} if user_ids else {}

    objects = []
    seen = set()
    for row in rows:
        event_id = row.get("id")
        if not event_id or event_id in seen:
            continue
        seen.add(event_id)
        objects.append(
            TrackingEvent(
                id=event_id,
                user=by_id.get(row.get("user_id")),
                anon_key=str(row.get("anon_key") or "")[:64],
                item_type=row.get("item_type", ""),
                item_id=str(row.get("item_id", "")),
                action=row.get("action", ""),
                context=row.get("context"),
                created_at=events_module._parse_ts(row.get("ts")),
            )
        )
    if not objects:
        return 0
    TrackingEvent.objects.bulk_create(objects, batch_size=500, ignore_conflicts=True)
    return len(objects)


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
    event_weights = cfg.get("EVENT_DONE_WEIGHT", engines.EVENT_DONE_WEIGHT)
    for user_id, anon_key, item_id, action, created_at in signals:
        weight = event_weights.get(action)
        if not weight:
            continue
        bump = subject(user_id, anon_key)
        bump[str(item_id)] = bump.get(str(item_id), 0.0) + weight
    return weights


# --- nightly builds ----------------------------------------------------------


def build_cooccurrence(item_type: str = "hotel"):
    """Leveled item–item co-occurrence, written as a Redis hash of JSON rows.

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
            rows[item] = json.dumps(leveled, separators=(",", ":"))

    client = events_module.get_redis()
    if client is None or not rows:
        logger.warning("Co-occurrence computed but no Redis to store it; skipping")
        return 0
    key = f"{engines.COOC_KEY_PREFIX}:{item_type}"
    pipeline = client.pipeline()
    pipeline.delete(key)
    pipeline.hset(key, mapping=rows)
    pipeline.execute()
    logger.info("cooccurrence %s rows=%d", item_type, len(rows))
    return len(rows)


def build_ctr(item_type: str = "hotel"):
    """30-day impression/click levels per item, written as a Redis hash."""
    since = timezone.now() - timedelta(days=CTR_WINDOW_DAYS)
    counts = {}
    for action in ("impression", "click"):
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
            entry[action] = n or 0

    mapping = {}
    for item_id, entry in counts.items():
        impressions = entry["impressions"]
        clicks = entry["clicks"]
        ctr_raw = clicks / (1 + impressions)
        mapping[item_id] = json.dumps(
            {
                "impressions": impressions,
                "clicks": clicks,
                "ctr_raw": round(ctr_raw, 4),
                # 25% CTR saturates the level — exceeded ctr cannot dominate.
                "ctr_level": round(min(1.0, ctr_raw / 0.25), 4),
            },
            separators=(",", ":"),
        )

    client = events_module.get_redis()
    if client is None or not mapping:
        return 0
    key = f"{engines.CTR_KEY_PREFIX}:{item_type}"
    pipeline = client.pipeline()
    pipeline.delete(key)
    pipeline.hset(key, mapping=mapping)
    pipeline.execute()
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
    """Refresh the HotelFeatures Redis hash from the published catalog."""
    from api.visibility import visible_hotel_list

    cfg = engines.config()
    features = features_module.hotel_features(
        visible_hotel_list(None), cfg["RATING_PRIOR"], cfg["RATING_PRIOR_WEIGHT"]
    )
    features_module.save_features(events_module.get_redis(), features)
    logger.info("feature cache refreshed: %d hotels", len(features))
    return len(features)


def build_reel_features_cache():
    """Refresh the ReelFeatures Redis hash from the published catalog.

    Engagement counts come from the last 30 days of reel tracking events.
    """
    from api.visibility import visible_hotel_list

    cfg = engines.config()
    engagement = build_reel_engagement_map("reel", cfg.get("CTR_WINDOW_DAYS", 30))
    features = features_module.reel_features(
        visible_hotel_list(None), engagement,
        cfg["RATING_PRIOR"], cfg["RATING_PRIOR_WEIGHT"],
    )
    features_module.save_reel_features(events_module.get_redis(), features)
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


def rotate_metrics(day=None):
    """One nightly :class:`MetricSnapshot` row per (date, surface, item_type).

    Impressions and clicks are bucketed by their own day and the surface in
    context. Bookings are attributed **first-touch**: to the earliest
    impression the user had on the same item within the 7 days before the
    booking was created; the snapshot row carries that impression's day and
    surface. Bookings created on ``day`` are processed exactly once, so the
    numbers are stable across re-runs.
    """
    from bookings.models import Booking

    if day is None:
        day = (timezone.now() - timedelta(days=1)).date()
    start = timezone.make_aware(timezone.datetime(day.year, day.month, day.day))
    end = start + timedelta(days=1)

    total_attributed = 0
    total_rows = 0

    for item_type in ("hotel", "reel"):
        if item_type == "hotel":
            impression_action = "impression"
            click_action = "click"
            surface_key = "source_surface"
        else:
            impression_action = "impression"
            click_action = "click_hotel"
            surface_key = "surface"

        impressions = _surface_counts(day, impression_action, start, end, item_type)
        clicks = _surface_counts(day, click_action, start, end, item_type)

        booked: dict[tuple, int] = {}
        for booking in (
            Booking.objects.filter(created_at__gte=start, created_at__lt=end)
            .values_list("user_id", "room__hotel_id", "created_at")
        ):
            user_id, hotel_id, created_at = booking
            attribution = _first_touch(user_id, str(hotel_id), created_at, item_type)
            if attribution is None:
                continue
            impression_day, surface = attribution
            key = (impression_day.isoformat(), surface, item_type)
            booked[key] = booked.get(key, 0) + 1

        for surface in SURFACES:
            impressions_n = impressions.get(surface, 0)
            clicks_n = clicks.get(surface, 0)
            row, _created = MetricSnapshot.objects.update_or_create(
                date=day,
                surface=surface,
                item_type=item_type,
                defaults={
                    "impressions": impressions_n,
                    "clicks": clicks_n,
                },
            )
            row.bookings = booked.get((day.isoformat(), surface, item_type), 0)
            row.ctr = clicks_n / (1 + impressions_n)
            row.conversion = row.bookings / (1 + impressions_n)
            row.save(update_fields=["bookings", "ctr", "conversion"])
            total_rows += 1
            total_attributed += row.bookings

    return {
        "rows": total_rows,
        "attributed": total_attributed,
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


def run_training(drain=True, features=True, cooc=True, ctr=True, metrics=True) -> str:
    """One full training cycle; returns a short human-readable report."""
    report = []
    if drain:
        report.append(f"drained={drain_buffer()}")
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
    return " | ".join(report)
