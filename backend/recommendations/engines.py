"""The hotel ranking engine.

Everything the request path runs lives here: user profiles (bookings + reviews
+ tracked events), the context-aware scoring core, the event-weighted
co-occurrence affinity layer, ItemOverride steering, and the Redis result
cache. Heavy work — building the aggregates from the event stream — lives in
``training.py`` and runs nightly in the worker.

Scoring shape (design doc §5):

    score(i) = (1 - w(u)) · context(i, u) + w(u) · affinity(i, u) + override(i)
               [+ recency(i), cold-start only]

``w(u)`` ramps linearly with tracked interactions, so a new visitor gets pure
context/popularity ranking and personalization grows with their history — the
data-viability story committed in the design doc.
"""
import hashlib
import json
import logging
import math
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal

from django.conf import settings
from django.utils import timezone

from . import events as events_module
from . import features as features_module
from .features import GEO_FLOOR_KM, HotelFeatures, ReelFeatures, haversine_km

logger = logging.getLogger(__name__)

# Constants with fixed meaning; tunables live in settings.RECO.
PEER_POOL = 200               # neighbours fetched when rebuilding a co-occur row live
SIMILAR_CONTENT_WEIGHT = 0.6
SIMILAR_CF_WEIGHT = 0.4
RECENCY_WEIGHT = 0.1
PROFILE_TTL_SECONDS = 60
RESULTS_TTL_SECONDS = 300
EVENT_HORIZON_DAYS = 90
EVENT_DONE_WEIGHT = {"save": 0.6, "click": 0.3, "view": 0.1}  # impression stays 0

COOC_KEY_PREFIX = "reco:v:cooc"          # + :{item_type}
OVERRIDE_KEY_PREFIX = "reco:override"    # + :{item_type}
CTR_KEY_PREFIX = "reco:agg:ctr"          # + :{item_type}

BOOKING_WEIGHTS = {"completed": 1.0, "confirmed": 0.8, "pending": 0.4, "cancelled": 0.1}
REVIEW_WEIGHTS = {1: -1.2, 2: -0.8, 3: 0.3, 4: 1.0, 5: 1.0}

DEFAULTS = {
    # Bayesian shrinkage (retained from the old engine).
    "RATING_PRIOR": 3.5,
    "RATING_PRIOR_WEIGHT": 8.0,
    # Learned-layer ceiling and the ramp toward it.
    "AFFINITY_MAX_WEIGHT": 0.5,
    "AFFINITY_RAMP": 30,
    # Kept under their old names so operator tuning carries over.
    "CF_WEIGHT": 0.5,
    "COLD_START_MIN_INTERACTIONS": 3,
    "RECENCY_HALF_LIFE_DAYS": 180.0,
    "PROPERTY_TYPE_WEIGHT": 1.5,
    "REGION_WEIGHT": 1.5,
    "GEO_WEIGHT": 1.0,
    "PRICE_WEIGHT": 1.0,
    "CAPACITY_WEIGHT": 0.5,
    "QUALITY_WEIGHT": 1.0,
    "POPULARITY_WEIGHT": 0.6,
    "DEFAULT_LIMIT": 8,
    "DEFAULT_SIMILAR_LIMIT": 6,
    "MAX_LIMIT": 50,
    "TRAINING_GATE_MIN_ITEMS": 50,
    "TRAINING_GATE_MIN_INTERACTIONS": 10_000,
    "REDIS_URL": "",
    "THROTTLE_AUTHED_PER_MIN": 600,
    "THROTTLE_ANON_PER_MIN": 60,
    "MAX_BATCH": 50,
}


def config() -> dict:
    """Tuning parameters: built-in defaults, overridable by ``settings.RECO``."""
    cfg = dict(DEFAULTS)
    cfg.update(getattr(settings, "RECO", {}) or {})
    return cfg


# --- user taste profile ------------------------------------------------------


