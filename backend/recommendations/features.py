"""Per-hotel feature extraction for ranking.

Everything the recommender needs about a hotel is pulled in a single query and
folded into a frozen :class:`HotelFeatures` record, so scoring is pure
arithmetic over plain numbers with no further database round-trips. Results are
cached in Django's shared cache (``reco:feat:hotel``) and rebuilt nightly by the
worker; the request path may also warm the cache on a cold miss.

Two details are load-bearing (ideas retained from the engine this replaces):

* ``Count("reviews")`` **must** be ``distinct=True`` — annotating reviews and
  rooms together produces a cartesian product (3 rooms × 10 reviews = 30
  “reviews”). ``Avg``/``Min``/``Max`` survive duplication unchanged.
* The rating is **Bayesian**, shrunk toward a prior so a single 5-star review
  never outranks a 4.6-star hotel with 200 reviews.
"""
import math
from dataclasses import dataclass, asdict
from datetime import datetime
from decimal import Decimal

from django.core.cache import cache
from django.db.models import Avg, Count, Max, Min

EARTH_RADIUS_KM = 6371.0088

# Distance at which the geo feature stops contributing: beyond this a far-away
# hotel is a zero-match, not a negative preference.
GEO_FLOOR_KM = 500.0


@dataclass(frozen=True)
class HotelFeatures:
    """Immutable ranking features for a single hotel."""

    hotel_id: int
    property_type: str
    region: str
    location_name: str
    latitude: float | None
    longitude: float | None
    price: float | None
    max_guests: int | None
    room_count: int
    review_count: int
    bayesian_rating: float
    created_at: str | None  # ISO string; the dataclass crosses a Redis boundary

    def distance_km(self, latitude, longitude) -> float | None:
        """Great-circle distance to a reference point, None when a coord is absent."""
        if None in (self.latitude, self.longitude, latitude, longitude):
            return None
        return haversine_km(self.latitude, self.longitude, float(latitude), float(longitude))


@dataclass(frozen=True)
class ReelFeatures:
    """Immutable ranking features for a single reel (hotel video).

    ``reel_id`` equals ``hotel_id`` because each hotel has at most one video.
    Engagement counts are populated by the nightly training job; they default to
    zero on a cold-miss request path so a brand-new reel is still rankable.
    """

    reel_id: int
    hotel_id: int
    hotel_name: str
    location: str
    property_type: str
    region: str
    latitude: float | None
    longitude: float | None
    price: float | None
    caption: str | None
    created_at: str | None  # ISO string; the dataclass crosses a Redis boundary
    view_count: int
    like_count: int
    save_count: int
    click_hotel_count: int
    engagement_level: float  # 0..1 normalized engagement signal
    bayesian_rating: float  # hotel's Bayesian rating, normalized 0..1 in scoring


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Distance in kilometres between two WGS84 points."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lon2 - lon1)
    a = (
        math.sin(d_phi / 2) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2) ** 2
    )
    return 2 * EARTH_RADIUS_KM * math.asin(min(1.0, math.sqrt(a)))


def as_float(value):
    """Coerce a Decimal from the DB into a plain float, preserving None."""
    if value is None:
        return None
    if isinstance(value, Decimal):
        return float(value)
    return float(value)


def bayesian_rating(avg: float | None, count: int, prior: float, prior_weight: float) -> float:
    """Shrink a rating toward a prior in proportion to how little data backs it."""
    if count <= 0:
        return prior
    observed = avg if avg is not None else prior
    return (prior_weight * prior + observed * count) / (prior_weight + count)


def annotate_hotels(queryset):
    """Add the aggregate annotations :func:`hotel_features` reads.

    Separated from ``hotel_features`` so callers filter the queryset (visibility,
    exclusions) *before* paying for aggregation, and so tests can exercise the
    SQL independently of the scoring maths.
    """
    return queryset.annotate(
        review_count=Count("reviews", distinct=True),
        avg_review_rating=Avg("reviews__rating"),
        min_price=Min("rooms__base_price"),
        max_room_guests=Max("rooms__max_guests"),
        room_count=Count("rooms", distinct=True),
    ).select_related("location")


def hotel_features(queryset, prior: float, prior_weight: float) -> dict[int, HotelFeatures]:
    """Fold an annotated hotel queryset into ``{hotel_id: HotelFeatures}``."""
    features: dict[int, HotelFeatures] = {}
    for hotel in annotate_hotels(queryset):
        count = hotel.review_count or 0
        avg = as_float(hotel.avg_review_rating)
        rating = bayesian_rating(avg, count, prior, prior_weight)

        if count == 0 and hotel.avg_rating:
            # Hotel.avg_rating is denormalized and nothing here maintains it —
            # consulted only as a last resort, where 0 means "unknown".
            stored = float(hotel.avg_rating)
            if stored > 0:
                rating = stored

        features[hotel.id] = HotelFeatures(
            hotel_id=hotel.id,
            property_type=hotel.property_type,
            region=hotel.location.region or "",
            location_name=hotel.location.name,
            latitude=as_float(hotel.location.latitude),
            longitude=as_float(hotel.location.longitude),
            price=as_float(hotel.min_price),
            max_guests=hotel.max_room_guests,
            room_count=hotel.room_count or 0,
            review_count=count,
            bayesian_rating=rating,
            created_at=hotel.created_at.isoformat() if hotel.created_at else None,
        )
    return features


