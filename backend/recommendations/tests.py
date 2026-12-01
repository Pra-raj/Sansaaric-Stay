"""Tests for the recommendation engine and event intake.

Style follows ``reviews/tests.py`` — ``django.test.TestCase`` plus
``rest_framework.test.APIClient``; scoring maths is tested directly against
:class:`HotelFeatures` records so ranking assertions do not depend on DB shape.

The production cache is Django's DatabaseCache; tests swap in LocMemCache so
they stay isolated and need no cache table.
"""
import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.management import call_command
from django.test import TestCase, override_settings
from django.utils import timezone
from io import StringIO
from rest_framework.exceptions import ValidationError as DRFValidationError
from rest_framework.test import APIClient, APIRequestFactory

from bookings.models import Booking
from hotels.models import Hotel, HotelVideo, Location
from recommendations import engines, events as events_module, features as features_module, registry, training
from recommendations.models import ItemOverride, MetricSnapshot, TrackingEvent
from reviews.models import Review
from rooms.models import Room

User = get_user_model()

TEST_CACHE = {
    "default": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "LOCATION": "reco-tests",
    }
}


@override_settings(CACHES=TEST_CACHE)
class RecoTestCase(TestCase):
    def setUp(self):
        cache.clear()
        super().setUp()


class ScoringTests(RecoTestCase):
    """The maths in engines: context blend, cold start, ramp, labels."""

    def make_feature(self, **overrides):
        defaults = {
            "hotel_id": 1,
            "property_type": "homestay",
            "region": "Gandaki",
            "location_name": "Pokhara",
            "latitude": 28.2096,
            "longitude": 83.9856,
            "price": 3000.0,
            "max_guests": 4,
            "room_count": 3,
            "review_count": 25,
            "bayesian_rating": 4.2,
            "created_at": None,
        }
        defaults.update(overrides)
        return features_module.HotelFeatures(**defaults)

    def test_context_score_drops_missing_components(self):
        cfg = engines.config()
        profile = engines.TasteProfile(
            property_types={"homestay": 1.0},
            regions={"Gandaki": 1.0},
            latitude=None,
            longitude=None,
        )
        # No geo/price/guest inputs in either side — only type+region+quality remain.
        feature = self.make_feature(latitude=None, longitude=None, price=None)
        score = engines.context_score(feature, profile, cfg)
        self.assertGreater(score, 0.0)
        self.assertLessEqual(score, 1.0)

    def test_context_score_rewards_matching_region(self):
        cfg = engines.config()
        matched = engines.TasteProfile(regions={"Gandaki": 5.0})
        other = engines.TasteProfile(regions={"Bagmati": 5.0})
        feature = self.make_feature()
        matched_score = engines.context_score(feature, matched, cfg)
        other_score = engines.context_score(feature, other, cfg)
        self.assertGreater(matched_score, other_score)

    def test_affinity_weight_ramp(self):
        cfg = engines.config()
        cold = engines.TasteProfile(interactions={"1": 1.0}, interaction_count=1)
        ramping = engines.TasteProfile(
            interactions={str(i): 0.5 for i in range(15)}, interaction_count=15
        )
        saturated = engines.TasteProfile(
            interactions={str(i): 0.5 for i in range(40)}, interaction_count=40
        )
        self.assertEqual(engines._affinity_weight(cold, cfg), 0.0)
        mid = engines._affinity_weight(ramping, cfg)
        self.assertGreater(mid, 0.0)
        self.assertLess(mid, cfg["AFFINITY_MAX_WEIGHT"])
        self.assertEqual(
            engines._affinity_weight(saturated, cfg), cfg["AFFINITY_MAX_WEIGHT"]
        )

    def test_reel_profile_uses_reel_events(self):
        user = User.objects.create_user(username="reel-user", password="pw")
        for item_id, action in ((1, "like"), (2, "view"), (3, "click_hotel")):
            TrackingEvent.objects.create(
                id=uuid.uuid4(),
                user=user,
                item_type="reel",
                item_id=str(item_id),
                action=action,
            )

        profile = engines.build_profile(user, item_type="reel")
        self.assertEqual(profile.interactions["1"], 0.5)
        self.assertFalse(engines.is_cold_start(profile))
        # Hotel ranking must not inherit reel activity.
        self.assertFalse(engines.build_profile(user).interactions)

    def test_rank_orders_by_popularity_when_cold_and_excludes(self):
        cfg = engines.config()
        strong = self.make_feature(hotel_id=1, bayesian_rating=4.7, review_count=300)
        weak = self.make_feature(hotel_id=2, bayesian_rating=3.6, review_count=2)
        scored = engines.rank(
            {1: strong, 2: weak}, engines.TasteProfile(), cfg, exclude=set()
        )
        self.assertEqual([item.hotel_id for item in scored][0], 1)

        excluded = engines.rank(
            {1: strong, 2: weak}, engines.TasteProfile(), cfg, exclude={1}
        )
        self.assertEqual([item.hotel_id for item in excluded], [2])

        no_rooms = self.make_feature(hotel_id=3, room_count=0)
        scored = engines.rank({1: strong, 3: no_rooms}, engines.TasteProfile(), cfg)
        self.assertEqual([item.hotel_id for item in scored], [1])

    def test_rank_applies_override_additively(self):
        cfg = engines.config()
        ItemOverride.objects.create(
            item_type="hotel", item_id="2", modifier=1.0, reason="max boost"
        )
        a = self.make_feature(hotel_id=1, bayesian_rating=4.2)
        b = self.make_feature(hotel_id=2, bayesian_rating=3.4)
        scored = engines.rank({1: a, 2: b}, engines.TasteProfile(), cfg)
        self.assertEqual([item.hotel_id for item in scored], [2, 1])

    def test_override_change_invalidates_result_cache(self):
        key = engines.results_cache_key(None, 8, set(), None, None, None)
        cache.set(key, {"stale": True}, 300)

        override = ItemOverride.objects.create(
            item_type="hotel", item_id="7", modifier=0.5, reason="test boost"
        )
        self.assertNotEqual(
            key, engines.results_cache_key(None, 8, set(), None, None, None)
        )
        self.assertEqual(engines.load_overrides("hotel"), {7: 0.5})

        override.active = False
        override.save()
        self.assertEqual(engines.load_overrides("hotel"), {})


    def test_strategy_labels_stay_honest(self):
        cold = engines.TasteProfile(interactions={"1": 1.0}, interaction_count=1)
        warm = engines.TasteProfile(
            interactions={str(i): 0.5 for i in range(10)}, interaction_count=10
        )
        self.assertEqual(engines.strategy_for(cold), "popular")
        self.assertTrue(engines.is_cold_start(cold))
        self.assertEqual(engines.strategy_for(warm), "personalized")
        self.assertFalse(engines.is_cold_start(warm))

    def test_similar_excludes_seed_and_uses_content_fit(self):
        cfg = engines.config()
        seed = self.make_feature(hotel_id=7, property_type="villa", region="Bagmati")
        near = self.make_feature(hotel_id=8, property_type="villa", region="Bagmati")
        far = self.make_feature(hotel_id=9, property_type="hostel", region="Gandaki")  # noqa: F841
        features = {7: seed, 8: near, 9: far}
        scored = engines.similar(features, 7, cfg, user_id=None)
        self.assertEqual([item.hotel_id for item in scored][0], 8)
        self.assertNotIn(7, [item.hotel_id for item in scored])

    def test_affinity_scores_minmax_and_negative_collapse(self):
        cooc_key = f"{engines.COOC_KEY_PREFIX}:hotel"
        cache.set(
            cooc_key,
            {"11": {"21": 1.0, "22": 0.5}, "12": {"23": 1.0}},
            None,
        )
        # One liked source endorses 21 (strong) and 22 (weak); a disliked
        # source endorses 23. Signed votes then net {21: 1.0, 22: 0.5,
        # 23: -1.0}, min-maxed onto 0..1 across the requested pool.
        profile = engines.TasteProfile(
            interactions={"11": 1.0, "12": -1.0}, interaction_count=10
        )
        scores = engines.affinity_scores(profile, {21, 22, 23})
        self.assertGreater(scores[21], scores[22])
        self.assertEqual(scores[21], 1.0)
        self.assertLess(scores[23], scores[22])

        # History made of only disliked hotels: best vote <= 0 → no map.
        negative = engines.TasteProfile(
            interactions={"12": -2.0}, interaction_count=10
        )
        self.assertEqual(engines.affinity_scores(negative, {23}), {})


