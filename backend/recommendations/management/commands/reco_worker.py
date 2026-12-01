"""The recommendation worker: run the nightly ranking rebuild and offline eval.

Single-threaded on purpose — the Supabase pooler allows 15 database sessions
and the compose stack already runs one ingestion worker. Events are persisted
directly by the HTTP intake, so there is no buffer to drain; this process only
rebuilds features / co-occurrence / CTR / metrics once per 24 h.
"""
import time
from datetime import timedelta

from django.core.management import call_command
from django.core.management.base import BaseCommand
from django.utils import timezone

from recommendations import training


class Command(BaseCommand):
    help = "Recommendation worker: nightly rebuild + offline evaluation."

    def add_arguments(self, parser):
        parser.add_argument(
            "--once",
            action="store_true",
            help="Run one training + evaluation cycle and exit (cron and tests).",
        )
        parser.add_argument(
            "--interval",
            type=int,
            default=30,
            help="Seconds between checks (default 30).",
        )
        parser.add_argument(
            "--no-eval",
            action="store_true",
            help="Skip the offline precision/recall/NDCG evaluation.",
        )

    def handle(self, *args, **options):
        once = options["once"]
        interval = max(5, options["interval"])
        last_training = None

        while True:
            try:
                if last_training is None or (
                    timezone.now() - last_training >= timedelta(hours=24)
                ):
                    last_training = timezone.now()
                    self.stdout.write("running training cycle")
                    self.stdout.write(training.run_training())
                    if not options["no_eval"]:
                        for command in ("reco_eval_hotels", "reco_eval"):
                            try:
                                call_command(command, stdout=self.stdout)
                            except Exception as exc:  # noqa: BLE001
                                self.stderr.write(f"{command} failed: {exc}")
            except KeyboardInterrupt:
                self.stdout.write("stopping reco worker")
                return
            except Exception as exc:  # noqa: BLE001 — worker must outlive bugs
                self.stderr.write(f"reco worker iteration failed: {exc}")

            if once:
                return
            time.sleep(interval)
