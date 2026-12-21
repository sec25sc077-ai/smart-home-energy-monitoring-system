/*
 * WattWise Smart Home Energy Monitoring — Room Node (ESP32 + PZEM-004T + PIR + BLE receiver)
 * -------------------------------------------------------------------------------------------
 * Publishes to MQTT:
 *   home/<HOUSEHOLD_ID>/room/<ROOM_ID>/energy     JSON energy reading every PUBLISH_INTERVAL_MS
 *   home/<HOUSEHOLD_ID>/room/<ROOM_ID>/occupancy  {"state":"motion"} when the PIR detects movement
 *   home/<HOUSEHOLD_ID>/room/<ROOM_ID>/ble        {"wearable_id":"WW-XXXX","rssi":-63} when a band is seen
 *   home/<HOUSEHOLD_ID>/device/<DEVICE_ID>/status {"status":"online"|"offline"} retained + LWT
 *
 * The device, room and household must already exist in the backend
 * (Host Console -> Rooms & Sensors / IoT Device Management). The backend's
 * occupancy state machine applies the configured timeout to PIR motion and BLE
 * sightings; the node only reports observations. BLE RSSI gives an approximate
 * room only — never claim centimetre accuracy.
 *
 * Libraries (Arduino Library Manager):
 *   - PubSubClient (Nick O'Leary)
 *   - ArduinoJson (Benoit Blanchon, v7)
 *   - PZEM004Tv30 (Mandar1jn)
 *   - ESP32 BLE Arduino (bundled with the ESP32 board package in Arduino IDE)
 *
 * WIRING (ESP32 DevKit v1 style board)
 *   PZEM-004T v3 UART : GPIO16 (RX2) <- PZEM TX, GPIO17 (TX2) -> PZEM RX, 5V, GND
 *   PIR sensor (HC-SR501): VCC -> 5V (or 3V3 if your module supports it), GND -> GND,
 *                          OUT -> GPIO27 (input). Adjust potentiometers for ~10-20 s hold.
 *   BLE               : built-in radio, no wiring.
 *
 * SAFETY: mains wiring and the PZEM/CT clamp must be installed by a qualified
 * electrician in an insulated enclosure. Never connect mains to ESP32 pins.
 */
#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <PZEM004Tv30.h>
#include <BLEDevice.h>
#include <BLEScan.h>
#include <BLEAdvertisedDevice.h>

// ─────────────── Configure these values ───────────────
static const char *WIFI_SSID = "YOUR_WIFI_SSID";
static const char *WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

static const char *MQTT_HOST = "192.168.1.10";
static const uint16_t MQTT_PORT = 1883;
static const char *MQTT_USER = "";
static const char *MQTT_PASS = "";

static const char *TOPIC_PREFIX = "home";
static const long HOUSEHOLD_ID = 1;
static const long ROOM_ID = 6;                   // room id shown in the Host Console
static const char *DEVICE_ID = "ESP32-HH1-ROOM6"; // registered room_node device id
static const char *SENSOR_ID = "PZEM-HH1-ROOM6";

static const uint32_t PUBLISH_INTERVAL_MS = 5000;
static const uint32_t BLE_SCAN_SECONDS = 2;       // scan duration each cycle
static const uint32_t BLE_SCAN_EVERY_MS = 6000;   // how often to scan
static const char *BAND_NAME_PREFIX = "WW-";      // wearable adverts start with WW-<WEARABLE_ID>
// ───────────────────────────────────────────────────────

#define PZEM_RX_PIN 16
#define PZEM_TX_PIN 17
#define PIR_PIN 27

PZEM004Tv30 pzem(Serial2, PZEM_RX_PIN, PZEM_TX_PIN);
WiFiClient net;
PubSubClient mqtt(net);
BLEScan *bleScan = nullptr;

char topicEnergy[128];
char topicOccupancy[128];
char topicBle[128];
char topicStatus[160];

float lastTotalKwh = -1.0f;
uint32_t lastPublish = 0;
uint32_t lastBleScan = 0;
int lastPirState = LOW;
volatile bool pirMotionSeen = false;

void IRAM_ATTR onPirRising() { pirMotionSeen = true; }

class BandCallbacks : public BLEAdvertisedDeviceCallbacks {
  void onResult(BLEAdvertisedDevice device) override {
    if (!device.haveName()) return;
    String name = device.getName().c_str();
    if (!name.startsWith(BAND_NAME_PREFIX)) return;
    String wearableId = name.substring(strlen(BAND_NAME_PREFIX)); // backend stores ID without prefix
    if (wearableId.isEmpty()) return;

    StaticJsonDocument<160> doc;
    doc["wearable_id"] = wearableId;
    doc["rssi"] = device.getRSSI();
    char buf[160];
    serializeJson(doc, buf, sizeof(buf));
    if (mqtt.connected()) mqtt.publish(topicBle, buf);
    Serial.printf("[ble] %s rssi=%d\n", buf, device.getRSSI());
  }
};

