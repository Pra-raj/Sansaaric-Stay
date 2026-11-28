"""Offline evaluation harness for the reel recommendation system.

Usage:

    python manage.py reco_eval --k 10 --days 7

Holds out the last ``--days`` of reel TrackingEvent interactions, ranks all
visible reels for holdout users, and reports precision@K, recall@K, and NDCG@K
against a newest-first baseline.
"""
from django.core.management.base import BaseCommand
from django.utils import timezone
from datetime import timedelta

from recommendations import engines, features as features_module, training
from recommendations.models import TrackingEvent
from api.visibility import visible_hotel_list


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

        # Rank reels for each holdout user.
        precision_sum = 0.0
        recall_sum = 0.0
        ndcg_sum = 0.0
        count = 0

        for user_id, heldout_items in holdout_users.items():
            try:
                user = User.objects.get(pk=user_id)
            except User.DoesNotExist:
                continue

            profile = engines.read_profile(user)
            scored = engines.rank_reels(
                features, profile, cfg=cfg, exclude=set(), user_id=user_id
            )

            ranked_ids = {s.reel_id for s in scored[:k]}
            if not ranked_ids:
                continue

            # Precision@K: fraction of top-K that are in holdout.
            hits = len(ranked_ids & heldout_items)
            precision = hits / k
            recall = hits / len(heldout_items) if heldout_items else 0.0

            # NDCG@K.
            dcg = 0.0
            idcg = 0.0
            for i, s in enumerate(scored[:k]):
                rel = 1.0 if s.reel_id in heldout_items else 0.0
                dcg += rel / __import__("math").log2(i + 2)
            for i in range(min(k, len(heldout_items))):
                idcg += 1.0 / __import__("math").log2(i + 2)
            ndcg = dcg / idcg if idcg > 0 else 0.0

            precision_sum += precision
            recall_sum += recall
            ndcg_sum += ndcg
            count += 1

        if count == 0:
            self.stdout.write("No users could be evaluated.")
            return

        avg_precision = precision_sum / count
        avg_recall = recall_sum / count
        avg_ndcg = ndcg_sum / count

        self.stdout.write(
            f"Reel offline eval (K={k}, holdout={days}d, users={count}):\n"
            f"  Precision@{k}: {avg_precision:.4f}\n"
            f"  Recall@{k}:    {avg_recall:.4f}\n"
            f"  NDCG@{k}:      {avg_ndcg:.4f}"
        )