class RegistryTests(RecoTestCase):
    def test_accepts_registered_pairs(self):
        registry.validate("hotel", "42", "click")
        registry.validate("reel", "reel-1", "click_hotel")

    def test_unknown_item_type(self):
        with self.assertRaises(DRFValidationError) as ctx:
            registry.validate("podcast", "42", "click")
        self.assertIn("item_type", ctx.exception.detail)

    def test_unknown_action_for_type(self):
        with self.assertRaises(DRFValidationError):
            registry.validate("hotel", "42", "click_hotel")

    def test_item_id_bounds(self):
        with self.assertRaises(DRFValidationError):
            registry.validate("hotel", "x" * 65, "click")


@override_settings(CACHES=TEST_CACHE)
class EventsEndpointTests(RecoTestCase):
    """POST /api/events — validation, throttle shape, fallback durability."""

    def post_events(self, payload, anon=True):
        client = APIClient()
        headers = {"HTTP_X_ANON_KEY": "device-1"} if anon else {}
        return client.post("/api/events", payload, format="json", **headers)

    def event(self, **overrides):
        base = {
            "id": str(uuid.uuid4()),
            "item_type": "hotel",
            "item_id": "1",
            "action": "click",
            "context": {"source_surface": "home", "query": "Pokhara " * 40},
        }
        base.update(overrides)
        return base

    @override_settings(RECOMMENDATIONS={"THROTTLE_ANON_PER_MIN": 2, "MAX_BATCH": 50})
    def test_anonymous_throttle_ignores_forwarded_for(self):
        factory = APIRequestFactory()

        def request_from(xff):
            req = factory.post("/api/events", {}, HTTP_X_FORWARDED_FOR=xff)
            req.META["REMOTE_ADDR"] = "10.0.0.1"
            return req

        # All three requests share one IP bucket despite different XFF values.
        self.assertTrue(events_module.throttle_allow(request_from("1.1.1.1")))
        self.assertTrue(events_module.throttle_allow(request_from("2.2.2.2")))
        self.assertFalse(events_module.throttle_allow(request_from("3.3.3.3")))

    def test_posts_anonymous_batch_to_postgres(self):
        response = self.post_events({"events": [self.event(), self.event()]})
        self.assertEqual(response.status_code, 204)
        self.assertEqual(TrackingEvent.objects.count(), 2)
        event = TrackingEvent.objects.first()
        # The search text is truncated at the registry boundary (privacy).
        self.assertLessEqual(len(event.context["query"]), registry.MAX_CONTEXT_SEARCH_TEXT)

    def test_context_is_whitelisted_and_timestamp_bounded(self):
        stale = (timezone.now() - timedelta(days=400)).isoformat()
        response = self.post_events({
            "events": [self.event(
                context={"source_surface": "home", "email": "guest@example.com"},
                ts=stale,
            )]
        })
        self.assertEqual(response.status_code, 204)
        event = TrackingEvent.objects.get()
        self.assertEqual(event.context, {"source_surface": "home"})
        # An out-of-range client ts falls back to server time.
        self.assertGreater(event.created_at, timezone.now() - timedelta(minutes=5))

    def test_replayed_id_is_idempotent(self):
        same = self.event()
        self.post_events({"events": [same]})
        self.post_events({"events": [same]})
        self.assertEqual(TrackingEvent.objects.count(), 1)

    def test_requires_anon_key_for_anonymous_callers(self):
        response = self.post_events({"events": [self.event()]}, anon=False)
        self.assertEqual(response.status_code, 400)
        self.assertIn("anon_key", response.json())

    def test_rejects_unknown_action(self):
        response = self.post_events({"events": [self.event(action="teleport")]})
        self.assertEqual(response.status_code, 400)
        self.assertIn("action", response.json())

    def test_rejects_oversized_batch(self):
        big = [self.event() for _ in range(51)]
        response = self.post_events({"events": big})
        self.assertEqual(response.status_code, 400)

    def test_rejects_malformed_entries(self):
        response = self.post_events({"events": [{"id": "not-a-uuid"}]})
        self.assertEqual(response.status_code, 400)


