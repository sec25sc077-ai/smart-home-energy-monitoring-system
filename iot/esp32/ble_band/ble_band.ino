/*
 * WattWise Smart Home Energy Monitoring — Development BLE Band / Tag
 * ------------------------------------------------------------------
 * This is a simple ESP32 (or ESP32-C3) firmware that acts as a passive BLE
 * wearable for the prototype: it advertises the name  WW-<BAND_ID> .  Room
 * nodes scan for names starting with "WW-" and publish the part after the
 * prefix as the wearable_id, e.g. band "WW-AARAV-01" -> wearable_id "AARAV-01".
 *
 * In the host console (Registered Residents -> Edit) assign the SAME
 * wearable_id (without the "WW-" prefix) to the resident, e.g. AARAV-01.
 *
 * COMMERCIAL BLE BANDS: most retail BLE bands/tags advertise a fixed MAC address
 * or a proprietary name. They still work with the prototype: capture their
 * advertised name or MAC with a BLE scanner, then map it in the room node
 * firmware (BAND_NAME_PREFIX or a MAC lookup table) to the resident's
 * wearable_id. No firmware change is required on the backend.
 *
 * Boards: "ESP32 Dev Module" or "ESP32C3 Dev Module" (Arduino IDE).
 * Power: a small LiPo with a charger module, or a coin cell dev board.
 */
#include <BLEDevice.h>
#include <BLEUtils.h>
#include <BLEServer.h>
#include <BLEAdvertising.h>

// ─────────────── Configure this band ───────────────
static const char *BAND_ID = "AARAV-01";     // wearable_id used in the backend
static const char *DEVICE_NAME = "WW-Band";  // cosmetic BLE device name
// ───────────────────────────────────────────────────

BLEAdvertising *advertising = nullptr;

void setup() {
  Serial.begin(115200);
  delay(200);
  String advertisedName = String("WW-") + BAND_ID; // room nodes look for the WW- prefix
  BLEDevice::init(DEVICE_NAME);
  advertising = BLEDevice::getAdvertising();

  BLEAdvertisementData advData;
  advData.setName(advertisedName.c_str());
  advData.setFlags(0x06); // LE General Discoverable, BR/EDR not supported
  advertising->setAdvertisementData(advData);

  BLEAdvertisementData scanResponse;
  scanResponse.setName(advertisedName.c_str());
  advertising->setScanResponseData(scanResponse);
  // 100 ms interval; active room-node scans receive this packet every few seconds.
  advertising->setMinInterval(160);   // 0.625 ms units -> 100 ms
  advertising->setMaxInterval(160);
  advertising->start();

  Serial.printf("BLE band advertising as %s\n", advertisedName.c_str());
}

void loop() {
  // Restart advertising if it ever stops (some BLE stacks stop after a disconnect).
  if (advertising != nullptr) {
    advertising->start();
  }
  delay(5000);
}
