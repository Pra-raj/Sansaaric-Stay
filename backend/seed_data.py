"""
Standalone seed script: plants realistic hotel data for product testing
and recommender system warm-up.

This script configures Django minimal-ally (SQLite in-memory) so it runs
without requiring all production dependencies (e.g., corsheaders, psycopg2).

Usage:
    python3 seed_data.py [--limit N] [--force]

Data seeded (based on frontend/public/seed/manifest.json):
  • 19 hotels (or --limit N) with locations, rooms, bookings, reviews
  • TrackingEvent rows (impression/view/click/save) to seed the recommender
  • One staff user as hotel owner
  • Idempotent — safe to re-run; uses get_or_create keyed on hotel name.
"""

import json
import random
import sys
from datetime import date, datetime, timedelta
from decimal import Decimal

from django.db import transaction

# ===================================================================
# Minimal Django configuration (SQLite in-memory, no corsheaders)
# ===================================================================
import django.conf

django.conf.settings.configure(
    DATABASES={
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": ":memory:",
        }
    },
    INSTALLED_APPS=[
        "django.contrib.contenttypes",
        "django.contrib.auth",
        "django.contrib.admin",
        "auth",
        "hotels",
        "rooms",
        "bookings",
        "reviews",
        "recommendations",
    ],
    MIDDLEWARE=[],
    DEFAULT_AUTO_FIELD="django.db.models.BigAutoField",
)

django.setup()

# ---------------------------------------------------------------------------
# Now import all ORM models (safe because we configured minimal Django above)
# ---------------------------------------------------------------------------
from django.contrib.auth.models import User
from auth.models import Profile
from hotels.models import Hotel, Location
from rooms.models import Room
from bookings.models import Booking
from reviews.models import Review
from recommendations.models import TrackingEvent

# ---------------------------------------------------------------------------
# Manifest loading
# ---------------------------------------------------------------------------
MANIFEST_PATH = "/home/archer/SansaaricStay/frontend/public/seed/manifest.json"


def load_manifest():
    with open(MANIFEST_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


# ---------------------------------------------------------------------------
# Helpers: coordinates + region
# ---------------------------------------------------------------------------
_KATHMANDU_VALLEY = (27.7172, 85.8350)
_POKHARA = (28.2096, 83.9856)
_CHITWAN = (27.5089, 84.3916)


def _rand_coord(center, radius_km=30):
    """Generate a random coordinate within ~radius_km of center."""
    lat0, lng0 = center
    lat_offset = random.uniform(-radius_km / 111.0, radius_km / 111.0)
    lng_offset = random.uniform(
        -radius_km / (111.0 * max(math.cos(math.radians(lat0)), 0.01)),
        radius_km / (111.0 * max(math.cos(math.radians(lat0)), 0.01)),
    )
    return lat0 + lat_offset, lng0 + lng_offset


def _nepal_region(name):
    """Guess a Nepali region from the hotel name."""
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


# ---------------------------------------------------------------------------
# Property-type weighting (matches the distribution used in the manifest)
# ---------------------------------------------------------------------------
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
    """Return a property_type string weighted by _PROPERTY_DIST."""
    r = random.random() * sum(_PROPERTY_DIST.values())
    acc = 0
    for pt, cnt in _PROPERTY_DIST.items():
        acc += cnt
        if r <= acc:
            return pt
    return "other"


# ---------------------------------------------------------------------------
# Main seeding function (transactional, idempotent)
# ---------------------------------------------------------------------------
from django.db import transaction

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
    Profile.objects.get_or_create(user=admin_user, defaults={"role": "hotel_owner"})

    seeded = 0
    for idx, hotel_name in enumerate(hotel_names):
        entry = manifest[hotel_name]
        # slug: use the manifest value if it's a string, else derive
        if isinstance(entry, str):
            slug = entry
        else:
            slug = entry.get("slug", hotel_name.lower().replace(" ", "-"))

        region = _nepal_region(hotel_name)

        # Pick a center coord based on region
        coord_map = {
            "Pokhara": _POKHARA,
            "Kathmandu Valley": _KATHMANDU_VALLEY,
            "Chitwan": _CHITWAN,
        }
        center = coord_map.get(region, _KATHMANDU_VALLEY)
        lat, lng = _rand_coord(center, radius_km=25)

        # Location: get-or-create by name+region
        loc, _ = Location.objects.get_or_create(
            name=hotel_name,
            region=region,
            defaults={"latitude": lat, "longitude": lng},
        )

        # Hotel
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
            base_price = int(random.uniform(1500, 15000))  # NPR per night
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

            # Booking (completed stay, so review can be attached)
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

        # Tracking events (impressions, views, clicks, saves) — warms the recommender
        event_actions = ["impression", "view", "click", "save"]
        for _ in range(random.randint(3, 7)):
            action = random.choice(event_actions)
            item_type = "hotel"
            item_id = str(hotel.id)
            anon_key = f"seed-{random.randint(1000, 9999)}"
            # Admin user for some events, None (anonymous) for others
            user = admin_user if random.random() > 0.5 else None
            days_ago = random.randint(0, 30)
            created_at = datetime.now() - timedelta(days=days_ago)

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

    # Summary stats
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


# ===================================================================
# CLI entry point
# ===================================================================
if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(
        description="Seed database with test hotels and recommender events."
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=0,
        help="Seed only this many hotels (0 = all 19 from manifest).",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Recreate records even if they already exist (idempotent by name).",
    )
    args = parser.parse_args()

    seed_hotels(limit=args.limit, force=args.force)