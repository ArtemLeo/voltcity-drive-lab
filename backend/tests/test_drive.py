import json
from math import hypot

import pytest
from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import make_password
from django.test import Client
from drive.city import ORIGIN, ROADS, shortest_route
from drive.models import TelemetrySample, Trip, Vehicle


@pytest.fixture
def car(db):
    user = get_user_model().objects.create_user(username="driver", password="local-test-password")
    vehicle = Vehicle.objects.create(
        owner=user, x=ORIGIN["x"], y=ORIGIN["y"], device_key_hash=make_password("test-device-key")
    )
    return user, vehicle


def post(client, path, data, **headers):
    return client.post(path, json.dumps(data), content_type="application/json", **headers)


def test_every_street_is_driveable_in_both_directions():
    for road in ROADS:
        assert not road["closed"]
        a, b = road["from"], road["to"]
        for start, goal in ((a, b), (b, a)):
            assert shortest_route(start, goal)["distance_m"] == road["length_m"]


@pytest.mark.django_db
def test_login_requires_valid_password_and_csrf(car):
    client = Client(enforce_csrf_checks=True)
    assert (
        post(client, "/api/auth/login/", {"username": "driver", "password": "wrong"}).status_code
        == 403
    )
    client.get("/api/auth/csrf/")
    csrf = client.cookies["csrftoken"].value
    assert (
        post(
            client,
            "/api/auth/login/",
            {"username": "driver", "password": "wrong"},
            HTTP_X_CSRFTOKEN=csrf,
        ).status_code
        == 400
    )
    assert (
        post(
            client,
            "/api/auth/login/",
            {"username": "driver", "password": "local-test-password"},
            HTTP_X_CSRFTOKEN=csrf,
        ).status_code
        == 200
    )
    assert client.get("/api/vehicle/").status_code == 200


@pytest.mark.django_db
def test_route_control_and_device_telemetry(car):
    user, vehicle = car
    browser = Client()
    assert browser.get("/api/vehicle/").status_code == 403
    browser.force_login(user)
    route_response = post(
        browser, "/api/route/", {"destination_id": "museum", "preference": "efficient"}
    )
    assert route_response.status_code == 200, route_response.content
    assert route_response.json()["estimate"]["energy_kwh"] > 0
    vehicle.refresh_from_db()
    assert vehicle.state == "driving"
    path = f"/api/device/{vehicle.id}/"
    assert Client().get(path + "state/").status_code == 403
    device = Client(HTTP_X_DEVICE_KEY="test-device-key")
    state = device.get(path + "state/").json()
    target = state["next_point"]
    dx, dy = target["x"] - vehicle.x, target["y"] - vehicle.y
    distance = hypot(dx, dy)
    sample = {
        "sequence": 1,
        "x": vehicle.x + dx / distance * 10,
        "y": vehicle.y + dy / distance * 10,
        "heading_deg": 90,
        "speed_kph": 18,
        "battery_percent": 81.99,
        "step_m": 10,
        "energy_kwh": 0.0016,
    }
    assert post(device, path + "telemetry/", sample).status_code == 200
    assert post(device, path + "telemetry/", sample).json()["duplicate"] is True
    assert post(device, path + "telemetry/", {**sample, "x": sample["x"] + 1}).status_code == 409
    assert TelemetrySample.objects.filter(vehicle=vehicle).count() == 1
    trip = Trip.objects.get(vehicle=vehicle, status="active")
    assert trip.distance_m == 10
    off_road = {
        **sample,
        "sequence": 2,
        "x": sample["x"] + 5,
        "y": sample["y"] - 5,
        "step_m": hypot(5, 5),
    }
    assert post(device, path + "telemetry/", off_road).status_code == 400
    assert post(browser, "/api/control/", {"action": "pause"}).status_code == 200
    vehicle.refresh_from_db()
    assert vehicle.state == "paused"
    assert (
        post(
            device, path + "telemetry/", {**sample, "sequence": 2, "x": sample["x"] + 10}
        ).status_code
        == 400
    )
    assert post(browser, "/api/control/", {"action": "reset"}).status_code == 200
    assert Trip.objects.filter(vehicle=vehicle, status="cancelled").exists()


@pytest.mark.django_db
def test_manual_drive_to_east_neighbor(car):
    user, vehicle = car
    browser = Client()
    browser.force_login(user)
    response = post(browser, "/api/control/", {"action": "manual", "direction": "east"})
    assert response.status_code == 200
    vehicle.refresh_from_db()
    assert len(vehicle.route) == 2
    assert Vehicle.State.DRIVING == vehicle.state


