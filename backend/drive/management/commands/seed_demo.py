"""Create an isolated local demo account and synthetic vehicle."""

import os
import uuid

from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import make_password
from django.core.management.base import BaseCommand, CommandError

from drive.city import ORIGIN
from drive.models import Vehicle

DEMO_VEHICLE_ID = uuid.UUID("d0000000-0000-4000-8000-000000000001")


class Command(BaseCommand):
    help = "Seed the local, synthetic VoltCity demo"

    def handle(self, *args, **options):
        password = os.environ.get("DEMO_PASSWORD")
        device_key = os.environ.get("DEMO_DEVICE_KEY")
        if not password or not device_key:
            raise CommandError("Set DEMO_PASSWORD and DEMO_DEVICE_KEY before seeding")
        user, _ = get_user_model().objects.get_or_create(username="demo")
        user.set_password(password)
        user.is_active = True
        user.save(update_fields=["password", "is_active"])
        car, created = Vehicle.objects.get_or_create(
            id=DEMO_VEHICLE_ID,
            defaults={
                "owner": user,
                "name": "VoltCity One",
                "heading_deg": 90,
                "x": ORIGIN["x"],
                "y": ORIGIN["y"],
                "device_key_hash": make_password(device_key),
            },
        )
        if not created:
            car.owner = user
            car.device_key_hash = make_password(device_key)
            car.save(update_fields=["owner", "device_key_hash"])
        self.stdout.write(self.style.SUCCESS("Demo account and vehicle ready"))
