"""Recommendation endpoints + the tracked-event intake.

Both ranking endpoints are public and delegate visibility to the same helpers
the rest of the API uses, so a draft or archived hotel is unreachable exactly
as on ``/api/hotels``. ``/api/events`` is the behaviour-tracking intake — it
accepts anonymous batches (throttled per IP) and carries no PII by design.
"""
import logging
import uuid

from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import status, serializers as drf_serializers
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from api.serializers import DetailErrorSerializer
from api.visibility import visible_hotel_or_404

from . import engines
from . import events as events_module
from . import registry
from . import serializers as reco_serializers
from .serializers import RecommendationResponseSerializer, serialize_results, serialize_reel_results

logger = logging.getLogger(__name__)

FIELD_ERRORS = {"type": "object", "additionalProperties": {}}

LIMIT_PARAMETER = OpenApiParameter(
    "limit", int, OpenApiParameter.QUERY, description="Items to return."
)
EXCLUDE_PARAMETER = OpenApiParameter(
    "exclude",
    str,
    OpenApiParameter.QUERY,
    description="Comma-separated hotel ids to leave out.",
)
WINDOW_PARAMETERS = [
    OpenApiParameter(
        "check_in", str, OpenApiParameter.QUERY, description="ISO date; needs check_out."
    ),
    OpenApiParameter(
        "check_out", str, OpenApiParameter.QUERY, description="ISO date; needs check_in."
    ),
    OpenApiParameter(
        "guests", int, OpenApiParameter.QUERY, description="Party size; needs both dates."
    ),
]

EventBatchRequest = inline_serializer(
    name="EventBatch",
    fields={
        "events": drf_serializers.ListField(
            child=drf_serializers.DictField(),
            help_text="Up to 50 tracked events; each {id, item_type, item_id, action, context?}.",
        ),
    },
)


def _validate_event(entry, index: int) -> dict:
    """Validate one event entry and normalize the context we are willing to store."""
    if not isinstance(entry, dict):
        raise ValidationError({"events": f"Entry {index} must be an object."})

    raw_id = entry.get("id")
    if not isinstance(raw_id, str):
        raise ValidationError({"id": f"Entry {index}: 'id' must be a UUID string."})
    try:
        event_id = str(uuid.UUID(raw_id))
    except ValueError:
        raise ValidationError({"id": f"Entry {index}: 'id' must be a UUID string."})

    item_type = entry.get("item_type")
    item_id = entry.get("item_id")
    action = entry.get("action")
    if not isinstance(item_id, (str, int)):
        raise ValidationError({"item_id": f"Entry {index}: 'item_id' must be a string."})

    try:
        registry.validate(str(item_type or ""), str(item_id), str(action or ""))
    except ValidationError as exc:
        detail = {
            key: [f"Entry {index}: {msg}" for msg in (value if isinstance(value, list) else [value])]
            for key, value in exc.detail.items()
        }
        raise ValidationError(detail)

    context = entry.get("context")
    if context is None:
        context = {}
    if not isinstance(context, dict):
        raise ValidationError({"context": f"Entry {index}: 'context' must be an object."})
    query = context.get("query")
    if isinstance(query, str) and len(query) > registry.MAX_CONTEXT_SEARCH_TEXT:
        context["query"] = query[: registry.MAX_CONTEXT_SEARCH_TEXT]

    return {
        "id": event_id,
        "item_type": item_type,
        "item_id": str(item_id),
        "action": action,
        "context": context,
        "ts": entry.get("ts"),
    }


