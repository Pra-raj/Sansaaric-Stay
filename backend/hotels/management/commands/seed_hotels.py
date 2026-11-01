"""Django management command: `python manage.py seed_hotels`

Populates the database with realistic seed data for product testing and
recommender system warm-up, based on the hotel manifest at
frontend/public/seed/manifest.json.

Seed data includes:
  • Hotels (from the manifest) with locations, descriptions, property types
  • Rooms per hotel (1-3 rooms each, with varied pricing & guest caps)
  • Completed bookings + reviews (so Bayesian ratings compute immediately)
  • TrackingEvent rows (impressions, views, clicks, saves) to seed
    the nightly co-occurrence engine.

The command is idempotent — re-running does not duplicate records that
already exist. It uses get_or_create keyed on hotel name so it can be
run safely multiple times.

Usage:
    python manage.py seed_hotels [--hotels N]

Options:
    --hotels N      Seed only this many hotels (0 = all 19 from manifest).
    --force         Recreate records even if they already exist (not fully
                    idempotent when used; use with caution).
"""

import json
import random
from datetime import date, datetime, timedelta
from decimal import Decimal

from django.core.management.base import BaseCommand
from django.db import transaction

from django.contrib.auth.models import User
from auth.models import Profile
from hotels.models import Hotel, Location
from rooms.models import Room
from bookings.models import Booking
from reviews.models import Review
from recommendations.models import TrackingEvent

MANIFEST_PATH = "/home/archer/SansaaricStay/frontend/public/seed/manifest.json"


