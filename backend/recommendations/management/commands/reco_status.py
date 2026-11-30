"""Quick health report for the recommendation system.

    python manage.py reco_status

Shows when the nightly build last ran and which shared-cache aggregates are
populated, so a stalled worker is visible without digging into logs.
"""
from django.core.cache import cache
from django.core.management.base import BaseCommand
from django.utils import timezone

from recommendations import engines, training
from recommendations.models import MetricSnapshot

KEYS = (
    "reco:feat:hotel",
    "reco:feat:reel",
    f"{engines.COOC_KEY_PREFIX}:hotel",
    f"{engines.COOC_KEY_PREFIX}:reel",
    f"{engines.CTR_KEY_PREFIX}:hotel",
    f"{engines.CTR_KEY_PREFIX}:reel",
)


class Command(BaseCommand):
    help = "Report recommendation cache freshness and aggregate sizes."

    def handle(self, *args, **options):
        last = cache.get("reco:last_build") or {}
        if last.get("at"):
            built_at = timezone.datetime.fromisoformat(last["at"])
            age = timezone.now() - built_at
            self.stdout.write(f"last build: {last['at']} ({age.total_seconds()/3600:.1f}h ago)")
            self.stdout.write(f"report:     {last.get('report', '')}")
        else:
            self.stdout.write("last build: never")

        for key in KEYS:
            value = cache.get(key)
            size = len(value) if isinstance(value, (dict, list)) else 0
            self.stdout.write(f"{key}: {size} entries")

        latest = MetricSnapshot.objects.order_by("-date").values_list("date", flat=True).first()
        self.stdout.write(f"latest conversion snapshot: {latest or 'none'}")

        for item_type in ("hotel", "reel"):
            ok, report = training.training_gate(item_type)
            self.stdout.write(f"{item_type} ALS gate: {'PASS' if ok else 'pending'} ({report})")
