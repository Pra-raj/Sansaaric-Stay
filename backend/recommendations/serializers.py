"""Request parsing and response shaping for the recommendation endpoints.

Validation lives here, not in the views, so identical rules apply on the two
standalone endpoints and the ``sort=recommended`` re-rank path in
``hotels/views.py`` (which imports :class:`RecommendationParams` and calls
``rank_visible_hotels`` from ``engines``).

Availability parsing is gone — the client requires that sold-out stays remain
rankable, so there is nothing left to compute here (design doc §5).
"""
from datetime import date

from rest_framework import serializers

from hotels.serializers import HotelSummarySerializer
from hotels.media_serializers import ReelSerializer

from .engines import config, results_cache_key


class RecommendationParams:
    """Parsed and validated query parameters for a recommendation request.

    ``from_query`` raises ``ValidationError`` (rendered as HTTP 400) instead of
    silently falling back, so a malformed date gets an honest error rather than
    quietly unfiltered results.
    """

    def __init__(self, limit, exclude, check_in, check_out, guests):
        self.limit = limit
        self.exclude = exclude
        self.check_in = check_in
        self.check_out = check_out
        self.guests = guests

    @classmethod
    def from_query(cls, query_params, default_limit=None):
        cfg = config()
        return cls(
            limit=cls._parse_limit(
                query_params.get("limit"),
                default_limit if default_limit is not None else cfg.get("DEFAULT_LIMIT", 8),
                cfg.get("MAX_LIMIT", 50),
            ),
            exclude=cls._parse_exclude(query_params.get("exclude")),
            **cls.parse_context(query_params),
        )

    @classmethod
    def parse_context(cls, query_params) -> dict:
        """``check_in``/``check_out``/``guests`` with the pair rules (Decision 1).

        Shared by ``from_query`` and ``sort=recommended`` so both accept
        exactly the same context parameters.
        """
        check_in = cls._parse_date(query_params.get("check_in"), "check_in")
        check_out = cls._parse_date(query_params.get("check_out"), "check_out")

        if bool(check_in) != bool(check_out):
            raise serializers.ValidationError(
                {"check_in": "check_in and check_out must be sent together."}
            )
        if check_in and check_out and check_out <= check_in:
            raise serializers.ValidationError({"check_out": "Must be after check_in."})

        guests = cls._parse_guests(query_params.get("guests"))
        if guests and not check_in:
            raise serializers.ValidationError(
                {"guests": "guests requires check_in and check_out."}
            )
        return {"check_in": check_in, "check_out": check_out, "guests": guests}

    @classmethod
    def _parse_limit(cls, raw, default, maximum):
        if raw in (None, ""):
            return default
        try:
            value = int(raw)
        except (TypeError, ValueError):
            raise serializers.ValidationError({"limit": "Must be an integer."})
        if value < 1:
            raise serializers.ValidationError({"limit": "Must be at least 1."})
        return min(value, maximum)

    @classmethod
    def _parse_exclude(cls, raw) -> set[int]:
        if not raw:
            return set()
        out = set()
        for chunk in raw.split(","):
            chunk = chunk.strip()
            if not chunk:
                continue
            try:
                out.add(int(chunk))
            except ValueError:
                raise serializers.ValidationError(
                    {"exclude": "Must be a comma-separated list of hotel ids."}
                )
        return out

    @staticmethod
    def _parse_date(raw, field):
        if not raw:
            return None
        try:
            return date.fromisoformat(raw)
        except (TypeError, ValueError):
            raise serializers.ValidationError(
                {field: "Must be an ISO date (YYYY-MM-DD)."}
            )

    @staticmethod
    def _parse_guests(raw):
        if raw in (None, ""):
            return None
        try:
            value = int(raw)
        except (TypeError, ValueError):
            raise serializers.ValidationError({"guests": "Must be an integer."})
        if value < 1:
            raise serializers.ValidationError({"guests": "Must be at least 1."})
        return value

    def cache_key(self, user_id, **extra) -> str:
        return results_cache_key(
            user_id,
            self.limit,
            self.exclude,
            self.check_in,
            self.check_out,
            self.guests,
            **extra,
        )


class RecommendationResponseSerializer(serializers.Serializer):
    """Envelope documenting which ranking path produced the results."""

    strategy = serializers.CharField(
        help_text="'personalized' for a user with enough history, else 'popular'."
    )
    cold_start = serializers.BooleanField(
        help_text="True when collaborative signals were not yet trusted."
    )
    results = HotelSummarySerializer(many=True)


class ReelResponseSerializer(serializers.Serializer):
    """Reel feed envelope; `next`/`previous` are null because ranking is limit-based."""

    strategy = serializers.CharField()
    cold_start = serializers.BooleanField()
    count = serializers.IntegerField(help_text="Total visible reels available.")
    next = serializers.CharField(allow_null=True)
    previous = serializers.CharField(allow_null=True)
    results = ReelSerializer(many=True)


def serialize_results(scored, hotels_by_id, strategy, cold_start) -> dict:
    """Render ``{strategy, cold_start, results}`` preserving the scored order.

    Iterating ``scored`` (not the hydrated hotels) is what keeps ranking intact;
    ``hotels_by_id`` is only a lookup table.
    """
    results = []
    for item in scored:
        hotel = hotels_by_id.get(item.hotel_id)
        if hotel is not None:
            results.append(HotelSummarySerializer(hotel).data)
    return {"strategy": strategy, "cold_start": cold_start, "results": results}


def serialize_reel_results(
    scored, hotels_by_id, strategy, cold_start, request=None, liked_ids=None
) -> dict:
    """Render ``{strategy, cold_start, results}`` for reels preserving scored order.

    Iterating ``scored`` (not the hydrated hotels) is what keeps ranking intact;
    ``hotels_by_id`` is only a lookup table.
    """
    results = []
    for item in scored:
        hotel = hotels_by_id.get(item.reel_id)
        if hotel is not None:
            results.append(
                ReelSerializer(
                    hotel,
                    context={"request": request, "liked_ids": liked_ids},
                ).data
            )
    return {"strategy": strategy, "cold_start": cold_start, "results": results}
