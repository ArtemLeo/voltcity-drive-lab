#include <cassert>
#include <cmath>
#include <stdexcept>
#include "engine.hpp"

int main() {
    const voltcity::Position start{240, 590}, target{370, 590};
    const auto moving = voltcity::advance(start, target, 0, 82, "normal", 2);
    assert(moving.position.x > start.x && moving.position.y == start.y);
    assert(moving.heading_deg == 90);
    assert(moving.step_m <= 30 && moving.speed_kph > 0);
    assert(moving.battery_percent < 82 && moving.energy_kwh > 0);
    const auto arrived = voltcity::advance({369, 590}, target, 10, 82, "normal", 2);
    assert(arrived.position.x == target.x && arrived.speed_kph == 0);
    const auto through = voltcity::advance({369,590}, target, 48, 82, "normal", 0.5, false);
    assert(through.speed_kph == 48 && through.position.x == target.x);
    const auto bend = voltcity::advance({356,590}, target, 24, 82, "normal", 0.5, false, true);
    assert(bend.speed_kph == 18);
    const auto empty = voltcity::advance(start, target, 0, 1, "normal", 2);
    assert(empty.step_m == 0);
    bool rejected = false;
    try { voltcity::advance(start, target, 0, 82, "normal", -1); }
    catch (const std::invalid_argument&) { rejected = true; }
    assert(rejected);
}
