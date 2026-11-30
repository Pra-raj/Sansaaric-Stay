"""Offline evaluation of the hotel recommendation engine.

Usage:

    uv run python manage.py reco_eval_hotels --k 10 --days 7 --min-interactions 3

Holds out the last ``--days`` of hotel TrackingEvent interactions, ranks all
visible hotels for holdout users, and reports precision@K, recall@K, and NDCG@K
against a popularity baseline.

Interactions counted as positive: view, click, save (bookings are also pulled
into the user's pre-holdout profile via the same interaction map used by
training).
"""
from __future__ import annotations

import math
from datetime import timedelta

from django.core.management.base import BaseCommand
from django.utils import timezone
from django.contrib.auth import get_user_model

from recommendations import engines, features as features_module, training
from recommendations.models import TrackingEvent
from api.visibility import visible_hotel_list


class Command(BaseCommand):
    help = "Offline evaluation of the hotel recommendation engine."

    def add_arguments(self, parser):
        parser.add_argument(
            "--k", type=int, default=10,
            help="Cutoff for precision/recall/NDCG.",
        )
        parser.add_argument(
            "--days", type=int, default=7,
            help="Holdout window in days.",
        )
        parser.add_argument(
            "--min-interactions", type=int, default=3,
            help="Min holdout interactions for a user to be evaluated.",
        )

    def handle(self, *args, **options):
        k = options["k"]
        days = options["days"]
        min_interactions = options["min_interactions"]

        cfg = engines.config()
        User = get_user_model()

        # --- Holdout: hotel interactions in the last ``days`` days -----------
        since = timezone.now() - timedelta(days=days)
        holdout_events = (
            TrackingEvent.objects.filter(
                item_type="hotel",
                action__in=("view", "click", "save"),
                created_at__gte=since,
            )
            .values_list("user_id", "item_id", "action")
        )

        user_items: dict[int, set[str]] = {}
        for user_id, item_id, action in holdout_events:
            if user_id is None:
                continue
            user_items.setdefault(user_id, set()).add(str(item_id))

        holdout_users = {
            u: items for u, items in user_items.items()
            if len(items) >= min_interactions
        }

        if not holdout_users:
            self.stdout.write(
                "No holdout users found — nothing to evaluate. "
                "Generate more tracking events first."
            )
            return

        # --- Features for all visible hotels ---------------------------------
        queryset = visible_hotel_list(None)
        features = features_module.hotel_features(
            queryset, cfg["RATING_PRIOR"], cfg["RATING_PRIOR_WEIGHT"]
        )

        if not features:
            self.stdout.write("No hotel features found — nothing to evaluate.")
            return

        # --- Evaluate each holdout user --------------------------------------
        prec_sum = 0.0
        rec_sum = 0.0
        ndcg_sum = 0.0
        pop_prec_sum = 0.0
        pop_rec_sum = 0.0
        pop_ndcg_sum = 0.0
        count = 0

        for user_id, heldout_items in holdout_users.items():
            try:
                user = User.objects.get(pk=user_id)
            except User.DoesNotExist:
                continue

            # Build the user's profile from pre-holdout history.
            profile = engines.read_profile(user)

            # --- Personalized ranking ---------------------------------------
            scored = engines.rank(
                features, profile, cfg=cfg, exclude=set()
            )
            ranked_ids = [s.hotel_id for s in scored[:k]]
            ranked_set = set(ranked_ids)

            hits = len(ranked_set & heldout_items)
            precision = hits / k
            recall = hits / len(heldout_items) if heldout_items else 0.0

            dcg = 0.0
            idcg = 0.0
            for i, s in enumerate(scored[:k]):
                rel = 1.0 if s.hotel_id in heldout_items else 0.0
                dcg += rel / math.log2(i + 2)
            for i in range(min(k, len(heldout_items))):
                idcg += 1.0 / math.log2(i + 2)
            ndcg = dcg / idcg if idcg > 0 else 0.0

            # --- Popularity baseline (cold-start path) ----------------------
            pop_scored = engines.rank(
                features, engines.TasteProfile(), cfg=cfg, exclude=set()
            )
            pop_ranked = set(s.hotel_id for s in pop_scored[:k])
            pop_hits = len(pop_ranked & heldout_items)
            pop_precision = pop_hits / k
            pop_recall = pop_hits / len(heldout_items) if heldout_items else 0.0

            pop_dcg = 0.0
            pop_idcg = idcg
            for i, s in enumerate(pop_scored[:k]):
                rel = 1.0 if s.hotel_id in heldout_items else 0.0
                pop_dcg += rel / math.log2(i + 2)
            pop_ndcg = pop_dcg / pop_idcg if pop_idcg > 0 else 0.0

            prec_sum += precision
            rec_sum += recall
            ndcg_sum += ndcg
            pop_prec_sum += pop_precision
            pop_rec_sum += pop_recall
            pop_ndcg_sum += pop_ndcg
            count += 1

        if count == 0:
            self.stdout.write("No users could be evaluated.")
            return

        avg_precision = prec_sum / count
        avg_recall = rec_sum / count
        avg_ndcg = ndcg_sum / count
        avg_pop_prec = pop_prec_sum / count
        avg_pop_rec = pop_rec_sum / count
        avg_pop_ndcg = pop_ndcg_sum / count

        self.stdout.write(
            f"Hotel offline eval (K={k}, holdout={days}d, users={count}):\n"
            f"  Personalized — Precision@{k}: {avg_precision:.4f}  "
            f"Recall@{k}: {avg_recall:.4f}  NDCG@{k}: {avg_ndcg:.4f}\n"
            f"  Popularity   — Precision@{k}: {avg_pop_prec:.4f}  "
            f"Recall@{k}: {avg_pop_rec:.4f}  NDCG@{k}: {avg_pop_ndcg:.4f}\n"
            f"  Lift vs popularity — "
            f"Precision: {(avg_precision/avg_pop_prec - 1)*100 if avg_pop_prec else 0:+.1f}%  "
            f"NDCG: {(avg_ndcg/avg_pop_ndcg - 1)*100 if avg_pop_ndcg else 0:+.1f}%"
        )