def test_intersection_preview_and_parking(car):
    user, vehicle = car
    browser = Client()
    browser.force_login(user)
    path = "/api/route/"
    vehicle.x, vehicle.y = 370, 190
    vehicle.save()
    plan = {"destination_id": "0-2"}
    preview = post(browser, path, {**plan, "preview": True})
    assert preview.json()["route"]["nodes"] == ["1-2", "0-2"]
    assert not Trip.objects.exists()
    assert post(browser, path, plan).status_code == 200
    assert post(browser, "/api/control/", {"action": "park"}).status_code == 400
    device = Client(HTTP_X_DEVICE_KEY="test-device-key")
    for seq in range(1, 5):
        sample = dict(
            sequence=seq,
            x=370,
            y=190 - 25 * seq,
            heading_deg=0,
            speed_kph=30,
            battery_percent=81,
            step_m=25,
            energy_kwh=0.004,
        )
        assert post(device, f"/api/device/{vehicle.id}/telemetry/", sample).status_code == 200
    assert post(browser, "/api/control/", {"action": "park"}).json()["state"] == "parked"
    assert Trip.objects.get().status == "completed"


def test_lights_run_independently_of_arrival(monkeypatch):
    from datetime import UTC, datetime

    from drive.api import VehicleSerializer
    from drive.city import CYCLE, GREEN, HALF_CYCLE, OFFSETS, light_phase

    car = Vehicle(
        x=240, y=504, route=["5-1", "4-1"], route_index=1, speed_kph=0, state=Vehicle.State.DRIVING
    )
    for phase in range(CYCLE):
        second = 10 * CYCLE + phase - OFFSETS["4-1"]
        now = datetime.fromtimestamp(second, UTC)
        monkeypatch.setattr("drive.api.timezone.now", lambda instant=now: instant)
        signal = VehicleSerializer(car).data["signal"]
        assert signal["hold"] == (phase >= GREEN)
        assert light_phase("4-1", True, second) == (phase + HALF_CYCLE) % CYCLE
    assert len(set(OFFSETS.values())) > 1
    car.y = 503
    assert VehicleSerializer(car).data["signal"] is None


def test_new_drive_starts_at_current_location(car):
    user, vehicle = car
    vehicle.x, vehicle.y = 110, 690
    vehicle.save()
    client = Client()
    client.force_login(user)
    plan = {"destination_id": "cafe"}
    preview = post(client, "/api/route/", {**plan, "preview": True}).json()
    nodes = preview["route"]["nodes"]
    assert nodes[0] == "6-0"
    assert preview["estimate"]["eta_seconds"] > preview["route"]["eta_seconds"]
    assert preview["estimate"]["distance_m"] == preview["route"]["distance_m"]
    city = client.get("/api/city/").json()
    assert city["name"] == "Kharkiv"
    assert all(place["id"] != "home" for place in city["places"])
    assert not any("\u0400" <= c <= "\u04ff" for c in str(city))
    vehicle.refresh_from_db()
    assert (vehicle.x, vehicle.y) == (110, 690)
    assert post(client, "/api/route/", plan).status_code == 200
    vehicle.refresh_from_db()
    assert (vehicle.x, vehicle.y) == (110, 690)
    assert vehicle.route_index == 1


def test_lights_on_every_approach():
    from drive.api import VehicleSerializer
    from drive.city import NODES

    for road in ROADS:
        for start, end in [(road["from"], road["to"]), (road["to"], road["from"])]:
            src, dest = NODES[start], NODES[end]
            car = Vehicle(
                x=src["x"],
                y=src["y"],
                route=[end, start, end],
                route_index=2,
                state=Vehicle.State.DRIVING,
            )
            light = VehicleSerializer(car).data["signal"]
            assert hypot(light["x"] - dest["x"], light["y"] - dest["y"]) == 14


def test_full_light_cycle_includes_both_amber_transitions():
    from drive.city import city_payload

    colors = city_payload()["lights"]["colors"]
    assert colors == ["green"] * 10 + ["amber"] * 2 + ["red"] * 10 + ["amber"] * 2


def test_next_trip_after_parking_can_return_to_derzhprom(car):
    user, vehicle = car
    client = Client()
    client.force_login(user)
    vehicle.x, vehicle.y = 808, 190
    vehicle.heading_deg = 270
    vehicle.state = Vehicle.State.PARKED
    vehicle.destination_id = "cafe"
    vehicle.save()
    response = post(client, "/api/route/", {"destination_id": "derzhprom"}).json()
    assert response["route"]["nodes"] == ["stop-cafe", "1-5", "1-4", "1-3", "stop-derzhprom"]
    assert response["vehicle"]["x"] == 808


