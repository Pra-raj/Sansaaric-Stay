"""Recommendation endpoints + the tracked-event intake.

Both ranking endpoints are public and delegate visibility to the same helpers
the rest of the API uses, so a draft or archived hotel is unreachable exactly
as on ``/api/hotels``. ``/api/events`` is the behaviour-tracking intake — it
accepts anonymous batches (throttled per IP) and carries no PII by design.
"""
import hashlib
import logging
import uuid
from datetime import timedelta

from django.db.models import Count
from django.utils import timezone
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import status, serializers as drf_serializers
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from api.serializers import DetailErrorSerializer
from api.visibility import visible_hotel_or_404

from . import engines
from . import events as events_module
from . import features as features_module
from . import registry
from . import serializers as reco_serializers
from .models import ReelComment, ReelLike
from .serializers import (
    ReelResponseSerializer,
    RecommendationResponseSerializer,
    serialize_results,
    serialize_reel_results,
)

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

ReelLikeResponse = inline_serializer(
    name="ReelLikeResponse", fields={"likes": drf_serializers.IntegerField()}
)
ReelCommentPage = inline_serializer(
    name="ReelCommentPage",
    fields={
        "count": drf_serializers.IntegerField(),
        "next": drf_serializers.CharField(allow_null=True),
        "previous": drf_serializers.CharField(allow_null=True),
        "results": drf_serializers.ListField(child=drf_serializers.DictField()),
    },
)
ReelCommentCreated = inline_serializer(
    name="ReelCommentCreated",
    fields={
        "id": drf_serializers.CharField(),
        "text": drf_serializers.CharField(),
        "created_at": drf_serializers.CharField(),
        "author_name": drf_serializers.CharField(),
        "is_own": drf_serializers.BooleanField(),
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
    # Only the fields the ranker/attribution actually reads are stored. Free-form
    # client context would otherwise put arbitrary text (possibly PII) in the
    # event stream despite the no-PII contract.
    allowed = {"source_surface", "surface", "query", "seconds", "position"}
    clean_context = {}
    for key, value in context.items():
        if key not in allowed:
            continue
        if isinstance(value, str):
            clean_context[key] = value[: registry.MAX_CONTEXT_SEARCH_TEXT]
        elif isinstance(value, (int, float, bool)):
            clean_context[key] = value

    ts = entry.get("ts")
    if ts is not None:
        try:
            parsed = timezone.datetime.fromisoformat(str(ts).replace("Z", "+00:00"))
            if parsed.tzinfo is None:
                parsed = timezone.make_aware(parsed)
            now = timezone.now()
            if parsed < now - timedelta(days=90) or parsed > now + timedelta(minutes=5):
                ts = None
        except (TypeError, ValueError):
            ts = None

    return {
        "id": event_id,
        "item_type": item_type,
        "item_id": str(item_id),
        "action": action,
        "context": clean_context,
        "ts": ts,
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
            200: ReelResponseSerializer,
            400: FIELD_ERRORS,
        },
    )
    def get(self, request):
        cfg = engines.config()
        params = reco_serializers.RecommendationParams.from_query(
            request.query_params, default_limit=cfg.get("REEL_DEFAULT_LIMIT")
        )
        user_id = request.user.id if request.user.is_authenticated else None

        key = params.cache_key(
            user_id, surface="reels", ab=cfg.get("REEL_AB_SPLIT", 1.0)
        )
        cached = engines.cache_get(key)
        if cached is not None:
            return Response(cached)

        user = request.user if request.user.is_authenticated else None
        profile = engines.read_profile(user, item_type="reel")

        from api.visibility import visible_hotel_list

        queryset = visible_hotel_list(user)
        features = _load_reel_features(queryset, cfg)

        if not features:
            payload = {
                "strategy": engines.strategy_for(profile),
                "cold_start": engines.is_cold_start(profile),
                "count": 0,
                "next": None,
                "previous": None,
                "results": [],
            }
            engines.cache_set(key, payload)
            return Response(payload)

        scored = engines.rank_reels(
            features, profile, cfg=cfg, exclude=set(params.exclude), user_id=user_id
        )

        # Newest-first injection for cold-start users (exploration / serendipity).
        if engines.is_cold_start(profile):
            scored = _inject_newest_first(
                scored, features,
                injection_rate=cfg.get("REEL_NEWEST_INJECTION_RATE", 0.15),
                exclude=params.exclude,
            )

        # Rollback knob from the design doc: 0.0 serves every caller the old
        # newest-first feed, values in (0, 1) split traffic deterministically.
        split = cfg.get("REEL_AB_SPLIT", 1.0)
        try:
            split = float(split)
        except (TypeError, ValueError):
            split = 1.0
        identity = str(user_id) if user_id else "anon"
        bucket = int(hashlib.md5(identity.encode()).hexdigest()[:4], 16) / 0xFFFF
        if bucket >= split:
            scored = _newest_first(scored, features)

        scored = scored[: params.limit]

        # Hydrate hotel objects for serialization.
        wanted = [item.reel_id for item in scored]
        hotels = (
            queryset.select_related("location", "video")
            .filter(id__in=wanted)
            .annotate(
                likes_count=Count("reel_likes", distinct=True),
                comments_count=Count("reel_comments", distinct=True),
            )
        )
        hotels_by_id = {hotel.id: hotel for hotel in hotels}
        liked_ids = None
        if user_id:
            liked_ids = set(
                ReelLike.objects.filter(
                    user_id=user_id, hotel_id__in=wanted
                ).values_list("hotel_id", flat=True)
            )

        payload = serialize_reel_results(
            scored, hotels_by_id,
            engines.strategy_for(profile),
            engines.is_cold_start(profile),
            request=request,
            liked_ids=liked_ids,
        )
        # The endpoint is limit-based (no page cursor); expose the total so
        # clients can report coverage without guessing from `results`.
        payload["count"] = len(features)
        payload["next"] = None
        payload["previous"] = None
        engines.cache_set(key, payload)
        logger.info(
            "reels user=%s strategy=%s cold_start=%s returned=%d",
            user_id or "anon",
            payload["strategy"],
            payload["cold_start"],
            len(payload["results"]),
        )
        return Response(payload)


def _load_reel_features(queryset, cfg):
    """Read ReelFeatures from the shared cache, warming missing ids from SQL.

    Mirrors the hotel path in ``engines.rank_visible_hotels``. Engagement counts
    are supplied on the cold-miss query too, otherwise the nightly feature
    build would never influence the live popularity path.
    """
    ids = list(queryset.values_list("id", flat=True))
    features = features_module.load_reel_features(ids) if ids else {}

    missing = [reel_id for reel_id in ids if reel_id not in features]
    if missing:
        from . import training

        engagement = training.build_reel_engagement_map("reel", training.CTR_WINDOW_DAYS)
        fallback = features_module.reel_features(
            queryset.filter(id__in=missing),
            engagement,
            cfg["RATING_PRIOR"],
            cfg["RATING_PRIOR_WEIGHT"],
        )
        for reel_id, feature in fallback.items():
            features[reel_id] = feature
            features_module.store_reel_feature(feature)
    return features


def _newest_first(scored, features):
    """Legacy ordering: newest video first. Used by the A/B rollback knob."""
    order = {
        reel_id: position
        for position, (reel_id, _) in enumerate(
            sorted(
                features.items(),
                key=lambda item: item[1].created_at or "",
                reverse=True,
            )
        )
    }
    return sorted(scored, key=lambda item: order.get(item.reel_id, len(order)))


def _inject_newest_first(scored, features, injection_rate=0.15, exclude=None):
    """Interleave newest-first reels into scored results for cold-start users.

    Replaces the lowest-scored results with reels ordered by ``created_at`` desc,
    ensuring new content gets exposure even when the user has no history. Caller
    exclusions are respected, and a short candidate list never replaces every
    scored result.
    """
    if injection_rate <= 0 or not scored:
        return scored

    exclude = exclude or set()
    newest_first = sorted(
        features.items(),
        key=lambda item: item[1].created_at or "",
        reverse=True,
    )
    scored_ids = {item.reel_id for item in scored}
    inject_candidates = [
        rid for rid, _ in newest_first if rid not in scored_ids and rid not in exclude
    ]

    num_to_inject = min(len(inject_candidates), max(1, int(len(scored) * injection_rate)))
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


# --- reel engagement ---------------------------------------------------------


def _comment_payload(comment, include_email: bool = False, request=None) -> dict:
    user = comment.user
    payload = {
        "id": str(comment.id),
        "text": comment.text,
        "created_at": comment.created_at.isoformat(),
        "author_name": user.get_full_name() or user.username,
    }
    if include_email:
        payload["author_email"] = user.email
    viewer = getattr(request, "user", None)
    payload["is_own"] = bool(
        viewer is not None
        and getattr(viewer, "is_authenticated", False)
        and viewer.pk == comment.user_id
    )
    return payload


def _page_link(request, page: int, page_size: int) -> str:
    params = request.query_params.copy()
    params["page"] = str(page)
    params["page_size"] = str(page_size)
    return request.build_absolute_uri("?" + params.urlencode())


def _paginate_comments(request, queryset, include_email: bool = False) -> dict:
    try:
        page = int(request.query_params.get("page", 1))
        page_size = int(request.query_params.get("page_size", 20))
    except (TypeError, ValueError):
        raise ValidationError({"page": "Must be an integer."})
    page = max(1, page)
    page_size = max(1, min(100, page_size))

    total = queryset.count()
    start = (page - 1) * page_size
    rows = list(queryset[start : start + page_size])
    return {
        "count": total,
        "next": _page_link(request, page + 1, page_size) if start + page_size < total else None,
        "previous": _page_link(request, page - 1, page_size) if page > 1 else None,
        "results": [_comment_payload(row, include_email, request) for row in rows],
    }


class ReelLikeView(APIView):
    """POST/DELETE a like on a reel (identified by its hotel id)."""

    permission_classes = [IsAuthenticated]
    serializer_class = ReelLikeResponse  # schema only; the view builds its own payload

    def _reel(self, request, reel_id):
        return visible_hotel_or_404(reel_id, request.user)

    @extend_schema(
        operation_id="reel_like",
        tags=["Reels"],
        responses={200: ReelLikeResponse},
    )
    def post(self, request, reel_id):
        hotel = self._reel(request, reel_id)
        ReelLike.objects.get_or_create(user=request.user, hotel=hotel)
        engines.bump_result_generation()
        likes = ReelLike.objects.filter(hotel=hotel).count()
        return Response({"likes": likes})

    @extend_schema(
        operation_id="reel_unlike",
        tags=["Reels"],
        responses={200: ReelLikeResponse},
    )
    def delete(self, request, reel_id):
        hotel = self._reel(request, reel_id)
        ReelLike.objects.filter(user=request.user, hotel=hotel).delete()
        engines.bump_result_generation()
        likes = ReelLike.objects.filter(hotel=hotel).count()
        return Response({"likes": likes})


class ReelCommentListView(APIView):
    """List comments newest-first, or post a new one (authenticated)."""

    @extend_schema(
        operation_id="reel_comments_list",
        tags=["Reels"],
        responses={200: ReelCommentPage},
    )
    def get(self, request, reel_id):
        hotel = visible_hotel_or_404(reel_id, request.user)
        queryset = ReelComment.objects.filter(hotel=hotel).select_related("user")
        return Response(_paginate_comments(request, queryset))

    @extend_schema(
        operation_id="reel_comment_create",
        tags=["Reels"],
        auth=[{"SupabaseJWT": []}],
        request=inline_serializer(
            name="ReelCommentCreate",
            fields={"text": drf_serializers.CharField(max_length=300)},
        ),
        responses={201: ReelCommentCreated},
    )
    def post(self, request, reel_id):
        if not request.user.is_authenticated:
            return Response(
                {"detail": "Authentication credentials were not provided."},
                status=status.HTTP_401_UNAUTHORIZED,
            )
        hotel = visible_hotel_or_404(reel_id, request.user)
        text = str(request.data.get("text") or "").strip()
        if not text or len(text) > 300:
            raise ValidationError({"text": "Must be 1-300 characters."})
        comment = ReelComment.objects.create(user=request.user, hotel=hotel, text=text)
        engines.bump_result_generation()
        return Response(_comment_payload(comment), status=status.HTTP_201_CREATED)


class ReelCommentDetailView(APIView):
    """Delete your own comment."""

    permission_classes = [IsAuthenticated]

    @extend_schema(
        operation_id="reel_comment_delete",
        tags=["Reels"],
        auth=[{"SupabaseJWT": []}],
        responses={204: None},
    )
    def delete(self, request, reel_id, comment_id):
        visible_hotel_or_404(reel_id, request.user)
        deleted, _ = ReelComment.objects.filter(
            id=comment_id, hotel_id=reel_id, user=request.user
        ).delete()
        if not deleted:
            return Response(status=status.HTTP_404_NOT_FOUND)
        engines.bump_result_generation()
        return Response(status=status.HTTP_204_NO_CONTENT)


class AdminReelCommentListView(APIView):
    """Staff view of comments, including author email."""

    permission_classes = [IsAuthenticated]

    @extend_schema(
        operation_id="admin_reel_comments_list",
        tags=["Admin"],
        responses={200: ReelCommentPage},
    )
    def get(self, request, reel_id):
        if not request.user.is_staff:
            return Response(status=status.HTTP_403_FORBIDDEN)
        visible_hotel_or_404(reel_id, request.user)
        queryset = ReelComment.objects.filter(hotel_id=reel_id).select_related("user")
        return Response(_paginate_comments(request, queryset, include_email=True))


class AdminReelCommentDetailView(APIView):
    """Staff deletion of any comment."""

    permission_classes = [IsAuthenticated]

    @extend_schema(
        operation_id="admin_reel_comment_delete",
        tags=["Admin"],
        responses={204: None},
    )
    def delete(self, request, reel_id, comment_id):
        if not request.user.is_staff:
            return Response(status=status.HTTP_403_FORBIDDEN)
        visible_hotel_or_404(reel_id, request.user)
        deleted, _ = ReelComment.objects.filter(id=comment_id, hotel_id=reel_id).delete()
        if not deleted:
            return Response(status=status.HTTP_404_NOT_FOUND)
        engines.bump_result_generation()
        return Response(status=status.HTTP_204_NO_CONTENT)