class RecommendationListView(APIView):
    @extend_schema(
        methods=["GET"],
        operation_id="recommendations_list",
        tags=["Recommendations"],
        auth=[],
        summary="Personalized hotel picks, or popularity-ranked for anonymous callers.",
        parameters=[LIMIT_PARAMETER, EXCLUDE_PARAMETER, *WINDOW_PARAMETERS],
        responses={
            200: RecommendationResponseSerializer,
            400: FIELD_ERRORS,
        },
    )
    def get(self, request):
        params = reco_serializers.RecommendationParams.from_query(request.query_params)
        user_id = request.user.id if request.user.is_authenticated else None

        key = params.cache_key(user_id)
        cached = engines.cache_get(key)
        if cached is not None:
            return Response(cached)

        user = request.user if request.user.is_authenticated else None
        profile = engines.read_profile(user)
        scored, hotels_by_id = engines.rank_visible_hotels(user, params, profile=profile)
        scored = scored[: params.limit]

        payload = serialize_results(
            scored,
            hotels_by_id,
            engines.strategy_for(profile),
            engines.is_cold_start(profile),
        )
        engines.cache_set(key, payload)
        logger.info(
            "recommendations user=%s strategy=%s cold_start=%s returned=%d",
            user_id or "anon",
            payload["strategy"],
            payload["cold_start"],
            len(payload["results"]),
        )
        return Response(payload)


class SimilarHotelListView(APIView):
    @extend_schema(
        methods=["GET"],
        operation_id="recommendations_similar",
        tags=["Recommendations"],
        auth=[],
        summary="Hotels similar to the given property, by co-visit and content fit.",
        parameters=[LIMIT_PARAMETER],
        responses={
            200: RecommendationResponseSerializer,
            400: FIELD_ERRORS,
            404: DetailErrorSerializer,
        },
    )
    def get(self, request, hotel_id):
        hotel = visible_hotel_or_404(hotel_id, request.user)
        user_id = request.user.id if request.user.is_authenticated else None

        cfg = engines.config()
        params = reco_serializers.RecommendationParams.from_query(
            request.query_params, default_limit=cfg.get("DEFAULT_SIMILAR_LIMIT", 6)
        )
        # The seed never appears in its own results, whatever `exclude` says.
        params.exclude.add(hotel.id)

        # Keyed on the caller's identity, not a shared anonymous key: owners
        # and staff legitimately see their own drafts, and a shared key would
        # hand those to anonymous callers — the old rule, retained.
        key = params.cache_key(user_id, seed=str(hotel.id))
        cached = engines.cache_get(key)
        if cached is not None:
            return Response(cached)

        from api.visibility import visible_hotel_list
        from . import features as features_module
        from .serializers import serialize_results

        queryset = visible_hotel_list(request.user)
        features = features_module.hotel_features(
            queryset, cfg["RATING_PRIOR"], cfg["RATING_PRIOR_WEIGHT"]
        )

        scored = engines.similar(features, hotel.id, cfg, user_id)[: params.limit]
        hotels_by_id = engines.hydrate_hotels(scored, features, queryset)
        payload = serialize_results(scored, hotels_by_id, "similar", False)
        engines.cache_set(key, payload)
        logger.info(
            "similar user=%s seed=%s returned=%d",
            user_id or "anon",
            hotel.id,
            len(payload["results"]),
        )
        return Response(payload)


