"""Original synthetic city graph used by routing and the offline map."""

import re
from hashlib import sha256
from heapq import heappop, heappush
from math import hypot

WIDTH = 1000
HEIGHT = 800
ROWS = 7
COLS = 7
X0 = 110
Y0 = 90
DX = 130
DY = 100

STREET_NAMES = [
    "North Quay",
    "Elm Street",
    "Market Street",
    "Central Boulevard",
    "Garden Street",
    "South Street",
    "Harbor Road",
]
AVENUE_NAMES = [
    "West Avenue",
    "Birch Avenue",
    "Civic Avenue",
    "Park Avenue",
    "Museum Avenue",
    "East Avenue",
    "Coast Avenue",
]


def node_id(row: int, col: int) -> str:
    return f"{row}-{col}"


NODES = {
    node_id(row, col): {"id": node_id(row, col), "x": X0 + col * DX, "y": Y0 + row * DY}
    for row in range(ROWS)
    for col in range(COLS)
}

# Stable phase offsets keep all clients and simulator workers on the same clock.
GREEN = 10
AMBER = 2
RED = 10
COLORS = ["green"] * GREEN + ["amber"] * AMBER + ["red"] * RED + ["amber"] * AMBER
CYCLE = len(COLORS)
HALF_CYCLE = CYCLE // 2
OFFSETS = {key: sha256(key.encode()).digest()[0] % CYCLE for key in NODES}


def light_phase(node_id: str, horizontal: bool, second: int) -> int:
    return (second + OFFSETS[node_id] + (HALF_CYCLE if horizontal else 0)) % CYCLE


CLOSED_PAIRS = {
    frozenset((node_id(2, 3), node_id(2, 4))),
    frozenset((node_id(3, 4), node_id(4, 4))),
}

ROADS = []
for row in range(ROWS):
    for col in range(COLS):
        current = node_id(row, col)
        for next_row, next_col, name, length in (
            (row, col + 1, STREET_NAMES[row], DX),
            (row + 1, col, AVENUE_NAMES[col], DY),
        ):
            if next_row >= ROWS or next_col >= COLS:
                continue
            following = node_id(next_row, next_col)
            arterial = row == 3 or col == 3
            ROADS.append(
                {
                    "from": current,
                    "to": following,
                    "name": name,
                    "length_m": length,
                    "speed_kph": 50 if arterial else 35,
                    "traffic": 1.45 if arterial and 2 <= col <= 4 else 1.0,
                    "closed": frozenset((current, following)) in CLOSED_PAIRS,
                }
            )

