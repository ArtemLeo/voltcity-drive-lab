"""Poll the Python API and submit deterministic C++ vehicle simulation samples."""

import argparse
import json
import os
import subprocess
import time
import urllib.error
import urllib.request

VEHICLE_ID = "d0000000-0000-4000-8000-000000000001"


def api_request(base_url: str, path: str, key: str, data: dict | None = None) -> dict:
    body = json.dumps(data).encode() if data is not None else None
    request = urllib.request.Request(
        f"{base_url.rstrip('/')}/api/device/{VEHICLE_ID}/{path}/",
        data=body,
        headers={"X-Device-Key": key, "Content-Type": "application/json"},
        method="POST" if data is not None else "GET",
    )
    with urllib.request.urlopen(request, timeout=5) as response:
        return json.load(response)


def step(engine: str, car: dict, target: dict, interval: float) -> dict:
    light = car.get("signal")
    braking = light is not None and light["stop"]
    if braking:
        target = light
    result = subprocess.run(
        [
            engine,
            str(car["x"]),
            str(car["y"]),
            str(target["x"]),
            str(target["y"]),
            str(car["speed_kph"]),
            str(car["battery_percent"]),
            car["mode"],
            str(interval),
            str(int(braking or car["route_index"] == len(car["route"]) - 1)),
            str(int(target.get("turning", False))),
        ],
        check=True,
        capture_output=True,
        text=True,
        timeout=5,
    )
    data = json.loads(result.stdout)
    return {
        name: data[name]
        for name in (
            "x",
            "y",
            "heading_deg",
            "speed_kph",
            "battery_percent",
            "step_m",
            "energy_kwh",
        )
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the local VoltCity vehicle simulator")
    parser.add_argument("--base-url", default="http://127.0.0.1:8000")
    parser.add_argument("--engine", default="edge/build/voltcity-sim-step")
    parser.add_argument("--interval", type=float, default=0.5)
    parser.add_argument("--steps", type=int, default=0, help="0 runs until interrupted")
    args = parser.parse_args()
    key = os.environ.get("DEMO_DEVICE_KEY")
    if not key:
        parser.error("DEMO_DEVICE_KEY is required")
    if not 0 < args.interval <= 10:
        parser.error("--interval must be between 0 and 10 seconds")
    completed = 0
    print("VoltCity vehicle simulator connected. Press Ctrl+C to stop.", flush=True)
    try:
        while args.steps == 0 or completed < args.steps:
            started = time.monotonic()
            delay = args.interval
            try:
                state = api_request(args.base_url, "state", key)
                car, target = state["vehicle"], state["next_point"]
                if car["state"] != "driving" or target is None:
                    time.sleep(args.interval)
                    completed += 1
                    continue
                # Keep polling the independent signal clock while stopped.
                if car.get("signal") and car["signal"]["hold"]:
                    time.sleep(min(args.interval, 0.5))
                    completed += 1
                    continue
                payload = step(args.engine, car, target, args.interval)
                payload["sequence"] = car["last_sequence"] + 1
                api_request(args.base_url, "telemetry", key, payload)
                if payload["speed_kph"] > 0:
                    delay = min(delay, payload["step_m"] * 3.6 / payload["speed_kph"])
                completed += 1
                print(
                    f"seq={payload['sequence']} speed={payload['speed_kph']:.0f} km/h "
                    f"battery={payload['battery_percent']:.1f}%",
                    flush=True,
                )
            except (urllib.error.URLError, subprocess.SubprocessError, ValueError) as error:
                print(f"Simulator retrying: {error}", flush=True)
            time.sleep(max(0, delay - (time.monotonic() - started)))
    except KeyboardInterrupt:
        print("Simulator stopped.")


if __name__ == "__main__":
    main()