@dataclass(frozen=True)
class TasteProfile:
    """Weighted summary of what a user has engaged with and how they felt about it."""

    user_id: int | None = None
    property_types: dict[str, float] = field(default_factory=dict)
    regions: dict[str, float] = field(default_factory=dict)
    latitude: float | None = None
    longitude: float | None = None
    mean_price: float | None = None
    mean_guests: float | None = None
    interactions: dict[str, float] = field(default_factory=dict)  # keys are str ids
    interaction_count: int = 0

    @property
    def is_empty(self) -> bool:
        return not self.interactions


def _recency_weight(when, half_life_days: float) -> float:
    """Exponential decay by age: 1.0 today, 0.5 at one half-life."""
    if when is None:
        return 0.5
    reference = timezone.now()
    if isinstance(when, date) and not isinstance(when, timezone.datetime):
        age_days = max(0, (reference.date() - when).days)
    else:
        aware = when.tzinfo is not None
        if not aware and reference.tzinfo is not None:
            when = timezone.make_aware(when)
        age_days = max(0.0, (reference - when).total_seconds() / 86400.0)
    if half_life_days <= 0:
        return 1.0
    return math.pow(0.5, age_days / half_life_days)


def _weighted_mean(pairs) -> float | None:
    """Mean of ``(value, weight)`` pairs; None when there is no weight."""
    total = sum(weight for _, weight in pairs)
    if total <= 0:
        return None
    return sum(value * weight for value, weight in pairs) / total


def _as_float(value):
    if value is None:
        return None
    if isinstance(value, Decimal):
        return float(value)
    return float(value)


def build_profile(user) -> TasteProfile:
    """Build a :class:`TasteProfile`; an empty one for anonymous callers.

    Bookings/reviews keep the strongest signals with exactly the old engine's
    semantics; tracked events (save/click/view over the last 90 days) extend the
    interaction map, so personalization exists long before a guest books.
    Categorical/geo features stay booking/review-derived — events there would be
    enrichment theatre at this data scale.
    """
    if user is None or not getattr(user, "is_authenticated", False):
        return TasteProfile()

    cfg = config()
    from bookings.models import Booking
    from reviews.models import Review

    interactions: dict[str, float] = {}
    property_types: dict[str, float] = {}
    regions: dict[str, float] = {}
    geo_points: list[tuple[float, float, float]] = []
    price_pairs: list[tuple[float, float]] = []
    guest_pairs: list[tuple[float, float]] = []
    count = 0

    def bump(hotel, signed):
        nonlocal count
        key = str(hotel.id)
        presence = abs(signed)
        interactions[key] = interactions.get(key, 0.0) + signed
        property_types[hotel.property_type] = (
            property_types.get(hotel.property_type, 0.0) + presence
        )
        region = hotel.location.region or ""
        if region:
            regions[region] = regions.get(region, 0.0) + presence
        if presence > 0 and hotel.location.latitude is not None:
            geo_points.append(
                (
                    _as_float(hotel.location.latitude),
                    _as_float(hotel.location.longitude),
                    presence,
                )
            )
        count += 1

    bookings = (
        Booking.objects.select_related("room", "room__hotel", "room__hotel__location")
        .filter(user=user)
        .order_by("-check_in")
    )
    for booking in bookings:
        presence = BOOKING_WEIGHTS.get(booking.status, 0.5)
        bump(booking.room.hotel, presence * _recency_weight(booking.check_in, cfg["RECENCY_HALF_LIFE_DAYS"]))
        price = _as_float(booking.room.base_price)
        if price is not None and presence > 0:
            price_pairs.append((price, presence))
        guest_pairs.append((float(booking.guests), presence or 1.0))

    reviews = (
        Review.objects.select_related("hotel", "hotel__location")
        .filter(user=user)
        .order_by("-created_at")
    )
    for review in reviews:
        bump(review.hotel, REVIEW_WEIGHTS.get(review.rating, 1.0) * _recency_weight(review.created_at, cfg["RECENCY_HALF_LIFE_DAYS"]))

    from .models import TrackingEvent

    event_rows = TrackingEvent.objects.filter(
        user=user, item_type="hotel", created_at__gte=timezone.now() - timedelta(days=EVENT_HORIZON_DAYS)
    ).values_list("item_id", "action")
    event_weights = cfg.get("EVENT_DONE_WEIGHT", EVENT_DONE_WEIGHT)
    for item_id, action in event_rows:
        weight = event_weights.get(action)
        if not weight or not str(item_id).isdigit():
            continue
        interactions[str(item_id)] = interactions.get(str(item_id), 0.0) + weight
        count += 1

    latitude = longitude = None
    if geo_points:
        total_geo_weight = sum(weight for _, _, weight in geo_points)
        if total_geo_weight > 0:
            latitude = sum(lat * w for lat, _, w in geo_points) / total_geo_weight
            longitude = sum(lon * w for _, _, w in geo_points) / total_geo_weight

    return TasteProfile(
        user_id=user.id,
        property_types=property_types,
        regions=regions,
        latitude=latitude,
        longitude=longitude,
        mean_price=_weighted_mean(price_pairs),
        mean_guests=_weighted_mean(guest_pairs),
        interactions=interactions,
        interaction_count=count,
    )


