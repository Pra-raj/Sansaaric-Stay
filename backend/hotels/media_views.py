from django.db import transaction
from django.db.models import Max, Min
from django.shortcuts import get_object_or_404
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from api.exceptions import InvalidMediaFile
from api.pagination import paginated_response
from api.permissions import IsStaff
from api.schema import paginated_response_schema
from api.serializers import DetailErrorSerializer
from api.visibility import visible_hotel_or_404

from .media import validate_image_file, validate_video_file
from .media_serializers import (
    HotelMediaSerializer,
    HotelPhotoSerializer,
    HotelVideoAdminSerializer,
    PhotoOrderSerializer,
    PhotoUploadSerializer,
    ReelSerializer,
    VideoUploadSerializer,
)
from .models import Hotel, HotelPhoto, HotelVideo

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


class AdminHotelPhotoView(APIView):
    permission_classes = [IsStaff]

    @extend_schema(
        methods=["POST"],
        operation_id="admin_hotel_photo_create",
        tags=["Admin / Hotels"],
        request=PhotoUploadSerializer,
        responses={
            201: HotelPhotoSerializer,
            400: DetailErrorSerializer,
            401: DetailErrorSerializer,
            403: DetailErrorSerializer,
            404: DetailErrorSerializer,
            413: DetailErrorSerializer,
        },
    )
    def post(self, request, hotel_id):
        hotel = get_object_or_404(Hotel, pk=hotel_id)
        uploaded = request.FILES.get("file")
        if uploaded is None:
            raise InvalidMediaFile("No file was provided.")
        validate_image_file(uploaded)
        serializer = PhotoUploadSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        last_order = hotel.photos.aggregate(value=Max("order"))["value"]
        photo = HotelPhoto.objects.create(
            hotel=hotel,
            file=uploaded,
            order=0 if last_order is None else last_order + 1,
            alt=serializer.validated_data["alt"],
        )
        return Response(HotelPhotoSerializer(photo).data, status=status.HTTP_201_CREATED)


class AdminHotelPhotoDetailView(APIView):
    permission_classes = [IsStaff]

    @extend_schema(
        methods=["DELETE"],
        operation_id="admin_hotel_photo_destroy",
        tags=["Admin / Hotels"],
        request=None,
        responses={
            204: None,
            401: DetailErrorSerializer,
            403: DetailErrorSerializer,
            404: DetailErrorSerializer,
        },
    )
    def delete(self, request, hotel_id, photo_id):
        photo = get_object_or_404(HotelPhoto, pk=photo_id, hotel_id=hotel_id)
        photo.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class AdminHotelPhotosOrderView(APIView):
    permission_classes = [IsStaff]

    @extend_schema(
        methods=["PATCH"],
        operation_id="admin_hotel_photos_reorder",
        tags=["Admin / Hotels"],
        request=PhotoOrderSerializer,
        responses={
            200: HotelPhotoSerializer(many=True),
            400: DetailErrorSerializer,
            401: DetailErrorSerializer,
            403: DetailErrorSerializer,
            404: DetailErrorSerializer,
        },
    )
    def patch(self, request, hotel_id):
        hotel = get_object_or_404(Hotel, pk=hotel_id)
        ids = request.data.get("ids")
        if not isinstance(ids, list) or any(
            isinstance(item, bool) or not isinstance(item, int) for item in ids
        ):
            raise InvalidMediaFile("ids must be a list of photo ids.")
        current = list(hotel.photos.values_list("id", flat=True))
        if len(ids) != len(current) or len(set(ids)) != len(ids) or set(ids) != set(current):
            raise InvalidMediaFile("ids must contain every photo id exactly once.")
        with transaction.atomic():
            for order, photo_id in enumerate(ids):
                HotelPhoto.objects.filter(pk=photo_id, hotel=hotel).update(order=order)
        return Response(HotelPhotoSerializer(hotel.photos.all(), many=True).data)


class AdminHotelVideoView(APIView):
    permission_classes = [IsStaff]

    @extend_schema(
        methods=["POST"],
        operation_id="admin_hotel_video_replace",
        tags=["Admin / Hotels"],
        request=VideoUploadSerializer,
        responses={
            201: HotelVideoAdminSerializer,
            400: DetailErrorSerializer,
            401: DetailErrorSerializer,
            403: DetailErrorSerializer,
            404: DetailErrorSerializer,
            413: DetailErrorSerializer,
        },
    )
    def post(self, request, hotel_id):
        hotel = get_object_or_404(Hotel, pk=hotel_id)
        uploaded = request.FILES.get("file")
        if uploaded is None:
            raise InvalidMediaFile("No file was provided.")
        validate_video_file(uploaded)
        poster = request.FILES.get("poster")
        if poster is not None:
            validate_image_file(poster)
        serializer = VideoUploadSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            HotelVideo.objects.filter(hotel=hotel).delete()
            video = HotelVideo.objects.create(
                hotel=hotel,
                file=uploaded,
                poster=serializer.validated_data.get("poster"),
                caption=serializer.validated_data["caption"],
            )
        return Response(
            HotelVideoAdminSerializer(video).data, status=status.HTTP_201_CREATED
        )

    @extend_schema(
        methods=["DELETE"],
        operation_id="admin_hotel_video_destroy",
        tags=["Admin / Hotels"],
        request=None,
        responses={
            204: None,
            401: DetailErrorSerializer,
            403: DetailErrorSerializer,
            404: DetailErrorSerializer,
        },
    )
    def delete(self, request, hotel_id):
        video = get_object_or_404(HotelVideo, hotel_id=hotel_id)
        video.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
