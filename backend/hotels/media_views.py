from django.db.models import Min
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework.response import Response
from rest_framework.views import APIView

from api.pagination import paginated_response
from api.schema import paginated_response_schema
from api.serializers import DetailErrorSerializer
from api.visibility import visible_hotel_or_404

from .media_serializers import HotelMediaSerializer, ReelSerializer
from .models import Hotel

PAGINATION_PARAMETERS = [
    OpenApiParameter(
        "page", int, OpenApiParameter.QUERY, description="Page number (1-based)."
    ),
    OpenApiParameter(
        "page_size", int, OpenApiParameter.QUERY, description="Items per page (max 100)."
    ),
]


class HotelMediaView(APIView):
    @extend_schema(
        methods=["GET"],
        operation_id="hotel_media_retrieve",
        tags=["Hotels"],
        auth=[],
        responses={200: HotelMediaSerializer, 404: DetailErrorSerializer},
    )
    def get(self, request, hotel_id):
        hotel = visible_hotel_or_404(hotel_id, request.user)
        payload = {"photos": hotel.photos.all(), "video": getattr(hotel, "video", None)}
        return Response(HotelMediaSerializer(payload).data)


class ReelListView(APIView):
    @extend_schema(
        methods=["GET"],
        operation_id="reels_list",
        tags=["Hotels"],
        auth=[],
        parameters=PAGINATION_PARAMETERS,
        responses={200: paginated_response_schema("PagedReelList", ReelSerializer)},
    )
    def get(self, request):
        queryset = (
            Hotel.objects.filter(status=Hotel.STATUS_PUBLISHED, video__isnull=False)
            .select_related("location", "video")
            .annotate(min_price=Min("rooms__base_price"))
            .order_by("-video__created_at", "-created_at")
        )
        return paginated_response(queryset, request, self, ReelSerializer)