def annotate_reels(queryset):
    """Add aggregate annotations :func:`reel_features` reads.

    Filters to published hotels that have a video, and annotates the minimum
    room base price plus review aggregates for the quality signal. Callers
    filter visibility/exclusions before calling.
    """
    return queryset.filter(video__isnull=False).annotate(
        min_price=Min("rooms__base_price"),
        room_count=Count("rooms", distinct=True),
        review_count=Count("reviews", distinct=True),
        avg_review_rating=Avg("reviews__rating"),
    ).select_related("location", "video")


def reel_features(
    queryset,
    engagement_map: dict[str, dict] | None = None,
    prior: float = 3.5,
    prior_weight: float = 8.0,
) -> dict[int, ReelFeatures]:
    """Fold an annotated hotel queryset into ``{reel_id: ReelFeatures}``.

    ``engagement_map`` maps ``str(hotel_id)`` to a dict of action counts
    (``view``, ``like``, ``save``, ``click_hotel``). When absent or missing an
    id, all engagement counts default to zero — a brand-new reel is still
    rankable via context score and recency boost.

    ``prior`` and ``prior_weight`` are used for the Bayesian rating shrinkage,
    matching the hotel engine's defaults.
    """
    engagement_map = engagement_map or {}
    features: dict[int, ReelFeatures] = {}
    for hotel in annotate_reels(queryset):
        video = getattr(hotel, "video", None)
        if video is None:
            continue

        engagement = engagement_map.get(str(hotel.id), {})
        view_count = int(engagement.get("view", 0) or 0)
        like_count = int(engagement.get("like", 0) or 0)
        save_count = int(engagement.get("save", 0) or 0)
        click_hotel_count = int(engagement.get("click_hotel", 0) or 0)
        total = view_count + like_count + save_count + click_hotel_count
        # Simple normalization: saturate at 100 total engagements.
        engagement_level = min(1.0, total / 100.0) if total > 0 else 0.0

        # Bayesian rating for the quality signal (same shrinkage as hotels).
        count = hotel.review_count or 0
        avg = as_float(hotel.avg_review_rating)
        rating = bayesian_rating(avg, count, prior, prior_weight)

        location = hotel.location
        features[hotel.id] = ReelFeatures(
            reel_id=hotel.id,
            hotel_id=hotel.id,
            hotel_name=hotel.name,
            location=", ".join(part for part in (location.name, location.region) if part),
            property_type=hotel.property_type,
            region=location.region or "",
            latitude=as_float(location.latitude),
            longitude=as_float(location.longitude),
            price=as_float(hotel.min_price),
            caption=video.caption or None,
            created_at=video.created_at.isoformat() if video.created_at else None,
            view_count=view_count,
            like_count=like_count,
            save_count=save_count,
            click_hotel_count=click_hotel_count,
            engagement_level=engagement_level,
            bayesian_rating=rating,
        )
    return features


# --- shared-cache feature store ----------------------------------------------

FEATURE_KEY = "reco:feat:hotel"
REEL_FEATURE_KEY = "reco:feat:reel"


def save_features(features: dict[int, HotelFeatures]) -> None:
    """Store the whole feature map as one cache value."""
    cache.set(
        FEATURE_KEY,
        {feature.hotel_id: asdict(feature) for feature in features.values()},
        None,
    )


def store_hotel_feature(feature: HotelFeatures) -> None:
    """Merge one freshly computed hotel into the cached feature map."""
    stored = cache.get(FEATURE_KEY) or {}
    stored[feature.hotel_id] = asdict(feature)
    cache.set(FEATURE_KEY, stored, None)


def load_features(ids) -> dict[int, HotelFeatures]:
    """Read the requested hotel feature records back out; missing ids stay absent."""
    if not ids:
        return {}
    stored = cache.get(FEATURE_KEY) or {}
    wanted = set(ids)
    return {
        int(key): HotelFeatures(**value)
        for key, value in stored.items()
        if int(key) in wanted
    }


def save_reel_features(features: dict[int, ReelFeatures]) -> None:
    """Store the whole reel feature map as one cache value."""
    cache.set(
        REEL_FEATURE_KEY,
        {feature.reel_id: asdict(feature) for feature in features.values()},
        None,
    )


def store_reel_feature(feature: ReelFeatures) -> None:
    """Merge one freshly computed reel into the cached feature map."""
    stored = cache.get(REEL_FEATURE_KEY) or {}
    stored[feature.reel_id] = asdict(feature)
    cache.set(REEL_FEATURE_KEY, stored, None)


def load_reel_features(ids) -> dict[int, ReelFeatures]:
    """Read the requested reel feature records back out; missing ids stay absent."""
    if not ids:
        return {}
    stored = cache.get(REEL_FEATURE_KEY) or {}
    wanted = set(ids)
    return {
        int(key): ReelFeatures(**value)
        for key, value in stored.items()
        if int(key) in wanted
    }
