from django.apps import AppConfig


class HotelsConfig(AppConfig):
    name = "hotels"
    label = "hotels"
    verbose_name = "Hotel listings"

    def ready(self):
        from . import signals  # noqa: F401