def read_profile(user) -> TasteProfile:
    """``build_profile`` with a short Redis cache in front of the DB work."""
    if not getattr(user, "is_authenticated", False):
        return TasteProfile()

    client = events_module.get_redis()
    key = f"reco:profile:{user.id}"
    raw = None
    if client is not None:
        try:
            raw = client.get(key)
        except Exception:  # noqa: BLE001 — cache is best-effort
            raw = None
    cached = _profile_from_json(raw)
    if cached is not None:
        return cached

    profile = build_profile(user)
    if client is not None:
        try:
            client.set(key, _profile_json(profile), ex=PROFILE_TTL_SECONDS)
        except Exception:  # noqa: BLE001
            pass
    return profile


def _profile_json(profile: TasteProfile) -> str:
    return json.dumps(
        {
            "user_id": profile.user_id,
            "property_types": profile.property_types,
            "regions": profile.regions,
            "latitude": profile.latitude,
            "longitude": profile.longitude,
            "mean_price": profile.mean_price,
            "mean_guests": profile.mean_guests,
            "interactions": profile.interactions,
            "interaction_count": profile.interaction_count,
        },
        separators=(",", ":"),
    )


def _profile_from_json(raw):
    if not raw:
        return None
    try:
        data = json.loads(raw)
        return TasteProfile(
            user_id=data.get("user_id"),
            property_types=data.get("property_types") or {},
            regions=data.get("regions") or {},
            latitude=data.get("latitude"),
            longitude=data.get("longitude"),
            mean_price=data.get("mean_price"),
            mean_guests=data.get("mean_guests"),
            interactions=data.get("interactions") or {},
            interaction_count=data.get("interaction_count") or 0,
        )
    except (ValueError, TypeError):
        return None


# --- context scoring ---------------------------------------------------------


def _single_affinity(value) -> dict[str, float]:
    """A one-hot distribution: one value standing in for a whole profile."""
    return {value: 1.0} if value else {}


def _affinity(hotel_value, distribution) -> float | None:
    """Normalize a categorical affinity to 0..1 against the top value."""
    if not distribution or not hotel_value:
        return None
    top = max(distribution.values())
    if top <= 0:
        return None
    return distribution.get(hotel_value, 0.0) / top


def _geo_similarity(hotel: HotelFeatures, profile) -> float | None:
    if profile.latitude is None or profile.longitude is None:
        return None
    distance = hotel.distance_km(profile.latitude, profile.longitude)
    if distance is None:
        return None
    return max(0.0, 1.0 - min(distance, GEO_FLOOR_KM) / GEO_FLOOR_KM)


def _price_similarity(hotel: HotelFeatures, profile) -> float | None:
    if hotel.price is None or not profile.mean_price or profile.mean_price <= 0:
        return None
    ratio = hotel.price / profile.mean_price
    return 1.0 - min(abs(math.log(max(ratio, 1e-6))), 1.0)


def _capacity_similarity(hotel: HotelFeatures, profile) -> float | None:
    if hotel.max_guests is None or not profile.mean_guests:
        return None
    if hotel.max_guests >= profile.mean_guests:
        return 1.0
    # Partial credit, not disqualification.
    return hotel.max_guests / profile.mean_guests


