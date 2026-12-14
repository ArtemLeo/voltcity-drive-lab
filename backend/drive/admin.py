from django.contrib import admin

from .models import CommandLog, TelemetrySample, Trip, Vehicle


@admin.register(Vehicle)
class VehicleAdmin(admin.ModelAdmin):
    list_display = ("name", "owner", "state", "mode", "battery_percent", "last_seen")
    readonly_fields = ("device_key_hash", "last_sequence", "last_seen")


@admin.register(Trip)
class TripAdmin(admin.ModelAdmin):
    list_display = ("vehicle", "destination_id", "status", "distance_m", "started_at")
    list_filter = ("status",)


@admin.register(TelemetrySample)
class TelemetryAdmin(admin.ModelAdmin):
    list_display = ("vehicle", "sequence", "speed_kph", "battery_percent", "received_at")
    readonly_fields = (
        "vehicle",
        "sequence",
        "x",
        "y",
        "heading_deg",
        "speed_kph",
        "battery_percent",
        "step_m",
        "energy_kwh",
        "received_at",
    )

    def has_add_permission(self, request):
        return False


@admin.register(CommandLog)
class CommandLogAdmin(admin.ModelAdmin):
    list_display = ("vehicle", "actor", "command", "created_at")
    readonly_fields = ("vehicle", "actor", "command", "payload", "created_at")

    def has_add_permission(self, request):
        return False
