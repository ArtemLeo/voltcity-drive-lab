<div align="center">

# VoltCity Drive Lab

### Offline electric vehicle navigation and driving simulator

[![Python](https://img.shields.io/badge/Python-3.14-3776AB?style=for-the-badge&logo=python&logoColor=white)](https://www.python.org/)
[![Django](https://img.shields.io/badge/Django-5.2-092E20?style=for-the-badge&logo=django&logoColor=white)](https://www.djangoproject.com/)
[![Angular](https://img.shields.io/badge/Angular-22-DD0031?style=for-the-badge&logo=angular&logoColor=white)](https://angular.dev/)
[![C++](https://img.shields.io/badge/C++-20-00599C?style=for-the-badge&logo=cplusplus&logoColor=white)](https://isocpp.org/)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?style=for-the-badge&logo=docker&logoColor=white)](https://www.docker.com/)
[![License](https://img.shields.io/badge/License-MIT-green?style=for-the-badge)](LICENSE)
[![CI](https://img.shields.io/github/actions/workflow/status/ArtemLeo/voltcity-drive-lab/ci.yml?branch=main&label=CI&style=for-the-badge)](https://github.com/ArtemLeo/voltcity-drive-lab/actions/workflows/ci.yml)

<p><b>Plan a route through a fictional city, then watch an electric car drive it.</b></p>

[Overview](#overview) • [Features](#features) • [Architecture](#architecture) • [Quick Start](#quick-start) • [Development](#development)

</div>

---

## Overview

VoltCity Drive Lab is a local portfolio project that brings route planning, vehicle simulation, and a live cockpit into one application. Its offline map borrows landmark names from Kharkiv, but the street network, distances, signals, and vehicle data are simulated. It uses no map subscription, external data feed, or real vehicle connection.

![voltcity-drive-lab-dashboard-glossy.png](docs/images/voltcity-drive-lab-dashboard-glossy.png)

## Features

- Plan fastest or energy efficient routes to named places or pins on open roads.
- Watch the car follow the route with two-way streets, timed traffic lights, and live telemetry.
- Pause, resume, or cancel a trip; park after arrival and explore map and camera views.
- Compare estimated travel time, energy use, and battery level at arrival.

![voltcity-drive-lab-mobile-glossy.png](docs/images/voltcity-drive-lab-mobile-glossy.png)

## Architecture

| Component | Technology | Role |
| :--- | :--- | :--- |
| `backend/` | Python 3.14, Django, DRF, SQLite | City graph, routing, trip state, authenticated API |
| `edge/` | C++20, Python bridge | Deterministic vehicle steps and telemetry exchange |
| `frontend/` | Angular 22, TypeScript, Three.js | Cockpit, map, and 3D driving scene |

```mermaid
flowchart LR
  UI[Angular cockpit and SVG map] -->|session and CSRF| API[Django REST API]
  API --> DB[(SQLite demo database)]
  BR[Python bridge] -->|device key and state request| API
  BR -->|vehicle step| CPP[C++20 motion engine]
  CPP -->|position, speed, energy| BR
  BR -->|ordered telemetry| API
```

Python owns the synthetic 7 × 7 road graph, route planning, trip history, and energy estimates. C++ calculates deterministic vehicle steps without HTTP or database access. Angular renders state received from the API. Docker Compose runs all three components and keeps SQLite data in a named volume.

Browser commands use a session cookie and CSRF token. The bridge uses a separate device key, stored as a hash in Django. Commands and telemetry use database transactions; telemetry requires the next sequence number, accepts identical retries, and rejects conflicting ones. Each vehicle can have one active trip. The API rejects movement while parked or paused, movement away from the route, and a mismatch between reported distance and coordinates.

The stylized Kharkiv map uses fictional streets and pixel coordinates, with one SVG unit representing one simulated meter. The GPS indicator does not request device location. This local demo has no real road, vehicle, tracking, or emergency integrations, and no production deployment controls such as TLS termination, rate limiting, or database backups. See [security](SECURITY.md) for its scope.

## Quick Start

Requires Docker with Compose and a running Docker Engine or Docker Desktop. Clone the repository and create your local environment file:

```bash
git clone https://github.com/ArtemLeo/voltcity-drive-lab.git
cd voltcity-drive-lab
cp .env.example .env
```

Open `.env` and replace these three placeholder values with your own secrets:

| Variable | What to set |
| :--- | :--- |
| `DJANGO_SECRET_KEY` | A long random string for Django sessions |
| `DEMO_PASSWORD` | The password for the `demo` login |
| `DEMO_DEVICE_KEY` | A different long random string for simulator telemetry |

For example, `openssl rand -hex 32` generates a suitable random value for each key. Keep `.env` private; it is ignored by Git. The supplied `compose.yaml` and Dockerfiles already contain the service configuration, so no YAML file needs to be created or edited for a local run.

Start the application:

```bash
docker compose up --build -d
docker compose ps
```

Open [http://localhost:5173](http://localhost:5173) and sign in as `demo` with `DEMO_PASSWORD`. The session lasts 30 minutes from sign-in. Reloading the dashboard restores the session without extending it. Sign out to return to the login screen immediately. Choose a destination or place a pin, preview the route, and start the autopilot. If a service does not start, inspect it with `docker compose logs --tail=100 backend edge frontend`.

Stop the services with `docker compose down`. This keeps the demo database in a Docker volume, so a later `docker compose up` retains your trips. If you delete the local folder and clone again, GitHub restores the code and image, but not your private `.env` or the local database volume. Create `.env` again before starting the new clone.

## Development

For a local run without Docker, install Python 3.14, [uv](https://docs.astral.sh/uv/), Node 24, npm, CMake, and a C++20 compiler. Load `.env`, then prepare each component:

```bash
set -a; . ./.env; set +a
uv sync --frozen
uv run python backend/manage.py migrate
uv run python backend/manage.py seed_demo
cmake -S edge -B edge/build && cmake --build edge/build
npm --prefix frontend ci
```

Run Django, Angular, and the bridge in separate terminals from the repository root. Load `.env` in each terminal first:

```bash
uv run python backend/manage.py runserver 127.0.0.1:8000
npm --prefix frontend start
python3 edge/bridge.py --engine edge/build/voltcity-sim-step
```

GitHub Actions runs the Python tests and lint checks, the C++ tests, and Angular formatting, type checks, and build. The project is released under the [MIT License](LICENSE).
