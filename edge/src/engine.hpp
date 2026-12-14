#pragma once

#include <algorithm>
#include <cmath>
#include <stdexcept>
#include <string>

namespace voltcity {

struct Position { double x; double y; };
struct StepResult {
    Position position;
    double heading_deg;
    double speed_kph;
    double battery_percent;
    double step_m;
    double energy_kwh;
};

inline StepResult advance(Position current, Position target, double speed_kph,
                          double battery_percent, const std::string& mode, double dt_seconds, bool final_stop = true, bool turning = false) {
    const auto finite = [](double v) { return std::isfinite(v); };
    if (!finite(current.x) || !finite(current.y) || !finite(target.x) || !finite(target.y) ||
        !finite(speed_kph) || !finite(battery_percent) || !finite(dt_seconds) ||
        current.x < 0 || current.x > 1000 || target.x < 0 || target.x > 1000 ||
        current.y < 0 || current.y > 800 || target.y < 0 || target.y > 800 ||
        speed_kph < 0 || speed_kph > 80 || battery_percent < 0 || battery_percent > 100 ||
        dt_seconds <= 0 || dt_seconds > 10 ||
        (mode != "eco" && mode != "normal" && mode != "sport")) {
        throw std::invalid_argument("invalid vehicle step input");
    }
    const double dx = target.x - current.x;
    const double dy = target.y - current.y;
    const double remaining = std::hypot(dx, dy);
    if (remaining < 0.001 || battery_percent < 2) {
        return {current, 0, 0, battery_percent, 0, 0};
    }
    const double limit = mode == "eco" ? 38.0 : mode == "sport" ? 58.0 : 48.0;
    const double acceleration = mode == "sport" ? 11.0 : mode == "eco" ? 6.0 : 8.0;
    const double braking_limit = final_stop ? std::sqrt(2 * 3.0 * remaining) * 3.6 : limit;
    // Brake before the bend and hold 18 km/h through its entry.
    const double turn_limit = turning ? 3.6 * std::sqrt(25 + 4 * std::max(0.0, remaining - 16)) : limit;
    const double next_speed = std::min({limit, turn_limit, braking_limit, speed_kph + acceleration * dt_seconds});
    const double traveled = std::min({remaining, next_speed / 3.6 * dt_seconds, 30.0});
    current.x += dx / remaining * traveled;
    current.y += dy / remaining * traveled;
    const double rate = mode == "eco" ? 0.14 : mode == "sport" ? 0.20 : 0.16;
    const double energy = traveled / 1000.0 * rate;
    const double battery = std::max(0.0, battery_percent - energy / 75.0 * 100.0);
    double heading = std::atan2(dx, -dy) * 180.0 / 3.14159265358979323846;
    if (heading < 0) heading += 360.0;
    return {current, heading, final_stop && traveled >= remaining - 0.001 ? 0.0 : next_speed,
            battery, traveled, energy};
}

} // namespace voltcity
