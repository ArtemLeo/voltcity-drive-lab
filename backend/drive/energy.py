"""Local EV route estimate, independent of paid APIs or services."""

CAPACITY_KWH = 75.0
MODE_KWH_PER_KM = {"eco": 0.14, "normal": 0.16, "sport": 0.20}


def estimate(distance_m: float, eta_seconds: float, battery_percent: float, mode: str) -> dict:
    rate = MODE_KWH_PER_KM[mode]
    energy = distance_m / 1000 * rate + eta_seconds / 3600 * 0.4
    arrival_soc = max(0.0, battery_percent - energy / CAPACITY_KWH * 100)
    return {
        "distance_m": round(distance_m),
        "energy_kwh": round(energy, 3),
        "arrival_soc": round(arrival_soc, 1),
        "remaining_range_km": round(arrival_soc / 100 * CAPACITY_KWH / rate, 1),
        "eta_seconds": round(eta_seconds),
    }
