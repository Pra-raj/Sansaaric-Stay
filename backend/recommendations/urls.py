"""URL routes for the recommendation app.

Same two paths the frontend has always called, plus the tracking intake.
"""
from django.urls import path

from . import views

urlpatterns = [
    path("api/recommendations", views.RecommendationListView.as_view(), name="recommendation_list"),
    path(
        "api/recommendations/similar/<int:hotel_id>",
        views.SimilarHotelListView.as_view(),
        name="recommendation_similar",
    ),
    path("api/events", views.EventCreateView.as_view(), name="event_create"),
]
