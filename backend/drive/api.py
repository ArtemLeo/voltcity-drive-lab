import json
from datetime import timedelta
from hashlib import sha256
from math import hypot
from secrets import compare_digest

from django.conf import settings
from django.contrib.auth import authenticate, login, logout
from django.contrib.auth.hashers import check_password
from django.db import transaction
from django.db.models import F
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.csrf import csrf_protect, ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_POST
from rest_framework import serializers
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .city import (
    AMBER,
    COLORS,
    CYCLE,
    GREEN,
    HEIGHT,
    NODES,
    OFFSETS,
    ORIGIN,
    POI_BY_ID,
    WIDTH,
    city_payload,
    light_phase,
    nearest_node,
    neighbors,
    point,
    route_from_position,
)
from .energy import estimate
from .models import CommandLog, TelemetrySample, Trip, Vehicle


class VehicleSerializer(serializers.ModelSerializer):
    signal = serializers.SerializerMethodField()

    def get_signal(self, car):
        if car.state not in (Vehicle.State.DRIVING, Vehicle.State.PAUSED) or car.route_index >= len(
            car.route
        ):
            return None
        node = point(car.route[car.route_index])
        if node["id"] not in OFFSETS:
            return None
        dx, dy = node["x"] - car.x, node["y"] - car.y
        distance = hypot(dx, dy)
        line = 14
        if distance < line - 0.001:
            return None
        second = int(timezone.now().timestamp())
        phase = light_phase(node["id"], abs(dx) > abs(dy), second)
        # On amber, continue if the car is already too close to brake comfortably.
        braking_distance = (car.speed_kph / 3.6) ** 2 / 6
        color = COLORS[phase]
        stop = color == "red" or (
            color == "amber" and (phase >= CYCLE - AMBER or distance - line >= braking_distance)
        )
        return {
            "x": node["x"] - line * dx / distance,
            "y": node["y"] - line * dy / distance,
            "stop": stop,
            "hold": stop and distance <= line + 0.001 and not car.speed_kph,
        }

    class Meta:
        model = Vehicle
        fields = (
            "id",
            "name",
            "x",
            "y",
            "heading_deg",
            "speed_kph",
            "battery_percent",
            "odometer_km",
            "signal",
            "state",
            "mode",
            "destination_id",
            "route",
            "route_index",
            "route_preference",
            "last_sequence",
            "last_seen",
        )


class TripSerializer(serializers.ModelSerializer):
    class Meta:
        model = Trip
        fields = (
            "id",
            "destination_id",
            "preference",
            "status",
            "started_at",
            "ended_at",
            "distance_m",
            "energy_kwh",
        )


class RouteInput(serializers.Serializer):
    preview = serializers.BooleanField(default=False)
    destination_id = serializers.CharField(max_length=32)

    def validate_destination_id(self, value):
        if value not in POI_BY_ID:
            try:
                point(value)
            except ValueError as exc:
                raise serializers.ValidationError(str(exc)) from exc
        return value

    preference = serializers.ChoiceField(choices=["fastest", "efficient"], default="fastest")


class ControlInput(serializers.Serializer):
    action = serializers.ChoiceField(
        choices=["park", "pause", "cancel", "resume", "reset", "mode", "manual"]
    )
    mode = serializers.ChoiceField(choices=Vehicle.Mode.values, required=False)
    direction = serializers.ChoiceField(choices=["north", "south", "east", "west"], required=False)


class TelemetryInput(serializers.Serializer):
    sequence = serializers.IntegerField(min_value=1)
    x = serializers.FloatField(min_value=0, max_value=WIDTH)
    y = serializers.FloatField(min_value=0, max_value=HEIGHT)
    heading_deg = serializers.FloatField(min_value=0, max_value=360)
    speed_kph = serializers.FloatField(min_value=0, max_value=80)
    battery_percent = serializers.FloatField(min_value=0, max_value=100)
    step_m = serializers.FloatField(min_value=0, max_value=30)
    energy_kwh = serializers.FloatField(min_value=0, max_value=0.02)