@override_settings(CACHES=TEST_CACHE)
class ContractTests(RecoTestCase):
    """The preserved envelope (R3): same shapes, same order semantics."""

    def setUp(self):
        super().setUp()
        self.user = User.objects.create_user(username="owner-1", password="pw")
        self.location = Location.objects.create(
            name="Pokhara", region="Gandaki", latitude=Decimal("28.2096"),
            longitude=Decimal("83.9856"),
        )
        self.hotel = Hotel.objects.create(
            name="Lakeview Homestay",
            property_type="homestay",
            location=self.location,
            owner=self.user,
            status=Hotel.STATUS_PUBLISHED,
        )
        self.room = Room.objects.create(
            hotel=self.hotel,
            name="Standard Room",
            base_price=Decimal("3000"),
            max_guests=4,
            total_units=2,
        )

    def test_recommendations_envelope(self):
        client = APIClient()
        response = client.get("/api/recommendations?limit=5")
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["strategy"], "popular")
        self.assertTrue(body["cold_start"])
        self.assertEqual(len(body["results"]), 1)
        self.assertEqual(body["results"][0]["id"], self.hotel.id)

        # The result cache must serve the same envelope on a second call.
        again = client.get("/api/recommendations?limit=5")
        self.assertEqual(again.json(), body)

    def test_reels_feature_cache_carries_engagement(self):
        HotelVideo.objects.create(hotel=self.hotel, file="videos/promo.mp4")
        for _ in range(3):
            TrackingEvent.objects.create(
                id=uuid.uuid4(),
                item_type="reel",
                item_id=str(self.hotel.id),
                action="like",
            )

        response = APIClient().get("/api/reels?limit=5")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.json()["results"]), 1)

        cached = cache.get(features_module.REEL_FEATURE_KEY) or {}
        self.assertIn(self.hotel.id, cached)
        payload = cached[self.hotel.id]
        self.assertEqual(payload["like_count"], 3)
        self.assertGreater(payload["engagement_level"], 0.0)

    @override_settings(RECOMMENDATIONS={"REEL_AB_SPLIT": 0.0, "MAX_BATCH": 50})
    def test_reels_ab_rollback_uses_newest_first(self):
        old_video = HotelVideo.objects.create(hotel=self.hotel, file="videos/old.mp4")
        other = Hotel.objects.create(
            name="Newer Stay",
            property_type="villa",
            location=self.location,
            owner=self.user,
            status=Hotel.STATUS_PUBLISHED,
        )
        new_video = HotelVideo.objects.create(hotel=other, file="videos/new.mp4")
        HotelVideo.objects.filter(pk=old_video.pk).update(
            created_at=timezone.now() - timedelta(days=5)
        )

        response = APIClient().get("/api/reels?limit=5")
        self.assertEqual(response.status_code, 200)
        hotel_ids = [item["hotel_id"] for item in response.json()["results"]]
        self.assertEqual(hotel_ids, [new_video.hotel_id, old_video.hotel_id])

    def test_cold_start_injection_respects_exclude(self):
        HotelVideo.objects.create(hotel=self.hotel, file="videos/old.mp4")
        newest = Hotel.objects.create(
            name="Newest Stay",
            property_type="villa",
            location=self.location,
            owner=self.user,
            status=Hotel.STATUS_PUBLISHED,
        )
        HotelVideo.objects.create(hotel=newest, file="videos/new.mp4")
        HotelVideo.objects.filter(hotel=newest).update(
            created_at=timezone.now() + timedelta(days=1)
        )

        response = APIClient().get(f"/api/reels?limit=3&exclude={newest.id}")
        self.assertEqual(response.status_code, 200)
        ids = [row["hotel_id"] for row in response.json()["results"]]
        self.assertNotIn(newest.id, ids)
        self.assertIn(self.hotel.id, ids)

    def test_similar_excludes_seed(self):
        other = Hotel.objects.create(
            name="Hillside Villa",
            property_type="villa",
            location=self.location,
            owner=self.user,
            status=Hotel.STATUS_PUBLISHED,
        )
        Room.objects.create(
            hotel=other,
            name="Villa Suite",
            base_price=Decimal("5000"),
            max_guests=6,
            total_units=1,
        )

        client = APIClient()
        response = client.get(f"/api/recommendations/similar/{self.hotel.id}")
        self.assertEqual(response.status_code, 200)
        ids = [row["id"] for row in response.json()["results"]]
        self.assertNotIn(self.hotel.id, ids)
        self.assertIn(other.id, ids)

    def test_hotel_sort_recommended_and_bad_context(self):
        client = APIClient()
        ok = client.get("/api/hotels?sort=recommended")
        self.assertEqual(ok.status_code, 200)

        context_ok = client.get(
            "/api/hotels?sort=recommended&check_in=2026-11-10&check_out=2026-11-12&guests=2"
        )
        self.assertEqual(context_ok.status_code, 200)

        bad = client.get("/api/hotels?sort=recommended&check_in=2026-11-12&check_out=2026-11-10")
        self.assertEqual(bad.status_code, 400)