def context_score(hotel: HotelFeatures, profile, cfg: dict) -> float:
    """Weighted similarity between one hotel and the user's profile.

    Missing components drop out of both numerator and denominator, so a hotel
    is never punished for lacking data the profile never provided.
    """
    components: list[tuple[float, float]] = []

    def add(weight_key, value):
        if value is None:
            return
        weight = cfg.get(weight_key, 0.0)
        if weight > 0:
            components.append((weight, max(0.0, min(1.0, value))))

    add("PROPERTY_TYPE_WEIGHT", _affinity(hotel.property_type, profile.property_types))
    add("REGION_WEIGHT", _affinity(hotel.region, profile.regions))
    add("GEO_WEIGHT", _geo_similarity(hotel, profile))
    add("PRICE_WEIGHT", _price_similarity(hotel, profile))
    add("CAPACITY_WEIGHT", _capacity_similarity(hotel, profile))
    add("QUALITY_WEIGHT", max(0.0, min(1.0, (hotel.bayesian_rating - 1.0) / 4.0)))

    total_weight = sum(weight for weight, _ in components)
    if total_weight <= 0:
        return 0.0
    return sum(weight * value for weight, value in components) / total_weight


def popularity_score(hotel: HotelFeatures, cfg: dict, ctr: float = 0.0) -> float:
    """Quality + review volume + click-through; the cold-start ranking path."""
    prior = cfg.get("RATING_PRIOR", 3.5)
    span = max(1e-6, 5.0 - prior)
    quality = max(0.0, min(1.0, (hotel.bayesian_rating - prior) / span))
    # log1p keeps a 5000-review property from burying everything.
    evidence = math.log1p(hotel.review_count) / math.log1p(1000.0)
    popularity_weight = cfg.get("POPULARITY_WEIGHT", 0.6)
    # The nightly CTR aggregate lets cards people actually click surface even
    # before their review count builds up.
    return (1.0 - popularity_weight) * quality + popularity_weight * (
        0.5 * evidence + 0.5 * ctr
    )


def _recency_boost(hotel: HotelFeatures) -> float:
    """Small push for new listings, halved yearly."""
    if not hotel.created_at:
        return 0.0
    try:
        created = _parse_iso(hotel.created_at)
    except ValueError:
        return 0.0
    age_days = max(0.0, (timezone.now() - created).total_seconds() / 86400.0)
    return math.pow(0.5, age_days / 365.0)


def _parse_iso(raw: str):
    """Parse an ISO datetime written without timezone info as UTC."""
    text = raw.replace("Z", "+00:00")
    if text.endswith(("+00:00",)):
        value = timezone.datetime.fromisoformat(text)
    else:
        value = timezone.datetime.fromisoformat(text)
        value = timezone.make_aware(value)
    return value


# --- Redis aggregates (built nightly by training.py) --------------------------


def _load_hash_json(client, key) -> dict[str, dict[str, float]]:
    """Read a Redis hash of JSON dicts (field -> {peer: weight}); best-effort."""
    if client is None:
        return {}
    try:
        rows = client.hgetall(key)
    except Exception:  # noqa: BLE001 — aggregates are optional inputs
        return {}
    out = {}
    for hash_field, raw in rows.items():
        try:
            out[str(hash_field)] = {str(k): float(v) for k, v in json.loads(raw).items()}
        except (ValueError, TypeError):
            continue
    return out


