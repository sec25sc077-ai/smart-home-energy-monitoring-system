#!/usr/bin/env python3
"""Publish synthetic hardware-format MQTT messages for a registered room node.

Use this to demonstrate the real MQTT path without ESP32 hardware:
  1. Register (or pick) a household + room + room_node device in the host console.
  2. Start an MQTT broker (e.g. mosquitto, or a free cloud broker).
  3. Enable MQTT on the backend (MQTT_ENABLED=true, MQTT_BROKER_URL=...) OR run
     iot/gateway/gateway.py, which forwards MQTT to the REST ingestion endpoints.
  4. Run:
       pip install paho-mqtt
       python iot/simulation/simulate_mqtt.py --broker 127.0.0.1 \
           --household-id 1 --room-id 6 \
           --device-id ESP32-HH1-ROOM6 --sensor-id PZEM-HH1-ROOM6 \
           --wearable-id AARAV-01 --interval 5

Messages published:
  home/<hh>/room/<room>/energy      every tick
  home/<hh>/room/<room>/occupancy   {"state":"motion"} every tick (the backend applies its timeout)
  home/<hh>/room/<room>/ble         every tick when --wearable-id is provided
  home/<hh>/device/<device>/status  online heartbeat (retained)

NOTE: Messages sent through MQTT are stored by the backend as source="hardware",
not as DEMO DATA, because they arrive on the hardware path. Use this script only
with a dedicated test household/room so real dashboards are not confused.
For labelled DEMO DATA, use the built-in Simulation Mode (host console) instead.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import random
import signal
import time
from datetime import datetime, timezone

import paho.mqtt.client as mqtt


def iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def main() -> int:
    parser = argparse.ArgumentParser(description="Publish synthetic hardware-format MQTT readings")
    parser.add_argument("--broker", default=os.getenv("MQTT_BROKER", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.getenv("MQTT_PORT", "1883")))
    parser.add_argument("--username", default=os.getenv("MQTT_USERNAME", ""))
    parser.add_argument("--password", default=os.getenv("MQTT_PASSWORD", ""))
    parser.add_argument("--prefix", default=os.getenv("MQTT_TOPIC_PREFIX", "home"))
    parser.add_argument("--household-id", type=int, required=True)
    parser.add_argument("--room-id", type=int, required=True)
    parser.add_argument("--device-id", required=True)
    parser.add_argument("--sensor-id", default="")
    parser.add_argument("--wearable-id", default="", help="Wearable ID to advertise (without WW- prefix)")
    parser.add_argument("--interval", type=float, default=5.0)
    parser.add_argument("--base-power", type=float, default=180.0)
    parser.add_argument("--spike-every", type=int, default=0, help="Every N ticks add a 600 W spike (0 = never)")
    parser.add_argument("--ticks", type=int, default=0, help="Stop after N ticks (0 = run until Ctrl+C)")
    args = parser.parse_args()

    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"wattwise-sim-{args.device_id}")
    if args.username:
        client.username_pw_set(args.username, args.password)

    energy_topic = f"{args.prefix}/{args.household_id}/room/{args.room_id}/energy"
    occupancy_topic = f"{args.prefix}/{args.household_id}/room/{args.room_id}/occupancy"
    ble_topic = f"{args.prefix}/{args.household_id}/room/{args.room_id}/ble"
    status_topic = f"{args.prefix}/{args.household_id}/device/{args.device_id}/status"

    running = True

    def stop(*_args):  # noqa: ANN001
        nonlocal running
        running = False

    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)

    client.connect(args.broker, args.port, keepalive=60)
    client.will_set(status_topic, json.dumps({"status": "offline"}), qos=1, retain=True)
    client.loop_start()
    client.publish(status_topic, json.dumps({"status": "online"}), qos=1, retain=True)
    print(f"Publishing to {args.broker}:{args.port} — energy topic {energy_topic} (Ctrl+C to stop)")

    tick = 0
    total_kwh = round(random.uniform(10.0, 40.0), 3)
    try:
        while running:
            tick += 1
            interval = args.interval
            base = args.base_power * (0.9 + 0.35 * abs(math.sin(tick / 9.0)))
            power = base + random.uniform(-18, 18)
            if args.spike_every > 0 and tick % args.spike_every == 0:
                power += 600
            power = max(power, 5.0)
            voltage = random.uniform(226.0, 236.0)
            current = power / voltage
            delta_kwh = power * interval / 3_600_000.0
            total_kwh += delta_kwh

            client.publish(
                energy_topic,
                json.dumps(
                    {
                        "device_id": args.device_id,
                        "sensor_id": args.sensor_id,
                        "ts": iso_now(),
                        "voltage": round(voltage, 1),
                        "current": round(current, 3),
                        "power": round(power, 1),
                        "energy_kwh": round(delta_kwh, 6),
                        "total_kwh": round(total_kwh, 4),
                        "frequency": round(random.uniform(49.8, 50.2), 2),
                        "power_factor": round(random.uniform(0.86, 0.98), 2),
                    }
                ),
                qos=1,
            )
            if tick % 2 == 1:
                client.publish(occupancy_topic, json.dumps({"device_id": args.device_id, "state": "motion", "ts": iso_now()}), qos=1)
            if args.wearable_id:
                client.publish(ble_topic, json.dumps({"wearable_id": args.wearable_id, "rssi": random.randint(-72, -48), "ts": iso_now()}), qos=1)
            if tick % 6 == 0:
                client.publish(status_topic, json.dumps({"status": "online", "ts": iso_now()}), qos=1, retain=True)
            print(f"tick {tick}: power={power:.0f} W energy_delta={delta_kwh * 1000:.2f} Wh")
            if args.ticks and tick >= args.ticks:
                break
            time.sleep(interval)
    finally:
        client.publish(status_topic, json.dumps({"status": "offline"}), qos=1, retain=True)
        time.sleep(0.3)
        client.loop_stop()
        client.disconnect()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
