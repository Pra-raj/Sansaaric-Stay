"""Per-hotel feature extraction for ranking.

Everything the recommender needs about a hotel is pulled in a single query and
folded into a frozen :class:`HotelFeatures` record, so scoring is pure
arithmetic over plain numbers with no further database round-trips. Results are
cached in Redis (``reco:feat:hotel``) and rebuilt nightly by the worker; the
request path may also warm the cache on a cold miss.

Two details are load-bearing (ideas retained from the engine this replaces):

* ``Count("reviews")`` **must** be ``distinct=True`` — annotating reviews and
  rooms together produces a cartesian product (3 rooms × 10 reviews = 30
  “reviews”). ``Avg``/``Min``/``Max`` survive duplication unchanged.
* The rating is **Bayesian**, shrunk toward a prior so a single 5-star review
  never outranks a 4.6-star hotel with 200 reviews.
"""
import json
import math
from dataclasses import dataclass, asdict
from datetime import datetime
from decimal import Decimal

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


# --- Redis-backed feature cache ---------------------------------------------

FEATURE_KEY = "reco:feat:hotel"


def save_features(client, features: dict[int, HotelFeatures]) -> None:
    """Push the feature map into one Redis hash (field = hotel id).

    The whole map is rewritten every run — with a small catalog this is a single
    command and removes all staleness bookkeeping. Values are plain JSON.
    """
    if client is None or not features:
        return
    mapping = {
        str(feature.hotel_id): json.dumps(asdict(feature), separators=(",", ":"))
        for feature in features.values()
    }
    client.delete(FEATURE_KEY)
    client.hset(FEATURE_KEY, mapping=mapping)


def load_features(client, ids) -> dict[int, HotelFeatures]:
    """Read the requested feature records back out; missing ids stay absent."""
    if client is None or not ids:
        return {}
    fields = [str(item) for item in ids]
    rows = client.hmget(FEATURE_KEY, fields)
    return {int(field): HotelFeatures(**json.loads(raw)) for field, raw in zip(fields, rows) if raw}