# Approximate positions in the offline demo, not geographic coordinates.
POIS = [
    {
        "id": "park",
        "name": "Central Park",
        "kind": "park",
        "node": "0-4",
        "address": "81 Sumska St",
    },
    {
        "id": "derzhprom",
        "name": "Derzhprom",
        "kind": "culture",
        "node": "1-2",
        "address": "5 Svobody Square",
    },
    {
        "id": "cafe",
        "name": "Buffet Pizza",
        "label": "Buffet",
        "kind": "food",
        "node": "1-5",
        "address": "41 Sumska St",
    },
    {
        "id": "zoo",
        "name": "Kharkiv Zoo",
        "label": "Zoo",
        "kind": "park",
        "node": "2-1",
        "address": "35 Sumska St",
    },
    {
        "id": "university",
        "name": "University Metro",
        "label": "University",
        "kind": "metro",
        "node": "2-4",
        "address": "Svobody Square \u00b7 Sumska St",
    },
    {
        "id": "garden",
        "name": "Shevchenko Garden",
        "kind": "park",
        "node": "3-3",
        "address": "Sumska St",
        "label": "Shevchenko Garden",
    },
    {
        "id": "opera",
        "name": "Kharkiv Opera House",
        "label": "Opera House",
        "kind": "culture",
        "node": "4-4",
        "address": "25 Sumska St",
    },
    {
        "id": "market",
        "name": "Central Market",
        "kind": "shopping",
        "node": "4-1",
        "address": "33 Rizdviana St",
    },
    {
        "id": "station",
        "name": "Kharkiv Railway Station",
        "label": "Railway Station",
        "kind": "rail",
        "node": "5-1",
        "address": "1 Pryvokzalnyi Square",
    },
    {
        "id": "museum",
        "name": "Kharkiv History Museum",
        "label": "History Museum",
        "kind": "culture",
        "node": "5-3",
        "address": "5 Universytetska St",
    },
    {
        "id": "square",
        "name": "Constitution Square",
        "kind": "culture",
        "node": "6-4",
        "address": "Konstytutsii Square",
        "label": "Constitution Sq.",
    },
]
# Keep full blocks for rendering. Split open streets at their routing stops.
ROUTING_ROADS = []
places_by_corner = {place["node"]: place for place in POIS}
for road in ROADS:
    place = places_by_corner.get(road["from"])
    a, b = NODES[road["from"]], NODES[road["to"]]
    if road["closed"] or not place or a["y"] != b["y"]:
        ROUTING_ROADS.append(road)
        continue
    key = "stop-" + place["id"]
    length = [48, 65, 80][(a["x"] // DX + a["y"] // DY) % 3]
    NODES[key] = {"id": key, "x": a["x"] + length, "y": a["y"]}
    place["node"] = key
    ROUTING_ROADS.extend(
        [
            {**road, "to": key, "length_m": length},
            {**road, "from": key, "length_m": DX - length},
        ]
    )

POI_BY_ID = {poi["id"]: poi for poi in POIS}


ORIGIN = NODES[POI_BY_ID["derzhprom"]["node"]]


def city_payload() -> dict:
    return {
        "name": "Kharkiv",
        "synthetic": True,
        "width": WIDTH,
        "height": HEIGHT,
        "nodes": list(NODES.values()),
        "lights": {"colors": COLORS, "offsets": OFFSETS},
        "roads": ROADS,
        "places": POIS,
    }


def nearest_node(x: float, y: float) -> str:
    return min(NODES, key=lambda key: hypot(NODES[key]["x"] - x, NODES[key]["y"] - y))


def road_segment(x: float, y: float, roads: list) -> dict | None:
    for road in roads:
        if road["closed"]:
            continue
        a, b = NODES[road["from"]], NODES[road["to"]]
        if a["x"] <= x <= b["x"] and a["y"] <= y <= b["y"]:
            return road
    return None


def point(key: str) -> dict:
    if key in NODES:
        return NODES[key]
    match = re.fullmatch(r"pin-([0-9]{1,3})-([0-9]{1,3})", key)
    if match:
        x, y = map(int, match.groups())
        if road_segment(x, y, ROADS):
            return {"id": key, "x": x, "y": y}
    raise ValueError("Pick a point on an open road.")


def split_at(nodes, roads, key, x, y):
    """Insert a stop only in the current request's graph."""
    for road in roads:
        a, b = nodes[road["from"]], nodes[road["to"]]
        if road["closed"] or not (a["x"] <= x <= b["x"] and a["y"] <= y <= b["y"]):
            continue
        for end in (a, b):
            if hypot(end["x"] - x, end["y"] - y) < 1e-5:
                return end["id"]
        length = hypot(x - a["x"], y - a["y"])
        nodes[key] = {"id": key, "x": x, "y": y}
        roads.remove(road)
        roads.extend(
            [
                {**road, "to": key, "length_m": length},
                {**road, "from": key, "length_m": road["length_m"] - length},
            ]
        )
        return key
    raise ValueError("Point outside road network")


def neighbors(current: str, roads=ROUTING_ROADS):
    for road in roads:
        if road["closed"]:
            continue
        if road["from"] == current:
            yield road["to"], road
        elif road["to"] == current:
            yield road["from"], road


def shortest_route(
    start: str,
    goal: str,
    preference: str = "fastest",
    heading: float | None = None,
    *,
    nodes=NODES,
    edges=ROUTING_ROADS,
) -> dict:
    if start not in nodes or goal not in nodes:
        raise ValueError("Unknown road node")
    if preference not in {"fastest", "efficient"}:
        raise ValueError("Unknown route preference")

    queue = [(0.0, start)]
    best = {start: 0.0}
    previous = {}
    while queue:
        cost, current = heappop(queue)
        if cost != best[current]:
            continue
        if current == goal:
            break
        for neighbor, road in neighbors(current, edges):
            # Leave the curb forward. A reverse trip goes around the block.
            if current == start and start.startswith(("stop-", "pin-")):
                axis = "x" if heading in (90, 270) else "y"
                if nodes[neighbor][axis] != nodes[start][axis] and heading in (0, 90, 180, 270):
                    if (nodes[neighbor][axis] > nodes[start][axis]) != (heading in (90, 180)):
                        continue
            edge_cost = (
                road["length_m"] * road["traffic"] / (road["speed_kph"] / 3.6)
                if preference == "fastest"
                else road["length_m"] * (1.12 if road["speed_kph"] == 50 else 1.0)
            )
            candidate = cost + edge_cost
            if candidate < best.get(neighbor, float("inf")):
                best[neighbor] = candidate
                previous[neighbor] = (current, road)
                heappush(queue, (candidate, neighbor))
    if goal not in best:
        raise ValueError("Destination cannot be reached")

    path = [goal]
    roads = []
    while path[-1] != start:
        parent, road = previous[path[-1]]
        roads.append(road)
        path.append(parent)
    path.reverse()
    roads.reverse()
    distance = sum(road["length_m"] for road in roads)
    eta = sum(road["length_m"] * road["traffic"] / (road["speed_kph"] / 3.6) for road in roads)
    return {
        "nodes": path,
        "distance_m": distance,
        "eta_seconds": round(eta),
        "preference": preference,
    }


def route_from_position(
    x: float, y: float, goal: str, preference: str, heading: float | None = None
) -> dict:
    nodes, edges = NODES.copy(), ROUTING_ROADS.copy()
    if goal.startswith("pin-"):
        target = point(goal)
        goal = split_at(nodes, edges, goal, target["x"], target["y"])
    key = f"pin-{int(x)}-{int(y)}" if int(x) == x and int(y) == y else "partial"
    start = split_at(nodes, edges, key, x, y)
    route = shortest_route(start, goal, preference, heading, nodes=nodes, edges=edges)
    if start == "partial" or (start.startswith("pin-") and heading is None and start != goal):
        route["nodes"].pop(0)
    route["distance_m"] = round(route["distance_m"], 2)
    return route