@pytest.mark.parametrize("pause", [True, False])
def test_cancel_mid_street_and_replan(car, pause):
    user, vehicle = car
    client = Client()
    client.force_login(user)
    assert post(client, "/api/route/", {"destination_id": "cafe"}).status_code == 200
    vehicle.refresh_from_db()
    vehicle.x = 448
    vehicle.speed_kph = 22
    vehicle.battery_percent = 77
    vehicle.odometer_km = 4
    vehicle.save()
    if pause:
        assert post(client, "/api/control/", {"action": "pause"}).status_code == 200
    data = post(client, "/api/control/", {"action": "cancel"}).json()
    assert data["state"] == "parked" and data["speed_kph"] == 0
    assert not data["route"] and not data["destination_id"] and data["route_index"] == 0
    assert (data["x"], data["y"], data["battery_percent"], data["odometer_km"]) == (448, 190, 77, 4)
    trip = Trip.objects.get()
    assert trip.status == "cancelled" and trip.ended_at
    assert post(client, "/api/control/", {"action": "resume"}).status_code == 400
    assert post(client, "/api/control/", {"action": "cancel"}).status_code == 400
    onward = post(client, "/api/route/", {"destination_id": "cafe", "preview": True}).json()
    assert onward["route"]["distance_m"] == 360
    back = post(client, "/api/route/", {"destination_id": "derzhprom"}).json()
    assert back["route"]["distance_m"] == 30 and back["vehicle"]["route_index"] == 0


def test_stops_are_midblock_and_depart_forward():
    from drive.city import NODES, OFFSETS, POIS

    for place in POIS:
        start = place["node"]
        stop = NODES[start]
        assert (
            min(hypot(stop["x"] - NODES[k]["x"], stop["y"] - NODES[k]["y"]) for k in OFFSETS) >= 45
        )
        for dest in POIS:
            if dest == place:
                continue
            for heading in (90, 270):
                path = shortest_route(start, dest["node"], heading=heading)["nodes"]
                assert path[-1] == dest["node"]
                assert (NODES[path[1]]["x"] > stop["x"]) == (heading == 90)


def test_drive_to_pin_and_continue(car):
    user, vehicle = car
    browser = Client()
    browser.force_login(user)
    plan = {"destination_id": "pin-438-190"}
    assert (
        post(browser, "/api/route/", {**plan, "preview": True}).json()["route"]["distance_m"] == 20
    )
    data = post(browser, "/api/route/", plan).json()
    assert data["vehicle"]["signal"] is None
    device = Client(HTTP_X_DEVICE_KEY="test-device-key")
    path = f"/api/device/{vehicle.id}/"
    assert device.get(path + "state/").json()["next_point"]["x"] == 438
    sample = dict(
        sequence=1,
        x=438,
        y=190,
        step_m=20,
        speed_kph=0,
        heading_deg=90,
        battery_percent=81,
        energy_kwh=0.004,
    )
    assert post(device, path + "telemetry/", sample).status_code == 200
    assert post(browser, "/api/control/", {"action": "park"}).status_code == 200
    onward = post(browser, "/api/route/", {"destination_id": "pin-460-190"}).json()
    assert onward["route"]["nodes"] == ["pin-438-190", "pin-460-190"]
    assert onward["route"]["distance_m"] == 22


def test_vertical_pin_and_invalid_pins(car):
    from drive.city import NODES, route_from_position

    user, _ = car
    client = Client()
    client.force_login(user)
    for pin in ["pin-525-290", "pin-630-430"]:
        response = post(client, "/api/route/", {"destination_id": pin, "preview": True})
        assert response.status_code == 200
        assert response.json()["route"]["nodes"][-1] == pin
    for bad in ["pin-500-4000", "pin-150-155", "pin-x-10"]:
        assert post(client, "/api/route/", {"destination_id": bad}).status_code == 400
    route = route_from_position(110, 140, "pin-110-160", "fastest", 180)
    assert route["distance_m"] == 20
    assert route_from_position(110, 140, "pin-110-160", "fastest", 0)["nodes"][1] == "0-0"
    assert not any(k.startswith("pin-") for k in NODES)


@pytest.mark.django_db
def test_session_expires_after_thirty_minutes_even_while_polling(car, monkeypatch):
    from datetime import timedelta

    from django.contrib.sessions.models import Session
    from django.utils import timezone

    client = Client()
    credentials = {"username": "driver", "password": "local-test-password"}
    assert post(client, "/api/auth/login/", credentials).status_code == 200
    expiry = Session.objects.get().expire_date
    assert 1795 < (expiry - timezone.now()).total_seconds() <= 1800
    monkeypatch.setattr(timezone, "now", lambda: expiry - timedelta(seconds=1))
    assert client.get("/api/auth/me/").status_code == 200
    assert client.get("/api/vehicle/").status_code == 200
    assert Session.objects.get().expire_date == expiry
    monkeypatch.setattr(timezone, "now", lambda: expiry + timedelta(seconds=1))
    assert client.get("/api/vehicle/").status_code == 403
    assert client.get("/api/auth/me/").status_code == 403
    assert post(client, "/api/auth/login/", credentials).status_code == 200
    assert post(client, "/api/auth/logout/", {}).status_code == 200
    assert client.get("/api/auth/me/").status_code == 403