def affinity_scores(profile, candidate_ids, item_type: str = "hotel") -> dict[int, float]:
    """Co-occurrence affinity in 0..1 for the candidate items.

    The nightly matrix is row-normalized (peer scores 0..1 by shared, signed
    user weight). A candidate's affinity is a weighted vote of the user's own
    history — sum(w_uj * M[j][i]) — then min-maxed across the pool the way the
    old collaborative layer behaved, including the "everyone's peers were
    negative" collapse to an empty map.
    """
    history = {
        int(key): value
        for key, value in (profile.interactions or {}).items()
        if str(key).lstrip("-").isdigit()
    }
    if not history:
        return {}
    client = events_module.get_redis()
    cooc = _load_hash_json(client, f"{COOC_KEY_PREFIX}:{item_type}")
    if not cooc:
        return {}

    total = sum(abs(value) for value in history.values())
    scale = max(1.0, total)

    raw: dict[int, float] = {}
    for source_str, peers in cooc.items():
        if not source_str.isdigit():
            continue
        weight = history.get(int(source_str))
        if not weight:
            continue
        normalized = weight / scale
        for peer, score in peers.items():
            if not peer.isdigit():
                continue
            candidate = int(peer)
            if candidate in candidate_ids:
                raw[candidate] = raw.get(candidate, 0.0) + normalized * score

    if not raw:
        return {}
    best = max(raw.values())
    if best <= 0:
        return {}
    worst = min(raw.values())
    spread = best - worst
    if spread <= 0:
        return {candidate_id: 1.0 for candidate_id in raw}
    return {candidate_id: (value - worst) / spread for candidate_id, value in raw.items()}


def load_overrides(item_type: str = "hotel") -> dict[int, float]:
    """Active ItemOverride modifiers; DB fallback when Redis is unreachable."""
    client = events_module.get_redis()
    if client is not None:
        try:
            rows = client.hgetall(f"{OVERRIDE_KEY_PREFIX}:{item_type}")
            return {int(field): float(mod) for field, mod in rows.items()}
        except Exception:  # noqa: BLE001
            pass
    from .models import ItemOverride

    out = {}
    for row in ItemOverride.objects.filter(active=True, item_type=item_type).values(
        "item_id", "modifier"
    ):
        item_id = str(row["item_id"])
        if item_id.isdigit():
            out[int(item_id)] = float(row["modifier"])
    return out


def load_ctr(item_type: str = "hotel") -> dict[int, float]:
    """Normalized 0..1 CTR levels from the nightly aggregates."""
    rows = _load_hash_json(
        events_module.get_redis(), f"{CTR_KEY_PREFIX}:{item_type}"
    )
    out = {}
    for field, payload in rows.items():
        level = payload.get("ctr_level")
        if level is None:
            continue
        if field.isdigit():
            out[int(field)] = max(0.0, min(1.0, float(level)))
    return out


# --- result cache ------------------------------------------------------------


def results_cache_key(user_id, limit, exclude, check_in, check_out, guests, **extra) -> str:
    """Deterministic cache key. Anonymous callers share ``anon`` (bot-proofing)."""
    parts = [
        str(user_id or "anon"),
        str(limit),
        ",".join(str(item) for item in sorted(exclude or ())),
        str(check_in or ""),
        str(check_out or ""),
        str(guests or ""),
    ]
    parts.extend(f"{key}={value}" for key, value in sorted(extra.items()))
    digest = hashlib.md5("|".join(parts).encode("utf-8")).hexdigest()[:16]
    return f"reco:results:{digest}"


def cache_get(key):
    client = events_module.get_redis()
    if client is None:
        return None
    try:
        raw = client.get(key)
    except Exception:  # noqa: BLE001
        return None
    if not raw:
        return None
    try:
        return json.loads(raw)
    except ValueError:
        return None


def cache_set(key, payload, ttl=RESULTS_TTL_SECONDS):
    client = events_module.get_redis()
    if client is None:
        return
    try:
        client.set(key, json.dumps(payload, separators=(",", ":")), ex=ttl)
    except Exception:  # noqa: BLE001
        pass


def clear_result_cache():
    """Drop every cached result (override edits and tests)."""
    client = events_module.get_redis()
    if client is None:
        return
    try:
        for key in client.scan_iter("reco:results:*", count=200):
            client.delete(key)
    except Exception:  # noqa: BLE001
        pass


# --- ranking ------------------------------------------------------------------


@dataclass(frozen=True)
class ScoredHotel:
    """A hotel with its component scores, for tests and debug output."""

    hotel_id: int
    score: float
    context: float
    affinity: float


def is_cold_start(profile) -> bool:
    """True when collaborative signals are not yet trusted."""
    cfg = config()
    if profile.is_empty:
        return True
    return profile.interaction_count < cfg.get("COLD_START_MIN_INTERACTIONS", 3)


