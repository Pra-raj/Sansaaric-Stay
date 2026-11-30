"""Offline evaluation harness for the reel recommendation system.

Usage:

    python manage.py reco_eval --k 10 --days 7

Holds out the last ``--days`` of reel TrackingEvent interactions, ranks all
visible reels for holdout users, and reports precision@K, recall@K, and NDCG@K
against a newest-first baseline.
"""
import math
from datetime import timedelta

from django.core.management.base import BaseCommand
from django.utils import timezone

from recommendations import engines, features as features_module, training
from recommendations.models import TrackingEvent
from api.visibility import visible_hotel_list


def _metrics(ranked_ids, heldout, k):
    """Precision@K, recall@K and NDCG@K for one ranked list."""
    ranked_ids = list(ranked_ids)[:k]
    hits = len(set(ranked_ids) & heldout)
    precision = hits / k
    recall = hits / len(heldout) if heldout else 0.0
    dcg = sum(
        (1.0 if reel_id in heldout else 0.0) / math.log2(i + 2)
        for i, reel_id in enumerate(ranked_ids)
    )
    idcg = sum(1.0 / math.log2(i + 2) for i in range(min(k, len(heldout))))
    return precision, recall, (dcg / idcg if idcg else 0.0)


class Command(BaseCommand):
    help = "Offline evaluation of the reel recommendation engine."

    def add_arguments(self, parser):
        parser.add_argument(
            "--k", type=int, default=10, help="Cutoff for precision/recall/NDCG."
        )
        parser.add_argument(
            "--days", type=int, default=7, help="Holdout window in days."
        )
        parser.add_argument(
            "--min-interactions",
            type=int,
            default=3,
            help="Min interactions for a user to be in the holdout set.",
        )

    def handle(self, *args, **options):
        k = options["k"]
        days = options["days"]
        min_interactions = options["min_interactions"]

        # Build reel features from the published catalog.
        cfg = engines.config()
        from django.contrib.auth import get_user_model

        User = get_user_model()

        # Holdout: interactions in the last ``days`` days.
        since = timezone.now() - timedelta(days=days)
        holdout_events = (
            TrackingEvent.objects.filter(
                item_type="reel",
                action__in=("view", "like", "save", "click_hotel"),
                created_at__gte=since,
            )
            .values_list("user_id", "item_id", "action")
        )

        # Group by user.
        user_items: dict[int, set[str]] = {}
        for user_id, item_id, action in holdout_events:
            if user_id is None:
                continue
            user_items.setdefault(user_id, set()).add(str(item_id))

        # Filter to users with enough interactions.
        holdout_users = {
            u: items for u, items in user_items.items() if len(items) >= min_interactions
        }

        if not holdout_users:
            self.stdout.write("No holdout users found — nothing to evaluate.")
            return

        # Build features for all visible reels.
        queryset = visible_hotel_list(None)
        engagement = training.build_reel_engagement_map("reel", days)
        features = features_module.reel_features(
            queryset, engagement,
            cfg["RATING_PRIOR"], cfg["RATING_PRIOR_WEIGHT"],
        )

        if not features:
            self.stdout.write("No reel features found — nothing to evaluate.")
            return

        # Newest-first baseline, matching the feed this endpoint replaced.
        baseline_ids = [
            reel_id
            for reel_id, _ in sorted(
                features.items(),
                key=lambda item: item[1].created_at or "",
                reverse=True,
            )
        ]

        totals = [0.0, 0.0, 0.0]
        baseline_totals = [0.0, 0.0, 0.0]
        count = 0

        for user_id, heldout_items in holdout_users.items():
            try:
                user = User.objects.get(pk=user_id)
            except User.DoesNotExist:
                continue

            # Use the same reel profile the live feed uses.
            profile = engines.read_profile(user, item_type="reel")
            scored = engines.rank_reels(
                features, profile, cfg=cfg, exclude=set(), user_id=user_id
            )
            ranked_ids = [item.reel_id for item in scored[:k]]
            if not ranked_ids:
                continue

            ranked_metrics = _metrics(ranked_ids, heldout_items, k)
            base_metrics = _metrics(baseline_ids, heldout_items, k)
            totals = [a + b for a, b in zip(totals, ranked_metrics)]
            baseline_totals = [a + b for a, b in zip(baseline_totals, base_metrics)]
            count += 1

        if count == 0:
            self.stdout.write("No users could be evaluated.")
            return

        avg = [value / count for value in totals]
        base_avg = [value / count for value in baseline_totals]

        def lift(value, baseline):
            return "n/a" if baseline == 0 else f"{(value / baseline - 1) * 100:+.1f}%"

        self.stdout.write(
            f"Reel offline eval (K={k}, holdout={days}d, users={count}):\n"
            f"  Precision@{k}: {avg[0]:.4f} (newest-first {base_avg[0]:.4f}, lift {lift(avg[0], base_avg[0])})\n"
            f"  Recall@{k}:    {avg[1]:.4f} (newest-first {base_avg[1]:.4f}, lift {lift(avg[1], base_avg[1])})\n"
            f"  NDCG@{k}:      {avg[2]:.4f} (newest-first {base_avg[2]:.4f}, lift {lift(avg[2], base_avg[2])})"
        )
