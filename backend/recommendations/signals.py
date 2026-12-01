"""Invalidate cached rankings whenever a steering override changes."""
from django.db.models.signals import post_delete, post_save
from django.dispatch import receiver

from .models import ItemOverride


@receiver([post_save, post_delete], sender=ItemOverride)
def override_changed(sender, instance, **kwargs):
    from .engines import bump_result_generation

    # Overrides are read from Postgres on every ranking; only the cached result
    # pages need invalidating. A generation bump avoids scanning cache keys.
    bump_result_generation()
