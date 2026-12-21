"""Realistic household load profiles shared by historical seeding and the simulator."""
from __future__ import annotations

import random

STANDING_LOAD_W: dict[str, float] = {
    "kitchen": 112.0,   # refrigerator
    "living": 26.0,     # router + standby media
    "bedroom": 7.0,
    "bathroom": 6.0,
    "study": 12.0,      # router + standby
    "general": 9.0,
}


def standing_load(room_type: str, rng: random.Random) -> float:
    base = STANDING_LOAD_W.get(room_type, STANDING_LOAD_W["general"])
    return max(base * rng.uniform(0.9, 1.1), 3.0)


def occupied_load(room_type: str, hour: int, rng: random.Random) -> float:
    load = STANDING_LOAD_W.get(room_type, STANDING_LOAD_W["general"]) * rng.uniform(0.9, 1.15)
    if room_type == "living":
        load += 95 if (hour >= 17 or hour < 23) else 35
        if hour in (18, 19, 20, 21) and rng.random() < 0.7:
            load += rng.uniform(820, 1250)  # air conditioner
    elif room_type == "bedroom":
        if hour >= 22 or hour < 6:
            load += 55
            if rng.random() < 0.7:
                load += rng.uniform(650, 1000)  # air conditioner overnight
        else:
            load += rng.uniform(10, 40)
    elif room_type == "kitchen":
        if hour in (7, 8, 12, 13, 19, 20) and rng.random() < 0.8:
            load += rng.uniform(650, 1500)  # cooking appliances
        else:
            load += rng.uniform(5, 90)
    elif room_type == "bathroom":
        if hour in (6, 7, 21) and rng.random() < 0.65:
            load += rng.uniform(1500, 2100)  # water heater
        else:
            load += rng.uniform(5, 25)
    elif room_type == "study":
        load += rng.uniform(45, 135)  # computer + monitor
    else:
        load += rng.uniform(30, 160)
    return max(load, 5.0)


def forgotten_load_w(room_type: str, rng: random.Random) -> float:
    """Load left running in an empty room (iron, heater, hob, gaming PC, AC)."""
    if room_type == "kitchen":
        return rng.uniform(850, 1600)
    if room_type == "bathroom":
        return rng.uniform(1400, 2000)
    if room_type == "living":
        return rng.uniform(160, 480)
    if room_type == "study":
        return rng.uniform(180, 620)
    if room_type == "bedroom":
        return rng.uniform(150, 520)
    return rng.uniform(150, 600)


def residents_in_rooms_by_hour(hour: int, rooms: list, resident_count: int) -> dict[int, list[int]]:
    """Deterministic daily routine used for historical attribution seeding.

    Returns {room_id: [resident_index, ...]}. Residents share rooms at night and
    in the evening, which produces genuinely shared attribution records.
    """
    by_type: dict[str, list] = {}
    for room in rooms:
        by_type.setdefault(room.room_type, []).append(room)
    living = (by_type.get("living") or rooms)[0]
    bedroom = (by_type.get("bedroom") or by_type.get("living") or rooms)[0]
    kitchen = (by_type.get("kitchen") or [living])[0]
    study = (by_type.get("study") or [living])[0]
    bathroom = (by_type.get("bathroom") or [])[0] if by_type.get("bathroom") else None

    placement: dict[int, list[int]] = {}
    residents = list(range(resident_count))

    def add(room, idxs):
        if room is None:
            return
        bucket = placement.setdefault(room.id, [])
        for i in idxs:
            if i not in bucket:
                bucket.append(i)

    if 22 <= hour or hour < 6:
        add(bedroom, residents)
    elif hour in (6, 7):
        # Morning: first resident in the bathroom (geyser), others in the kitchen.
        if bathroom is not None and residents:
            add(bathroom, [0])
        add(kitchen, residents[1:] if len(residents) > 1 else residents)
        if len(residents) == 1:
            add(kitchen, [0])
    elif hour in (8,):
        add(kitchen, residents)
    elif 9 <= hour <= 12:
        if residents:
            add(study, [0])
            add(living, residents[1:])
    elif hour in (13,):
        add(kitchen, residents)
    elif 14 <= hour <= 16:
        if residents:
            add(study, [0])
            add(living, residents[1:])
    elif 17 <= hour <= 21:
        add(living, residents)
        if hour in (19, 20):
            add(kitchen, residents)
        if hour == 21 and bathroom is not None and residents:
            add(bathroom, [residents[-1]])
    return placement