def strategy_for(profile) -> str:
    """Honest label: ``popular`` until history is meaningful (old semantics)."""
    return "popular" if is_cold_start(profile) else "personalized"


def _affinity_weight(profile, cfg: dict) -> float:
    """Ramp the learned layer in linearly with tracked interactions.

    Zero below the cold-start gate, full ``AFFINITY_MAX_WEIGHT`` at ``AFFINITY_RAMP``.
    """
    if is_cold_start(profile):
        return 0.0
    max_weight = cfg.get("AFFINITY_MAX_WEIGHT", 0.5)
    ramp = max(1, cfg.get("AFFINITY_RAMP", 30))
    return max_weight * min(1.0, profile.interaction_count / ramp)


def rank(
    features: dict[int, HotelFeatures],
    profile,
    cfg: dict | None = None,
    exclude: set[int] | None = None,
) -> list[ScoredHotel]:
    """Score and order candidates for a user; an empty profile ranks on popularity."""
    cfg = cfg or config()
    exclude = exclude or set()

    candidates = {
        hotel_id: hotel
        for hotel_id, hotel in features.items()
        # A hotel with no rooms cannot render a booking flow at all — this is
        # existence, not availability filtering (client decision R5).
        if hotel.room_count > 0 and hotel_id not in exclude
    }
    if not candidates:
        return []

    overrides = load_overrides("hotel")

    if is_cold_start(profile):
        ctr = load_ctr("hotel")
        scored = []
        for hotel_id, hotel in candidates.items():
            pop = popularity_score(hotel, cfg, ctr.get(hotel_id, 0.0))
            score = (
                pop
                + _recency_boost(hotel) * RECENCY_WEIGHT
                + max(-1.0, min(1.0, overrides.get(hotel_id, 0.0)))
            )
            scored.append(
                ScoredHotel(hotel_id=hotel_id, score=score, context=pop, affinity=0.0)
            )
    else:
        weight = _affinity_weight(profile, cfg)
        affinity = affinity_scores(profile, set(candidates)) if weight > 0 else {}
        scored = []
        for hotel_id, hotel in candidates.items():
            context = context_score(hotel, profile, cfg)
            aff = affinity.get(hotel_id, 0.0)
            score = (
                (1.0 - weight) * context
                + weight * aff
                + max(-1.0, min(1.0, overrides.get(hotel_id, 0.0)))
            )
            scored.append(
                ScoredHotel(hotel_id=hotel_id, score=score, context=context, affinity=aff)
            )

    scored.sort(key=lambda item: (-item.score, -item.hotel_id))
    return scored


def similar(
    features: dict[int, HotelFeatures],
    seed_id: int,
    cfg: dict | None = None,
    user_id: int | None = None,
) -> list[ScoredHotel]:
    """Rank hotels similar to ``seed_id``: content fit + co-visit evidence.

    The nightly co-occur row of the seed drives the collaborative term; if the
    seed has no row yet (brand new hotel), a bounded live peer sweep supplies
    one so the surface is never empty. ``user_id`` is excluded so callers are
    not treated as evidence about themselves.
    """
    cfg = cfg or config()
    seed = features.get(seed_id)
    if seed is None:
        return []
    candidates = {
        hotel_id: hotel for hotel_id, hotel in features.items() if hotel_id != seed_id
    }
    if not candidates:
        return []

    seed_profile = TasteProfile(
        property_types=_single_affinity(seed.property_type),
        regions=_single_affinity(seed.region),
        latitude=seed.latitude,
        longitude=seed.longitude,
        mean_price=seed.price,
        mean_guests=float(seed.max_guests) if seed.max_guests else None,
        interactions={str(seed_id): 1.0},
        interaction_count=1,
    )

    cooc = _load_hash_json(events_module.get_redis(), f"{COOC_KEY_PREFIX}:hotel")
    row = cooc.get(str(seed_id))
    if not row:
        row = _live_cooc_row(seed_id, user_id)

    scored = []
    for hotel_id, hotel in candidates.items():
        context = context_score(hotel, seed_profile, cfg)
        cf = max(0.0, min(1.0, row.get(str(hotel_id), 0.0)))
        scored.append(
            ScoredHotel(
                hotel_id=hotel_id,
                score=SIMILAR_CONTENT_WEIGHT * context + SIMILAR_CF_WEIGHT * cf,
                context=context,
                affinity=cf,
            )
        )
    scored.sort(key=lambda item: (-item.score, -item.hotel_id))
    return scored


