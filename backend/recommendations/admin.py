"""Django admin for the recommendation system.

Boost/demote (R7) and the nightly conversion report live here; the event stream
is browsable read-only for debugging.
"""
from django.contrib import admin

from .engines import clear_result_cache
from .models import ItemOverride, MetricSnapshot, TrackingEvent


@admin.register(ItemOverride)
class ItemOverrideAdmin(admin.ModelAdmin):
    list_display = ("item_type", "item_id", "modifier", "active", "reason", "updated_at")
    list_filter = ("item_type", "active")
    search_fields = ("item_id", "reason")
    fields = ("item_type", "item_id", "modifier", "active", "reason")

    def save_model(self, request, obj, form, change):
        obj.updated_by = request.user if request.user.is_authenticated else None
        # Re-clamp here too: admins are a trust boundary, not trusted input.
        obj.modifier = max(-1.0, min(1.0, float(obj.modifier or 0.0)))
        super().save_model(request, obj, form, change)

    def save_related(self, request, form, formsets, change):
        super().save_related(request, form, formsets, change)
        # Overrides are mirrored into Redis; the result cache must not serve
        # stale rankings against a changed modifier.
        clear_result_cache()


@admin.register(MetricSnapshot)
class MetricSnapshotAdmin(admin.ModelAdmin):
    list_display = (
        "date",
        "surface",
        "item_type",
        "impressions",
        "clicks",
        "bookings",
        "ctr",
        "conversion",
    )
    list_filter = ("surface", "item_type")
    ordering = ("-date", "surface")
    readonly_fields = list_display

    def has_add_permission(self, request):
        return False  # snapshots are written by the worker only

    def has_change_permission(self, request, obj=None):
        return False


@admin.register(TrackingEvent)
class TrackingEventAdmin(admin.ModelAdmin):
    list_display = ("created_at", "user", "anon_key", "action", "item_type", "item_id")
    list_filter = ("action", "item_type")
    date_hierarchy = "created_at"
    ordering = ("-created_at",)
    search_fields = ("item_id", "anon_key")

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False