@override_settings(CACHES=TEST_CACHE)
class ReelEngagementTests(RecoTestCase):
    """Like/comment endpoints and the counts exposed on the reel feed."""

    def setUp(self):
        super().setUp()
        self.user = User.objects.create_user(
            username="guest-1", password="pw", email="guest@example.com"
        )
        self.staff = User.objects.create_user(
            username="staff-1", password="pw", is_staff=True
        )
        self.location = Location.objects.create(name="Pokhara", region="Gandaki")
        self.hotel = Hotel.objects.create(
            name="Lakeview",
            property_type="homestay",
            location=self.location,
            owner=self.user,
            status=Hotel.STATUS_PUBLISHED,
        )
        HotelVideo.objects.create(hotel=self.hotel, file="videos/promo.mp4")
        self.client = APIClient()

    def test_like_toggle_updates_feed_counts(self):
        self.client.force_authenticate(self.user)
        response = self.client.post(f"/api/reels/{self.hotel.id}/like")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["likes"], 1)

        feed = self.client.get("/api/reels?limit=5")
        row = feed.json()["results"][0]
        self.assertEqual(row["likes_count"], 1)
        self.assertTrue(row["liked_by_me"])

        response = self.client.delete(f"/api/reels/{self.hotel.id}/like")
        self.assertEqual(response.json()["likes"], 0)
        self.assertFalse(self.client.get("/api/reels?limit=5").json()["results"][0]["liked_by_me"])

    def test_comments_crud_and_staff_view(self):
        self.client.force_authenticate(self.user)
        created = self.client.post(
            f"/api/reels/{self.hotel.id}/comments",
            {"text": "Great stay"},
            format="json",
        )
        self.assertEqual(created.status_code, 201)
        comment_id = created.json()["id"]

        listing = self.client.get(
            f"/api/reels/{self.hotel.id}/comments?page=1&page_size=20"
        )
        self.assertEqual(listing.json()["count"], 1)
        self.assertNotIn("author_email", listing.json()["results"][0])

        staff_client = APIClient()
        staff_client.force_authenticate(self.staff)
        admin_list = staff_client.get(f"/api/admin/reels/{self.hotel.id}/comments")
        self.assertEqual(
            admin_list.json()["results"][0]["author_email"], "guest@example.com"
        )

        self.assertEqual(
            self.client.delete(
                f"/api/reels/{self.hotel.id}/comments/{comment_id}"
            ).status_code,
            204,
        )
        self.assertEqual(
            staff_client.delete(
                f"/api/admin/reels/{self.hotel.id}/comments/{comment_id}"
            ).status_code,
            404,
        )

    def test_comment_payload_marks_own_comments(self):
        self.client.force_authenticate(self.user)
        created = self.client.post(
            f"/api/reels/{self.hotel.id}/comments", {"text": "Mine"}, format="json"
        )
        self.assertEqual(created.status_code, 201)
        path = f"/api/reels/{self.hotel.id}/comments"
        self.assertTrue(self.client.get(path).json()["results"][0]["is_own"])
        self.assertFalse(APIClient().get(path).json()["results"][0]["is_own"])

    def test_anonymous_cannot_like_or_comment(self):
        anon = APIClient()
        self.assertNotIn(
            anon.post(f"/api/reels/{self.hotel.id}/like").status_code, (200, 201)
        )
        self.assertNotIn(
            anon.post(
                f"/api/reels/{self.hotel.id}/comments", {"text": "Hi"}, format="json"
            ).status_code,
            (200, 201),
        )


