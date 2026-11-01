"""The recommendation worker: drain the event buffer, run the nightly cycle.

Single-threaded on purpose — the Supabase pooler allows 15 database sessions
and the compose stack already runs one ingestion worker. Drains every 30 s;
training (features / co-occurrence / CTR / metrics) runs once per 24 h.
"""
import time
from datetime import timedelta

from django.core.management.base import BaseCommand
from django.utils import timezone

from recommendations import training


class Command(BaseCommand):
    help = "Recommendation worker: drain the event buffer, run nightly training."

    def add_arguments(self, parser):
        parser.add_argument(
            "--once",
            action="store_true",
            help="Run one drain + training cycle and exit (cron and tests).",
        )
        parser.add_argument(
            "--interval",
            type=int,
            default=30,
            help="Seconds between drains (default 30).",
        )

    def handle(self, *args, **options):
        once = options["once"]
        interval = max(5, options["interval"])
        last_training = None

        while True:
            try:
                drained = training.drain_buffer()
                if drained:
                    self.stdout.write(f"drained {drained} events")
                if last_training is None or (
                    timezone.now() - last_training >= timedelta(hours=24)
                ):
                    last_training = timezone.now()
                    self.stdout.write("running training cycle")
                    self.stdout.write(training.run_training(drain=False))
            except KeyboardInterrupt:
                self.stdout.write("stopping reco worker")
                return
            except Exception as exc:  # noqa: BLE001 — worker must outlive bugs
                self.stderr.write(f"reco worker iteration failed: {exc}")

            if once:
                return
            time.sleep(interval)