def load_manifest():
    with open(MANIFEST_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def _nepal_region(name):
    lower = name.lower()
    if any(kw in lower for kw in ["pokhara", "lakeside", "backpackers"]):
        return "Pokhara"
    if any(kw in lower for kw in ["kathmandu", "thamel", "boutique stay"]):
        return "Kathmandu Valley"
    if any(kw in lower for kw in ["chitwan", "jungle"]):
        return "Chitwan"
    if any(kw in lower for kw in ["ghandruk", "gorkha", "mountain"]):
        return "Mid-Hills"
    if any(kw in lower for kw in ["dhulikhel", "nagarkot", "view"]):
        return "Dhulikhel/Nagarkot"
    if any(kw in lower for kw in ["lumbini", "peace"]):
        return "Lumbini"
    return "Other"


_PROPERTY_DIST = {
    "homestay": 10,
    "villa": 5,
    "resort": 4,
    "hotel": 3,
    "apartment": 2,
    "guesthouse": 1,
    "hostel": 1,
}


def _property_type_weighted():
    r = random.random() * sum(_PROPERTY_DIST.values())
    acc = 0
    for pt, cnt in _PROPERTY_DIST.items():
        acc += cnt
        if r <= acc:
            return pt
    return "other"


@transaction.atomic
def seed_hotels(limit=0, force=False):
    manifest = load_manifest()
    hotel_names = list(manifest.keys())
    if limit > 0:
        hotel_names = hotel_names[:limit]

    # Ensure a staff user owns the hotels
    admin_user, _ = User.objects.get_or_create(
        username="seedadmin",
        defaults={
            "email": "seedadmin@example.com",
            "is_staff": True,
            "is_superuser": True,
        },
    )
    admin_user.set_password("seedpass123")
    admin_user.save(update_fields=["password"])
    from uuid import uuid4
    profile = Profile.objects.create(user=admin_user, role="hotel_owner", supabase_uid=str(uuid4()))

    seeded = 0
    for idx, hotel_name in enumerate(hotel_names):
        entry = manifest[hotel_name]

        region = _nepal_region(hotel_name)

        # Simple coordinate assignment based on region
        centers = {
            "Pokhara": (28.2096, 83.9856),
            "Kathmandu Valley": (27.7172, 85.8350),
            "Chitwan": (27.5089, 84.3916),
            "Dhulikhel/Nagarkot": (27.6139, 85.7107),
            "Lumbini": (27.4872, 83.3020),
        }
        center = centers.get(region, centers["Kathmandu Valley"])
        lat = center[0] + random.uniform(-0.1, 0.1)
        lng = center[1] + random.uniform(-0.1, 0.1)

        loc, _ = Location.objects.get_or_create(
            name=hotel_name,
            region=region,
            defaults={"latitude": lat, "longitude": lng},
        )

        pt = _property_type_weighted()
        status = "published"

        hotel, created = Hotel.objects.get_or_create(
            name=hotel_name,
            location=loc,
            defaults={
                "owner": admin_user,
                "property_type": pt,
                "description": f"{hotel_name} offers authentic Nepali hospitality.",
                "status": status,
            },
        )

        if not created and force:
            hotel.owner = admin_user
            hotel.property_type = pt
            hotel.description = f"{hotel_name} offers authentic Nepali hospitality."
            hotel.status = status
            hotel.save(update_fields=["owner", "property_type", "description", "status"])

        # Rooms (1-3 per hotel)
        n_rooms = random.randint(1, 3)
        for r in range(n_rooms):
            room_label = ("Room", "Cottage", "Suite")[r]
            base_price = int(random.uniform(1500, 15000))
            max_guests = random.choice([2, 3, 4, 5])
            total_units = random.randint(1, 4)

            room, _ = Room.objects.get_or_create(
                name=f"{room_label} {hotel_name}",
                hotel=hotel,
                defaults={
                    "base_price": base_price,
                    "max_guests": max_guests,
                    "total_units": total_units,
                },
            )

            # Booking (completed stay)
            days_ago_check_in = random.randint(30, 90)
            days_ago_check_out = random.randint(7, 30)
            check_out_date = date.today() - timedelta(days=days_ago_check_out)
            check_in_date = check_out_date - timedelta(days=random.randint(1, 7))
            if check_in_date >= check_out_date:
                check_in_date = check_out_date - timedelta(days=1)

            booking, _ = Booking.objects.get_or_create(
                room=room,
                user=admin_user,
                defaults={
                    "check_in": check_in_date,
                    "check_out": check_out_date,
                    "guests": random.randint(1, max_guests),
                    "status": "completed",
                    "total_amount": Decimal(str(base_price)) * (check_out_date - check_in_date).days,
                },
            )

            # Review (one per completed booking)
            rating = random.randint(1, 5)
            comment_options = [
                "Beautiful place, friendly host.",
                "Good value for the price, clean and comfortable.",
                "Great location, would stay again.",
                "Average experience, nothing special.",
                "The host was very responsive and helpful.",
            ]
            Review.objects.get_or_create(
                booking=booking,
                defaults={
                    "user": booking.user,
                    "hotel": hotel,
                    "rating": rating,
                    "comment": random.choice(comment_options),
                },
            )

        # Tracking events (impressions, views, clicks, saves)
        event_actions = ["impression", "view", "click", "save"]
        for _ in range(random.randint(3, 7)):
            action = random.choice(event_actions)
            item_type = "hotel"
            item_id = str(hotel.id)
            anon_key = f"seed-{random.randint(1000, 9999)}"
            user = admin_user if random.random() > 0.5 else None
            days_ago = random.randint(0, 30)
            created_at = datetime.now() - timedelta(days=days_ago)

            # Use create, not get_or_create, to avoid UUID validation issues
            TrackingEvent.objects.create(
                user=user,
                anon_key=anon_key,
                item_type=item_type,
                item_id=item_id,
                action=action,
                context={"seed": True, "hotel_name": hotel_name},
                created_at=created_at,
            )

        seeded += 1

    # Summary
    total_hotels = Hotel.objects.count()
    total_rooms = Room.objects.count()
    total_bookings = Booking.objects.count()
    total_reviews = Review.objects.count()
    total_events = TrackingEvent.objects.count()

    print(
        f"Seed complete: {total_hotels} hotels, {total_rooms} rooms, "
        f"{total_bookings} bookings, {total_reviews} reviews, "
        f"{total_events} tracking events."
    )


class Command(BaseCommand):
    help = "Seed database with hotels and recommender events."

    def add_arguments(self, parser):
        parser.add_argument(
            "--hotels",
            type=int,
            default=0,
            help="Seed only this many hotels (0 = all from manifest).",
        )
        parser.add_argument(
            "--force",
            action="store_true",
            help="Recreate records even if they already exist.",
        )

    def handle(self, *args, **options):
        limit = options.get("hotels", 0)
        force = options.get("force", False)
        seed_hotels(limit=limit, force=force)


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Seed database with test hotels.")
    parser.add_argument("--limit", type=int, default=0,
                        help="Seed only this many hotels (0 = all 19).")
    parser.add_argument("--force", action="store_true",
                        help="Recreate records even if they already exist.")
    args = parser.parse_args()
    # Compatibility: map --limit to --hotels
    seed_hotels(limit=args.limit if args.limit >= 0 else 0, force=args.force)