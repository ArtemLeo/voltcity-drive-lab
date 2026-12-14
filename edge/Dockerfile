FROM python:3.14-slim-bookworm AS build
RUN apt-get update && apt-get install -y --no-install-recommends cmake g++ make \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY edge ./edge
RUN cmake -S edge -B edge/build && cmake --build edge/build

FROM python:3.14-slim-bookworm
WORKDIR /app
COPY --from=build /app/edge/build/voltcity-sim-step ./edge/voltcity-sim-step
COPY edge/bridge.py ./edge/bridge.py
CMD ["python", "/app/edge/bridge.py", "--base-url", "http://backend:8000", "--engine", "/app/edge/voltcity-sim-step"]