def own_vehicle(request):
    return get_object_or_404(Vehicle, owner=request.user)


def close_active_trip(vehicle, status=Trip.Status.CANCELLED):
    Trip.objects.filter(vehicle=vehicle, status=Trip.Status.ACTIVE).update(
        status=status, ended_at=timezone.now()
    )


def start_route(vehicle, nodes: list[str], destination: str, preference: str, actor) -> None:
    close_active_trip(vehicle)
    vehicle.route = nodes
    first = point(nodes[0])
    vehicle.route_index = 1 if hypot(vehicle.x - first["x"], vehicle.y - first["y"]) < 1e-5 else 0
    vehicle.destination_id = destination
    vehicle.route_preference = preference
    vehicle.state = (
        Vehicle.State.DRIVING if vehicle.route_index < len(nodes) else Vehicle.State.ARRIVED
    )
    vehicle.speed_kph = 0
    vehicle.save(
        update_fields=[
            "x",
            "y",
            "heading_deg",
            "route",
            "route_index",
            "destination_id",
            "route_preference",
            "state",
            "speed_kph",
        ]
    )
    if vehicle.state == Vehicle.State.DRIVING:
        Trip.objects.create(vehicle=vehicle, destination_id=destination, preference=preference)
    CommandLog.objects.create(
        vehicle=vehicle,
        actor=actor,
        command="route",
        payload={"nodes": nodes, "destination": destination},
    )


@ensure_csrf_cookie
@require_GET
def csrf(request):
    return JsonResponse({"ok": True})


@csrf_protect
@require_POST
def sign_in(request):
    try:
        data = json.loads(request.body)
    except ValueError, UnicodeDecodeError:
        return JsonResponse({"detail": "Invalid JSON."}, status=400)
    user = authenticate(
        request, username=data.get("username", ""), password=data.get("password", "")
    )
    if user is None or not user.is_active:
        return JsonResponse({"detail": "Invalid credentials."}, status=400)
    login(request, user)
    request.session.set_expiry(timedelta(seconds=settings.SESSION_COOKIE_AGE))
    return JsonResponse({"username": user.username})


@csrf_protect
@require_POST
def sign_out(request):
    logout(request)
    return JsonResponse({"ok": True})


@api_view(["GET"])
def me(request):
    return Response({"username": request.user.username})


@api_view(["GET"])
def city(request):
    return Response(city_payload())


@api_view(["GET"])
def vehicle(request):
    return Response(VehicleSerializer(own_vehicle(request)).data)


@api_view(["GET"])
def trips(request):
    rows = Trip.objects.filter(vehicle=own_vehicle(request))[:20]
    return Response(TripSerializer(rows, many=True).data)


def expected_wait(junction_count):
    # Uniform arrival time. A red or early amber arrival waits for the next green.
    return junction_count * (CYCLE - GREEN) ** 2 / (2 * CYCLE)


@api_view(["POST"])
def plan_route(request):
    serializer = RouteInput(data=request.data)
    serializer.is_valid(raise_exception=True)
    destination = serializer.validated_data["destination_id"]
    preference = serializer.validated_data["preference"]
    with transaction.atomic():
        car = Vehicle.objects.select_for_update().get(owner=request.user)
        target = POI_BY_ID[destination]["node"] if destination in POI_BY_ID else destination
        route = route_from_position(
            car.x,
            car.y,
            target,
            preference,
            car.heading_deg
            if car.destination_id or (car.x, car.y) == (ORIGIN["x"], ORIGIN["y"])
            else None,
        )
        first = point(route["nodes"][0])
        partial = hypot(car.x - first["x"], car.y - first["y"]) >= 1e-5
        junctions = sum(key in OFFSETS for key in route["nodes"][0 if partial else 1 :])
        if not serializer.validated_data["preview"]:
            start_route(car, route["nodes"], destination, preference, request.user)
    return Response(
        {
            "vehicle": VehicleSerializer(car).data,
            "route": route,
            "estimate": estimate(
                route["distance_m"],
                route["eta_seconds"] + expected_wait(junctions),
                car.battery_percent,
                car.mode,
            ),
        }
    )