class ReelRecommendationListView(APIView):
    @extend_schema(
        methods=["GET"],
        operation_id="reels_list",
        tags=["Recommendations"],
        auth=[],
        summary="Personalized reel feed, or popularity-ranked for anonymous callers.",
        parameters=[LIMIT_PARAMETER, EXCLUDE_PARAMETER, *WINDOW_PARAMETERS],
        responses={
            200: RecommendationResponseSerializer,
            400: FIELD_ERRORS,
        },
    )
    def get(self, request):
        params = reco_serializers.RecommendationParams.from_query(request.query_params)
        user_id = request.user.id if request.user.is_authenticated else None

        key = params.cache_key(user_id, surface="reels")
        cached = engines.cache_get(key)
        if cached is not None:
            return Response(cached)

        user = request.user if request.user.is_authenticated else None
        profile = engines.read_profile(user)
        cfg = engines.config()

        from api.visibility import visible_hotel_list
        from . import features as features_module

        queryset = visible_hotel_list(user)
        features = features_module.reel_features(queryset)

        if not features:
            payload = {
                "strategy": engines.strategy_for(profile),
                "cold_start": engines.is_cold_start(profile),
                "results": [],
            }
            engines.cache_set(key, payload)
            return Response(payload)

        scored = engines.rank_reels(
            features, profile, cfg=cfg, exclude=set(params.exclude), user_id=user_id
        )

        # Newest-first injection for cold-start users (exploration / serendipity).
        if engines.is_cold_start(profile):
            scored = _inject_newest_first(scored, features, injection_rate=0.15)

        scored = scored[: params.limit]

        # Hydrate hotel objects for serialization.
        wanted = [item.reel_id for item in scored]
        hotels = queryset.select_related("location", "video").filter(id__in=wanted)
        hotels_by_id = {hotel.id: hotel for hotel in hotels}

        payload = serialize_reel_results(
            scored, hotels_by_id,
            engines.strategy_for(profile),
            engines.is_cold_start(profile),
        )
        engines.cache_set(key, payload)
        logger.info(
            "reels user=%s strategy=%s cold_start=%s returned=%d",
            user_id or "anon",
            payload["strategy"],
            payload["cold_start"],
            len(payload["results"]),
        )
        return Response(payload)


def _inject_newest_first(scored, features, injection_rate=0.15):
    """Interleave newest-first reels into scored results for cold-start users.

    Replaces the lowest-scored results with reels ordered by ``created_at`` desc,
    ensuring new content gets exposure even when the user has no history.
    """
    if injection_rate <= 0 or not scored:
        return scored

    newest_first = sorted(
        features.items(),
        key=lambda item: item[1].created_at or "",
        reverse=True,
    )
    scored_ids = {item.reel_id for item in scored}
    inject_candidates = [rid for rid, _ in newest_first if rid not in scored_ids]

    num_to_inject = max(1, int(len(scored) * injection_rate))
    inject_ids = inject_candidates[:num_to_inject]

    result = list(scored)
    for i, rid in enumerate(inject_ids):
        pos = len(result) - 1 - i
        if pos >= 0:
            result[pos] = engines.ScoredReel(
                reel_id=rid,
                score=result[pos].score,
                context=0.0,
                affinity=0.0,
            )
    return result


class EventCreateView(APIView):
    @extend_schema(
        methods=["POST"],
        operation_id="events_create",
        tags=["Recommendations"],
        auth=[{"SupabaseJWT": []}],
        summary="Batched behavioural events (impressions, views, clicks, searches, saves).",
        request=EventBatchRequest,
        responses={
            204: None,
            400: DetailErrorSerializer,
        },
    )
    def post(self, request):
        if not events_module.throttle_allow(request):
            raise events_module.throttle_error()

        batch = request.data.get("events")
        if not isinstance(batch, list) or not batch:
            raise ValidationError({"events": "Must be a non-empty list of event objects."})
        max_batch = engines.config().get("MAX_BATCH", 50)
        if len(batch) > max_batch:
            raise ValidationError(
                {"events": f"Maximum {max_batch} events per batch; send more batches."}
            )

        parsed = [_validate_event(entry, index) for index, entry in enumerate(batch)]

        user_id = request.user.id if request.user.is_authenticated else None
        anon_key = str(request.headers.get("X-Anon-Key", "")).strip()[:64]
        if user_id is None and not anon_key:
            raise ValidationError(
                {
                    "anon_key": "Send the X-Anon-Key header for anonymous event batches "
                    "(same key must be reused by the same device)."
                }
            )

        rows = events_module.build_rows(parsed, user_id, anon_key)
        path = events_module.record(rows)
        logger.info(
            "events user=%s anon=%s n=%d path=%s",
            user_id or "anon",
            bool(anon_key),
            len(rows),
            path,
        )
        return Response(status=status.HTTP_204_NO_CONTENT)