void buildTopics() {
  snprintf(topicEnergy, sizeof(topicEnergy), "%s/%ld/room/%ld/energy", TOPIC_PREFIX, HOUSEHOLD_ID, ROOM_ID);
  snprintf(topicOccupancy, sizeof(topicOccupancy), "%s/%ld/room/%ld/occupancy", TOPIC_PREFIX, HOUSEHOLD_ID, ROOM_ID);
  snprintf(topicBle, sizeof(topicBle), "%s/%ld/room/%ld/ble", TOPIC_PREFIX, HOUSEHOLD_ID, ROOM_ID);
  snprintf(topicStatus, sizeof(topicStatus), "%s/%ld/device/%s/status", TOPIC_PREFIX, HOUSEHOLD_ID, DEVICE_ID);
}

void publishStatus(const char *status) {
  char buf[96];
  snprintf(buf, sizeof(buf), "{\"status\":\"%s\"}", status);
  mqtt.publish(topicStatus, buf, true);
}

void connectWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("[wifi] connecting");
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.print("\n[wifi] connected, IP ");
  Serial.println(WiFi.localIP());
}

void connectMqtt() {
  while (!mqtt.connected()) {
    String clientId = String("wattwise-room-") + DEVICE_ID;
    bool ok = mqtt.connect(clientId.c_str(), MQTT_USER, MQTT_PASS, topicStatus, 1, true, "{\"status\":\"offline\"}");
    if (ok) {
      Serial.println("[mqtt] connected");
      publishStatus("online");
    } else {
      Serial.printf("[mqtt] connect failed rc=%d, retrying in 3s\n", mqtt.state());
      delay(3000);
      connectWifi();
    }
  }
}

void publishEnergy() {
  float voltage = pzem.voltage();
  float current = pzem.current();
  float power = pzem.power();
  float total = pzem.energy();
  float freq = pzem.frequency();
  float pf = pzem.powerFactor();

  if (isnan(voltage) || isnan(power) || isnan(total)) {
    Serial.println("[pzem] no valid reading — check UART wiring and CT clamp");
    return;
  }
  if (lastTotalKwh < 0 || total < lastTotalKwh) lastTotalKwh = total;
  float deltaKwh = total - lastTotalKwh;
  if (deltaKwh < 0) deltaKwh = 0;
  lastTotalKwh = total;

  StaticJsonDocument<256> doc;
  doc["device_id"] = DEVICE_ID;
  doc["sensor_id"] = SENSOR_ID;
  doc["voltage"] = voltage;
  doc["current"] = current;
  doc["power"] = power;
  doc["energy_kwh"] = deltaKwh;
  doc["total_kwh"] = total;
  if (!isnan(freq)) doc["frequency"] = freq;
  if (!isnan(pf)) doc["power_factor"] = pf;

  char buf[256];
  serializeJson(doc, buf, sizeof(buf));
  bool published = mqtt.publish(topicEnergy, buf);
  Serial.printf("[energy] %s -> %s\n", published ? "ok" : "FAILED", buf);
}

void publishMotion() {
  if (!mqtt.connected()) return;
  // The backend treats "motion" as activity and extends occupancy for the timeout.
  mqtt.publish(topicOccupancy, "{\"state\":\"motion\"}");
  Serial.println("[pir] motion published");
}

void scanBands() {
  if (!mqtt.connected() || bleScan == nullptr) return;
  BLEScanResults *results = bleScan->start(BLE_SCAN_SECONDS, false);
  Serial.printf("[ble] scan done, %d device(s) seen\n", results ? results->getCount() : 0);
  bleScan->clearResults();
}

void setup() {
  Serial.begin(115200);
  delay(300);
  pinMode(PIR_PIN, INPUT);
  attachInterrupt(digitalPinToInterrupt(PIR_PIN), onPirRising, RISING);

  buildTopics();
  connectWifi();
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setBufferSize(512);
  mqtt.setKeepAlive(30);
  connectMqtt();

  BLEDevice::init(""); // observer role: do not advertise this node
  bleScan = BLEDevice::getScan();
  bleScan->setAdvertisedDeviceCallbacks(new BandCallbacks(), false);
  bleScan->setActiveScan(true);       // active scan returns scan-response names
  bleScan->setInterval(100);
  bleScan->setWindow(80);

  // Publish an initial status so dashboards see the node as online immediately.
  if (mqtt.connected()) publishStatus("online");
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) connectWifi();
  if (!mqtt.connected()) connectMqtt();
  mqtt.loop();

  if (pirMotionSeen) {
    pirMotionSeen = false;
    publishMotion();
  }

  uint32_t now = millis();
  if (now - lastPublish >= PUBLISH_INTERVAL_MS) {
    lastPublish = now;
    publishEnergy();
  }
  if (now - lastBleScan >= BLE_SCAN_EVERY_MS) {
    lastBleScan = now;
    scanBands();
  }
  delay(20);
}