def manual_neighbor(car, direction):
    start = nearest_node(car.x, car.y)
    current = NODES[start]
    candidates = []
    for next_id, _ in neighbors(start):
        following = NODES[next_id]
        dx, dy = following["x"] - current["x"], following["y"] - current["y"]
        if (
            direction == "north"
            and dy < 0
            or direction == "south"
            and dy > 0
            or direction == "east"
            and dx > 0
            or direction == "west"
            and dx < 0
        ):
            candidates.append(next_id)
    if not candidates:
        raise ValidationError({"direction": "No open road in that direction."})
    return start, candidates[0]


@api_view(["POST"])
def control(request):
    serializer = ControlInput(data=request.data)
    serializer.is_valid(raise_exception=True)
    action = serializer.validated_data["action"]
    with transaction.atomic():
        car = Vehicle.objects.select_for_update().get(owner=request.user)
        if action == "park":
            if car.state != Vehicle.State.ARRIVED or not car.route:
                raise ValidationError({"action": "Finish a drive before parking."})
            car.state = Vehicle.State.PARKED
            car.save(update_fields=["state"])
        elif action == "cancel":
            if car.state not in (Vehicle.State.DRIVING, Vehicle.State.PAUSED):
                raise ValidationError({"action": "No trip to cancel."})
            close_active_trip(car)
            car.state = Vehicle.State.PARKED
            car.speed_kph = 0
            car.route = []
            car.route_index = 0
            car.destination_id = ""
            car.save(update_fields=["state", "speed_kph", "route", "route_index", "destination_id"])
        elif action == "pause":
            if car.state != Vehicle.State.DRIVING:
                raise ValidationError({"action": "No drive in progress."})
            car.state = Vehicle.State.PAUSED
            car.speed_kph = 0
            car.save(update_fields=["state", "speed_kph"])
        elif action == "resume":
            if car.route_index >= len(car.route):
                raise ValidationError({"action": "Choose a destination first."})
            car.state = Vehicle.State.DRIVING
            car.save(update_fields=["state"])
        elif action == "reset":
            close_active_trip(car)
            car.x, car.y = ORIGIN["x"], ORIGIN["y"]
            car.heading_deg = 90
            car.speed_kph = 0
            car.battery_percent = 82
            car.odometer_km = 0
            car.route = []
            car.route_index = 0
            car.destination_id = ""
            car.state = Vehicle.State.PARKED
            car.save()
        elif action == "mode":
            if "mode" not in serializer.validated_data:
                raise ValidationError({"mode": "Choose eco, normal or sport."})
            car.mode = serializer.validated_data["mode"]
            car.save(update_fields=["mode"])
        elif action == "manual":
            direction = serializer.validated_data.get("direction")
            if not direction:
                raise ValidationError({"direction": "Choose a direction."})
            start, goal = manual_neighbor(car, direction)
            start_route(car, [start, goal], "manual", "efficient", request.user)
        CommandLog.objects.create(
            vehicle=car,
            actor=request.user,
            command=action,
            payload=serializer.validated_data,
        )
    return Response(VehicleSerializer(car).data)


# Cache only the digest of a verified high-entropy device token.
# Rotating the stored password hash invalidates the entry immediately.
_verified_device = None


def valid_device_key(key, encoded):
    global _verified_device
    digest = sha256(key.encode()).digest()
    cached = _verified_device
    if cached and cached[0] == encoded and compare_digest(cached[1], digest):
        return True
    if not check_password(key, encoded):
        return False
    _verified_device = (encoded, digest)
    return True


def authenticated_device(request, vehicle_id):
    car = get_object_or_404(Vehicle, id=vehicle_id)
    key = request.headers.get("X-Device-Key", "")
    if not key or not valid_device_key(key, car.device_key_hash):
        raise PermissionDenied("Invalid device credentials.")
    return car


