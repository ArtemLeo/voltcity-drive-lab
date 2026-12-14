#include <iomanip>
#include <iostream>
#include <stdexcept>
#include <string>
#include "engine.hpp"

int main(int argc, char* argv[]) {
    if (argc != 10 && argc != 11) {
        std::cerr << "Usage: voltcity-sim-step X Y TARGET_X TARGET_Y SPEED_KPH BATTERY MODE DT_SECONDS FINAL_STOP [TURNING]\n";
        return 2;
    }
    try {
        const auto result = voltcity::advance(
            {std::stod(argv[1]), std::stod(argv[2])},
            {std::stod(argv[3]), std::stod(argv[4])},
            std::stod(argv[5]), std::stod(argv[6]), argv[7], std::stod(argv[8]), std::stoi(argv[9]) != 0,
            argc == 11 && std::stoi(argv[10]) != 0);
        std::cout << std::fixed << std::setprecision(8)
                  << "{\"x\":" << result.position.x << ",\"y\":" << result.position.y
                  << ",\"heading_deg\":" << result.heading_deg
                  << ",\"speed_kph\":" << result.speed_kph
                  << ",\"battery_percent\":" << result.battery_percent
                  << ",\"step_m\":" << result.step_m
                  << ",\"energy_kwh\":" << result.energy_kwh << "}\n";
    } catch (const std::exception& error) {
        std::cerr << "Vehicle simulator error: " << error.what() << '\n';
        return 2;
    }
}
