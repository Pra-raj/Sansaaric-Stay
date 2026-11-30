"""Persistence for the recommendation system.

Three models, one migration (the old engine had none):

``TrackingEvent``
    The behavioural event stream (impressions, views, clicks, searches, saves).
    Written on the fast path into a Redis buffer and drained by the worker into
    this table; the HTTP path falls back to a direct insert when Redis is down.
    ``id`` doubles as a client-provided idempotency key, so a retried POST
    cannot double-count an impression.

``ItemOverride``
    Business steering (boost/demote) applied additively after scoring.

``MetricSnapshot``
    Nightly conversion report — the north-star metric (booking conversion) made
    auditable in Django admin.
"""
import uuid

from django.conf import settings
from django.db import models
from django.utils import timezone


class TrackingEvent(models.Model):
    """One tracked interaction. No PII by design (see docs §10.6)."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="recommendation_events",
    )
    anon_key = models.CharField(
        max_length=64, blank=True, default="", help_text="Client device id for anonymous callers."
    )
    item_type = models.CharField(max_length=16, db_index=True)
    item_id = models.CharField(max_length=64)
    action = models.CharField(max_length=24)
    context = models.JSONField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(
                fields=["item_type", "item_id", "action", "created_at"],
                name="trackingevent_item_action_idx",
            ),
            models.Index(fields=["user", "created_at"], name="trackingevent_user_idx"),
        ]

    def __str__(self):
        return f"{self.action} {self.item_type}:{self.item_id}"


class ItemOverride(models.Model):
    """Boost (+) or demote (−) a specific item; the additive `override(i)` term."""

    item_type = models.CharField(max_length=16)
    item_id = models.CharField(max_length=64)
    modifier = models.FloatField(
        default=0.0,
        help_text="Additive score modifier, clamped to [-1, 1] on save. Positive boosts.",
    )
    active = models.BooleanField(default=True)
    reason = models.CharField(max_length=200)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = [("item_type", "item_id")]

    def clean(self):
        from django.core.exceptions import ValidationError as DjangoValidationError

        if not -1.0 <= (self.modifier or 0.0) <= 1.0:
            raise DjangoValidationError({"modifier": "Must be between -1.0 and 1.0."})

    def save(self, *args, **kwargs):
        # Clamp rather than trusting every writer; keep the honest abs value.
        self.modifier = max(-1.0, min(1.0, float(self.modifier or 0.0)))
        super().save(*args, **kwargs)

    def __str__(self):
        sign = "+" if (self.modifier or 0) >= 0 else ""
        return f"{self.item_type}:{self.item_id} {sign}{self.modifier:.2f}"


class ReelLike(models.Model):
    """A guest's like on a hotel's promotional video (one per guest/reel)."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="reel_likes"
    )
    hotel = models.ForeignKey(
        "hotels.Hotel", on_delete=models.CASCADE, related_name="reel_likes"
    )
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        unique_together = [("user", "hotel")]

    def __str__(self):
        return f"like {self.hotel_id} by {self.user_id}"


class ReelComment(models.Model):
    """A public comment on a hotel's promotional video."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="reel_comments"
    )
    hotel = models.ForeignKey(
        "hotels.Hotel", on_delete=models.CASCADE, related_name="reel_comments"
    )
    text = models.CharField(max_length=300)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"comment {self.id} on {self.hotel_id}"


class MetricSnapshot(models.Model):
    """One nightly row per (date, surface, item_type). First-touch attribution."""

    surface = models.CharField(
        max_length=24,
        help_text="home | similar | search | feed (reels, phase 2)",
    )
    item_type = models.CharField(max_length=16)
    date = models.DateField(db_index=True)
    impressions = models.PositiveIntegerField(default=0)
    clicks = models.PositiveIntegerField(default=0)
    bookings = models.PositiveIntegerField(default=0)
    ctr = models.FloatField(default=0.0)
    conversion = models.FloatField(default=0.0, help_text="bookings / impressions, 7-day window.")

    class Meta:
        unique_together = [("date", "surface", "item_type")]
        ordering = ["-date"]

    def __str__(self):
        return f"{self.date} {self.surface} conv={self.conversion:.3f}"