@api_view(["GET"])
@authentication_classes([])
@permission_classes([AllowAny])
def device_state(request, vehicle_id):
    car = authenticated_device(request, vehicle_id)
    target = point(car.route[car.route_index]) if car.route_index < len(car.route) else None
    if target and car.route_index + 1 < len(car.route):
        following = point(car.route[car.route_index + 1])
        turning = (target["x"] - car.x) * (following["y"] - target["y"]) != (
            target["y"] - car.y
        ) * (following["x"] - target["x"])
        target = {**target, "turning": turning}
    return Response({"vehicle": VehicleSerializer(car).data, "next_point": target})


@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
def ingest_telemetry(request, vehicle_id):
    authenticated_device(request, vehicle_id)
    serializer = TelemetryInput(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    with transaction.atomic():
        car = Vehicle.objects.select_for_update().get(id=vehicle_id)
        if data["sequence"] <= car.last_sequence:
            old = TelemetrySample.objects.filter(vehicle=car, sequence=data["sequence"]).first()
            if old and all(
                abs(getattr(old, field) - data[field]) < 1e-7
                for field in (
                    "x",
                    "y",
                    "heading_deg",
                    "speed_kph",
                    "battery_percent",
                    "step_m",
                    "energy_kwh",
                )
            ):
                return Response({"accepted": True, "duplicate": True})
            return Response({"detail": "Sequence conflict."}, status=409)
        if data["sequence"] != car.last_sequence + 1:
            return Response({"detail": "Sequence gap."}, status=409)
        actual_step = hypot(data["x"] - car.x, data["y"] - car.y)
        if abs(actual_step - data["step_m"]) > 0.5:
            raise ValidationError({"step_m": "Position and distance disagree."})
        if car.state != Vehicle.State.DRIVING and actual_step > 0.5:
            raise ValidationError({"state": "Vehicle is not driving."})
        if car.state == Vehicle.State.DRIVING:
            target = point(car.route[car.route_index])
            old_remaining = hypot(target["x"] - car.x, target["y"] - car.y)
            new_remaining = hypot(target["x"] - data["x"], target["y"] - data["y"])
            if new_remaining > old_remaining + 0.5:
                raise ValidationError({"position": "Movement diverges from the road route."})
            if old_remaining > 0:
                cross_track = (
                    abs(
                        (data["x"] - car.x) * (target["y"] - car.y)
                        - (data["y"] - car.y) * (target["x"] - car.x)
                    )
                    / old_remaining
                )
                if cross_track > 0.5:
                    raise ValidationError({"position": "Movement leaves the road segment."})
        if data["battery_percent"] > car.battery_percent + 0.0001:
            raise ValidationError({"battery_percent": "Battery cannot increase while driving."})
        TelemetrySample.objects.create(vehicle=car, **data)
        car.x = data["x"]
        car.y = data["y"]
        car.heading_deg = data["heading_deg"]
        car.speed_kph = data["speed_kph"]
        car.battery_percent = data["battery_percent"]
        car.odometer_km += data["step_m"] / 1000
        car.last_sequence = data["sequence"]
        car.last_seen = timezone.now()
        Trip.objects.filter(vehicle=car, status=Trip.Status.ACTIVE).update(
            distance_m=F("distance_m") + data["step_m"],
            energy_kwh=F("energy_kwh") + data["energy_kwh"],
        )
        if car.state == Vehicle.State.DRIVING:
            target = point(car.route[car.route_index])
            if hypot(target["x"] - car.x, target["y"] - car.y) < 0.00001:
                car.route_index += 1
                if car.route_index >= len(car.route):
                    car.state = Vehicle.State.ARRIVED
                    car.speed_kph = 0
                    close_active_trip(car, Trip.Status.COMPLETED)
        car.save()
    return Response({"accepted": True, "duplicate": False})