class TrainingTests(RecoTestCase):
    """Weights, the nightly builds, and the conversion snapshot."""

    def setUp(self):
        super().setUp()
        self.user = User.objects.create_user(username="guest-1", password="pw")
        self.location = Location.objects.create(
            name="Pokhara",
            region="Gandaki",
            latitude=Decimal("28.2096"),
            longitude=Decimal("83.9856"),
        )
        self.hotel_a = Hotel.objects.create(
            name="Homestay A",
            property_type="homestay",
            location=self.location,
            owner=self.user,
            status=Hotel.STATUS_PUBLISHED,
        )
        self.hotel_b = Hotel.objects.create(
            name="Homestay B",
            property_type="homestay",
            location=self.location,
            owner=self.user,
            status=Hotel.STATUS_PUBLISHED,
        )
        self.room_a = Room.objects.create(
            hotel=self.hotel_a,
            name="Standard Room",
            base_price=Decimal("3000"),
            max_guests=4,
            total_units=2,
        )
        self.room_b = Room.objects.create(
            hotel=self.hotel_b,
            name="Deluxe Room",
            base_price=Decimal("3500"),
            max_guests=4,
            total_units=2,
        )

    def make_booking(self, user, room, status=Booking.STATUS_COMPLETED):
        return Booking.objects.create(
            user=user,
            room=room,
            check_in=date(2026, 10, 1),
            check_out=date(2026, 10, 4),
            guests=2,
            status=status,
        )

    def test_interactions_map_blends_every_source(self):
        self.make_booking(self.user, self.room_a)
        # Reviews hang off a booking; a cancelled stay keeps the 2-star review
        # net-negative once the booking's small positive weight is added.
        stay = self.make_booking(self.user, self.room_b, status=Booking.STATUS_CANCELLED)
        Review.objects.create(
            hotel=self.hotel_b, user=self.user, booking=stay, rating=2, comment="rude"
        )
        TrackingEvent.objects.create(
            id=uuid.uuid4(),
            user=self.user,
            item_type="hotel",
            item_id=str(self.hotel_a.id),
            action="save",
        )
        interactions = training.interactions_map("hotel")
        mine = interactions[f"u:{self.user.id}"]
        self.assertGreater(mine[str(self.hotel_a.id)], 0.6)  # booking 1.0 + save 0.6
        self.assertLess(mine[str(self.hotel_b.id)], 0.0)     # 2-star review

    def test_interactions_map_uses_reel_action_weights(self):
        TrackingEvent.objects.create(
            id=uuid.uuid4(),
            user=self.user,
            item_type="reel",
            item_id="77",
            action="like",
        )
        reel_map = training.interactions_map("reel")
        self.assertEqual(
            reel_map[f"u:{self.user.id}"]["77"],
            engines.REEL_EVENT_DONE_WEIGHT["like"],
        )
        hotel_map = training.interactions_map("hotel").get(f"u:{self.user.id}", {})
        self.assertNotIn("77", hotel_map)

    def test_reel_ctr_counts_click_hotel(self):
        for action in ("impression", "click_hotel"):
            TrackingEvent.objects.create(
                id=uuid.uuid4(),
                item_type="reel",
                item_id="9",
                action=action,
            )
        self.assertEqual(training.build_ctr("reel"), 1)
        payload = cache.get("reco:agg:ctr:reel")["9"]
        self.assertEqual(payload["clicks"], 1)
        self.assertGreater(payload["ctr_level"], 0.0)

    def test_metrics_snapshot_first_touch(self):
        # The rotation buckets "yesterday"; first-touch attribution credits the
        # snapshot day the impression happened on, so all fixtures sit there.
        day = (timezone.now() - timedelta(days=1)).date()
        noon = timezone.make_aware(timezone.datetime(day.year, day.month, day.day, 12, 0))
        impression_time = noon
        TrackingEvent.objects.create(
            id=uuid.uuid4(),
            user=self.user,
            item_type="hotel",
            item_id=str(self.hotel_a.id),
            action="impression",
            context={"source_surface": "home"},
            created_at=impression_time,
        )
        booking = self.make_booking(self.user, self.room_a)
        # Booking becomes a "yesterday afternoon" event for the attribution job.
        TrainingTests._force_created(booking, noon + timedelta(hours=2))

        report = training.rotate_metrics()
        self.assertEqual(report["attributed"], 1)
        snapshot = MetricSnapshot.objects.get(
            date=day, surface="home", item_type="hotel"
        )
        self.assertEqual(snapshot.impressions, 1)
        self.assertEqual(snapshot.bookings, 1)
        self.assertGreater(snapshot.conversion, 0.0)

    def test_metrics_snapshot_first_touch_across_days(self):
        day = (timezone.now() - timedelta(days=1)).date()
        impression_day = day - timedelta(days=2)
        impression_time = timezone.make_aware(
            timezone.datetime(impression_day.year, impression_day.month, impression_day.day, 12, 0)
        )
        TrackingEvent.objects.create(
            id=uuid.uuid4(),
            user=self.user,
            item_type="hotel",
            item_id=str(self.hotel_a.id),
            action="impression",
            context={"source_surface": "home"},
            created_at=impression_time,
        )
        booking = self.make_booking(self.user, self.room_a)
        self._force_created(
            booking,
            timezone.make_aware(timezone.datetime(day.year, day.month, day.day, 12, 0)),
        )

        report = training.rotate_metrics()
        self.assertEqual(report["attributed"], 1)
        attributed = MetricSnapshot.objects.get(
            date=impression_day, surface="home", item_type="hotel"
        )
        self.assertEqual(attributed.bookings, 1)
        booking_day = MetricSnapshot.objects.get(
            date=day, surface="home", item_type="hotel"
        )
        self.assertEqual(booking_day.bookings, 0)

    @staticmethod
    def _force_created(booking, when):
        Booking.objects.filter(pk=booking.pk).update(created_at=when)

    def test_worker_command_smoke(self):
        out = StringIO()
        call_command("reco_worker", "--once", stdout=out)
        self.assertIn("running training cycle", out.getvalue())
        self.assertTrue(MetricSnapshot.objects.exists())

    def test_record_writes_directly_to_postgres(self):
        rows = [
            {
                "id": str(uuid.uuid4()),
                "user_id": self.user.id,
                "anon_key": "",
                "item_type": "hotel",
                "item_id": "1",
                "action": "view",
                "context": None,
                "ts": timezone.now().isoformat(),
            }
        ]
        self.assertEqual(events_module.record(rows), "postgres")
        self.assertEqual(TrackingEvent.objects.count(), 1)
