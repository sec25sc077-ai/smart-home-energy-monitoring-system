/*
 * WattWise Smart Home Energy Monitoring — Main EB Meter Node (ESP32 + PZEM-004T v3)
 * --------------------------------------------------------------------------------
 * Publishes main-meter readings to MQTT:
 *   home/<HOUSEHOLD_ID>/main/energy        (JSON energy reading, every PUBLISH_INTERVAL_MS)
 *   home/<HOUSEHOLD_ID>/device/<DEVICE_ID>/status  (online / offline via MQTT LWT, retained)
 *
 * The backend must have a registered `main_meter` device with DEVICE_ID in the
 * household (Host Console -> IoT Device Management) and MQTT_ENABLED=true, or an
 * edge gateway subscribed to the broker (see iot/gateway/gateway.py).
 *
 * Libraries (Arduino Library Manager):
 *   - PubSubClient (Nick O'Leary)
 *   - ArduinoJson (Benoit Blanchon, v7)
 *   - PZEM004Tv30 (Mandar1jn)  — PZEM-004T v3.0 over UART
 *
 * WIRING / SAFETY — READ BEFORE POWERING ON
 *   - The PZEM-004T v3 is a mains-rated module with its own isolated CT clamp.
 *     Never connect mains voltage to ESP32 GPIO pins.
 *   - Mount the PZEM and CT clamp inside an insulated enclosure; installation of
 *     mains wiring must be done by a qualified electrician.
 *   - ESP32 UART2: GPIO16 <- PZEM TX, GPIO17 -> PZEM RX, plus 5V and GND from a
 *     properly rated 5V supply (common ground with ESP32). Use a level shifter or
 *     divider on the PZEM TX line if your board is strict about 3.3V logic.
 *   - Set the PZEM address if you use more than one PZEM on the same UART.
 */
#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <PZEM004Tv30.h>

// ─────────────── Configure these values ───────────────
static const char *WIFI_SSID = "YOUR_WIFI_SSID";
static const char *WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

static const char *MQTT_HOST = "192.168.1.10";   // broker host/IP
static const uint16_t MQTT_PORT = 1883;          // 8883 for TLS (needs WiFiClientSecure)
static const char *MQTT_USER = "";               // leave empty if broker allows anonymous
static const char *MQTT_PASS = "";

static const char *TOPIC_PREFIX = "home";
static const long HOUSEHOLD_ID = 1;              // household id shown in the Host Console
static const char *DEVICE_ID = "ESP32-MAIN-01";  // registered main_meter device id
static const char *SENSOR_ID = "PZEM-MAIN-01";   // main_meter sensor id (informational)

static const uint32_t PUBLISH_INTERVAL_MS = 5000;
// ───────────────────────────────────────────────────────

// PZEM serial: UART2 on ESP32 (RX=16, TX=17 by default for this sketch)
#define PZEM_RX_PIN 16
#define PZEM_TX_PIN 17

PZEM004Tv30 pzem(Serial2, PZEM_RX_PIN, PZEM_TX_PIN);
WiFiClient net;
PubSubClient mqtt(net);

char topicEnergy[128];
char topicStatus[160];
float lastTotalKwh = -1.0f;
uint32_t lastPublish = 0;

void buildTopics() {
  snprintf(topicEnergy, sizeof(topicEnergy), "%s/%ld/main/energy", TOPIC_PREFIX, HOUSEHOLD_ID);
  snprintf(topicStatus, sizeof(topicStatus), "%s/%ld/device/%s/status", TOPIC_PREFIX, HOUSEHOLD_ID, DEVICE_ID);
}

void publishStatus(const char *status) {
  StaticJsonDocument<96> doc;
  doc["status"] = status;
  char buf[96];
  serializeJson(doc, buf, sizeof(buf));
  // Retained so the backend/late subscribers see the last known state.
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
    String clientId = String("wattwise-main-") + DEVICE_ID;
    // LWT: brokers publish this automatically if the ESP32 drops off.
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
  float total = pzem.energy();     // cumulative kWh reported by the PZEM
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
  doc["energy_kwh"] = deltaKwh;     // energy since the previous publish
  doc["total_kwh"] = total;
  if (!isnan(freq)) doc["frequency"] = freq;
  if (!isnan(pf)) doc["power_factor"] = pf;

  char buf[256];
  size_t n = serializeJson(doc, buf, sizeof(buf));
  bool published = mqtt.publish(topicEnergy, buf, n > 0);
  Serial.printf("[publish] %s -> %s\n", published ? "ok" : "FAILED", buf);
}

void setup() {
  Serial.begin(115200);
  delay(300);
  buildTopics();
  connectWifi();
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setBufferSize(512);
  mqtt.setKeepAlive(30);
  connectMqtt();
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) connectWifi();
  if (!mqtt.connected()) connectMqtt();
  mqtt.loop();

  uint32_t now = millis();
  if (now - lastPublish >= PUBLISH_INTERVAL_MS) {
    lastPublish = now;
    publishEnergy();
  }
  delay(20);
}
