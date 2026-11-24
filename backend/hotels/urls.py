from django.urls import path

from . import media_views, views

urlpatterns = [
    path("api/hotels", views.HotelListView.as_view(), name="hotel_list"),
    path("api/hotels/<int:hotel_id>", views.HotelDetailView.as_view(), name="hotel_detail"),
    path(
        "api/hotels/<int:hotel_id>/media",
        media_views.HotelMediaView.as_view(),
        name="hotel_media",
    ),
    path("api/reels", media_views.ReelListView.as_view(), name="reel_list"),
    path("api/locations", views.LocationListView.as_view(), name="location_list"),
    path(
        "api/locations/<uuid:location_id>",
        views.LocationDetailView.as_view(),
        name="location_detail",
    ),
    path("api/admin/hotels", views.AdminHotelListView.as_view(), name="admin_hotel_list"),
    path(
        "api/admin/hotels/<int:hotel_id>/photos",
        media_views.AdminHotelPhotoView.as_view(),
        name="admin_hotel_photo_list",
    ),
    path(
        "api/admin/hotels/<int:hotel_id>/photos/order",
        media_views.AdminHotelPhotosOrderView.as_view(),
        name="admin_hotel_photo_order",
    ),
    path(
        "api/admin/hotels/<int:hotel_id>/photos/<int:photo_id>",
        media_views.AdminHotelPhotoDetailView.as_view(),
        name="admin_hotel_photo_detail",
    ),
    path(
        "api/admin/hotels/<int:hotel_id>/video",
        media_views.AdminHotelVideoView.as_view(),
        name="admin_hotel_video",
    ),
    path(
        "api/admin/hotels/<int:hotel_id>",
        views.AdminHotelDetailView.as_view(),
        name="admin_hotel_detail",
    ),
]
