import uuid

from django.conf import settings
from django.db import models
from django.db.models import Q


class Vehicle(models.Model):
    class State(models.TextChoices):
        PARKED = "parked", "Parked"
        DRIVING = "driving", "Driving"
        PAUSED = "paused", "Paused"
        ARRIVED = "arrived", "Arrived"

    class Mode(models.TextChoices):
        ECO = "eco", "Eco"
        NORMAL = "normal", "Normal"
        SPORT = "sport", "Sport"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="vehicles"
    )
    name = models.CharField(max_length=80, default="VoltCity One")
    device_key_hash = models.CharField(max_length=128)
    x = models.FloatField()
    y = models.FloatField()
    heading_deg = models.FloatField(default=0)
    speed_kph = models.FloatField(default=0)
    battery_percent = models.FloatField(default=82)
    odometer_km = models.FloatField(default=0)
    state = models.CharField(max_length=12, choices=State.choices, default=State.PARKED)
    mode = models.CharField(max_length=8, choices=Mode.choices, default=Mode.NORMAL)
    destination_id = models.CharField(max_length=32, blank=True)
    route = models.JSONField(default=list)
    route_index = models.PositiveIntegerField(default=0)
    route_preference = models.CharField(max_length=10, default="fastest")
    last_sequence = models.PositiveBigIntegerField(default=0)
    last_seen = models.DateTimeField(null=True, blank=True)

    def __str__(self):
        return self.name


class Trip(models.Model):
    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        COMPLETED = "completed", "Completed"
        CANCELLED = "cancelled", "Cancelled"

    vehicle = models.ForeignKey(Vehicle, on_delete=models.CASCADE, related_name="trips")
    destination_id = models.CharField(max_length=32)
    preference = models.CharField(max_length=10)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.ACTIVE)
    started_at = models.DateTimeField(auto_now_add=True)
    ended_at = models.DateTimeField(null=True, blank=True)
    distance_m = models.FloatField(default=0)
    energy_kwh = models.FloatField(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["vehicle"], condition=Q(status="active"), name="one_active_trip_per_vehicle"
            )
        ]
        ordering = ["-started_at"]


class TelemetrySample(models.Model):
    vehicle = models.ForeignKey(Vehicle, on_delete=models.CASCADE, related_name="samples")
    sequence = models.PositiveBigIntegerField()
    x = models.FloatField()
    y = models.FloatField()
    heading_deg = models.FloatField()
    speed_kph = models.FloatField()
    battery_percent = models.FloatField()
    step_m = models.FloatField()
    energy_kwh = models.FloatField()
    received_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["vehicle", "sequence"], name="vehicle_sample_sequence")
        ]
        ordering = ["-received_at"]


class CommandLog(models.Model):
    vehicle = models.ForeignKey(Vehicle, on_delete=models.CASCADE, related_name="commands")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    command = models.CharField(max_length=30)
    payload = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