# --- reel ranking ---------------------------------------------------------------


@dataclass(frozen=True)
class ScoredReel:
    """A reel with its component scores, for tests and debug output."""

    reel_id: int
    score: float
    context: float
    affinity: float


def _reel_geo_similarity(reel: ReelFeatures, profile) -> float | None:
    if profile.latitude is None or profile.longitude is None:
        return None
    if reel.latitude is None or reel.longitude is None:
        return None
    distance = haversine_km(
        reel.latitude, reel.longitude, float(profile.latitude), float(profile.longitude)
    )
    return max(0.0, 1.0 - min(distance, GEO_FLOOR_KM) / GEO_FLOOR_KM)


def _price_similarity_reel(reel: ReelFeatures, profile) -> float | None:
    if reel.price is None or not profile.mean_price or profile.mean_price <= 0:
        return None
    ratio = reel.price / profile.mean_price
    return 1.0 - min(abs(math.log(max(ratio, 1e-6))), 1.0)


def reel_context_score(reel: ReelFeatures, profile, cfg: dict) -> float:
    """Weighted similarity between one reel's hotel and the user's profile.

    Missing components drop out of both numerator and denominator, so a reel
    is never punished for lacking data the profile never provided.
    """
    components: list[tuple[float, float]] = []

    def add(weight_key, value):
        if value is None:
            return
        weight = cfg.get(weight_key, 0.0)
        if weight > 0:
            components.append((weight, max(0.0, min(1.0, value))))

    add("PROPERTY_TYPE_WEIGHT", _affinity(reel.property_type, profile.property_types))
    add("REGION_WEIGHT", _affinity(reel.region, profile.regions))
    add("GEO_WEIGHT", _reel_geo_similarity(reel, profile))
    add("PRICE_WEIGHT", _price_similarity_reel(reel, profile))
    add("QUALITY_WEIGHT", max(0.0, min(1.0, (reel.bayesian_rating - 1.0) / 4.0)))

    total_weight = sum(weight for weight, _ in components)
    if total_weight <= 0:
        return 0.0
    return sum(weight * value for weight, value in components) / total_weight


def reel_popularity_score(reel: ReelFeatures, cfg: dict) -> float:
    """Engagement-weighted popularity score for reels (cold-start / guest path)."""
    popularity_weight = cfg.get("POPULARITY_WEIGHT", 0.6)
    quality = max(0.0, min(1.0, (reel.bayesian_rating - 1.0) / 4.0))
    return (1.0 - popularity_weight) * quality + popularity_weight * reel.engagement_level


def _reel_recency_boost(reel: ReelFeatures) -> float:
    """Small boost for newer videos, halved yearly."""
    if not reel.created_at:
        return 0.0
    try:
        created = _parse_iso(reel.created_at)
    except ValueError:
        return 0.0
    age_days = max(0.0, (timezone.now() - created).total_seconds() / 86400.0)
    return math.pow(0.5, age_days / 365.0)


def rank_reels(
    features: dict[int, ReelFeatures],
    profile,
    cfg: dict | None = None,
    exclude: set[int] | None = None,
    user_id: int | None = None,
) -> list[ScoredReel]:
    """Score and order reels for a user; cold-start ranks on popularity.

    Mirrors :func:`rank` for hotels but is reel-scoped: context uses the reel's
    hotel features, affinity comes from the reel co-occurrence matrix, and the
    popularity path uses engagement counts instead of review volume.
    """
    cfg = cfg or config()
    exclude = exclude or set()

    candidates = {
        reel_id: reel for reel_id, reel in features.items() if reel_id not in exclude
    }
    if not candidates:
        return []

    overrides = load_overrides("reel")

    if is_cold_start(profile):
        scored = []
        for reel_id, reel in candidates.items():
            pop = reel_popularity_score(reel, cfg)
            score = (
                pop
                + _reel_recency_boost(reel) * RECENCY_WEIGHT
                + max(-1.0, min(1.0, overrides.get(reel_id, 0.0)))
            )
            scored.append(
                ScoredReel(
                    reel_id=reel_id, score=score, context=pop, affinity=0.0
                )
            )
    else:
        weight = _affinity_weight(profile, cfg)
        affinity = affinity_scores(profile, set(candidates), item_type="reel") if weight > 0 else {}
        scored = []
        for reel_id, reel in candidates.items():
            context = reel_context_score(reel, profile, cfg)
            aff = affinity.get(reel_id, 0.0)
            score = (
                (1.0 - weight) * context
                + weight * aff
                + max(-1.0, min(1.0, overrides.get(reel_id, 0.0)))
                + _reel_recency_boost(reel) * RECENCY_WEIGHT
            )
            scored.append(
                ScoredReel(
                    reel_id=reel_id, score=score, context=context, affinity=aff
                )
            )

    scored.sort(key=lambda item: (-item.score, -item.reel_id))
    return scored


def _live_cooc_row(seed_id: int, user_id: int | None) -> dict[str, float]:
    """Peer-sweep fallback for a seed with no nightly co-occur row.

    Peers who engaged with the seed (bookings signed by status), their other
    hotels partially credited — a cheap, deterministic approximation of the
    trained row. Bounded by :data:`PEER_POOL`.
    """
    from bookings.models import Booking

    peers = list(
        Booking.objects.filter(room__hotel_id=seed_id)
        .exclude(user_id=user_id)
        .values_list("user_id", flat=True)
        .distinct()
    )
    if not peers:
        return {}
    peers = sorted(peers)[:PEER_POOL]
    booked = set(
        Booking.objects.filter(user_id__in=peers).values_list("room__hotel_id", flat=True)
    )
    if not booked:
        return {}
    share = 1.0 / len(peers)
    return {str(hotel_id): share for hotel_id in booked if int(hotel_id) != seed_id}


# --- public entry points ------------------------------------------------------


def rank_visible_hotels(user, params, exclude=None, profile=None):
    """Rank the hotels ``user`` can see; availability filtering is gone (R5).

    Features come from the Redis cache when warm, otherwise from one annotated
    SQL pass that also repopulates the cache. ``profile`` may be passed in by
    callers who already built it (the views do, to label the response).

    Returns ``(scored, hotels_by_id)`` — the hydration contract
    ``hotels/views.py::sort=recommended`` has always relied on.
    """
    from api.visibility import visible_hotel_list

    cfg = config()
    client = events_module.get_redis()

    queryset = visible_hotel_list(user)
    ids = list(queryset.values_list("id", flat=True))
    features = features_module.load_features(client, ids) if ids else {}

    missing = [hotel_id for hotel_id in ids if hotel_id not in features]
    if missing:
        fallback = features_module.hotel_features(
            queryset.filter(id__in=missing),
            cfg["RATING_PRIOR"],
            cfg["RATING_PRIOR_WEIGHT"],
        )
        for hotel_id, feature in fallback.items():
            features[hotel_id] = feature
            if client is not None:
                try:
                    client.hset(
                        features_module.FEATURE_KEY,
                        str(hotel_id),
                        json.dumps(features_module.asdict(feature), separators=(",", ":")),
                    )
                except Exception:  # noqa: BLE001
                    pass

    if profile is None:
        profile = read_profile(user)
    blocked = set(params.exclude) | set(exclude or ())
    scored = rank(features, profile, cfg, exclude=blocked)
    return scored, hydrate_hotels(scored, features, queryset)


def hydrate_hotels(scored, features, queryset):
    """Fetch the ``Hotel`` rows for ranked ids that actually have features."""
    wanted = [item.hotel_id for item in scored if item.hotel_id in features]
    if not wanted:
        return {}
    hotels = queryset.select_related("location").filter(id__in=wanted)
    return {hotel.id: hotel for hotel in hotels}
