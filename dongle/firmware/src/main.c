// TSUNAGI's BLE K-line dongle: the ESP32-C3 around dongle_core.
//
// Three things run here. NimBLE's host task delivers GATT writes and connection events. line_task
// waits on the UART. app_main's loop looks after the button, the LED, the pairing window and going to
// sleep. All of them reach the protocol core through one mutex, and the core decides everything that
// can be observed from outside (see dongle_core.h).
//
// The dongle never sends anything to the car by itself. When the phone goes away the K-line goes quiet,
// and the DME ends the session the way it does when a cable is pulled.

#include <string.h>

#include "driver/gpio.h"
#include "driver/uart.h"
#include "esp_err.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "esp_sleep.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "host/ble_gap.h"
#include "host/ble_hs.h"
#include "host/util/util.h"
#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include "nvs_flash.h"
#include "services/gap/ble_svc_gap.h"
#include "services/gatt/ble_svc_gatt.h"

#include "dongle_core.h"

static const char *TAG = "dongle";
static const uint8_t FIRMWARE[3] = {0, 1, 0};

// ---- the board (dongle/README.md has the wiring) -----------------------------------------------------

#define PIN_K_TX GPIO_NUM_3    // XIAO D1 -> L9637D TX
#define PIN_K_RX GPIO_NUM_4    // XIAO D2 <- L9637D RX
#define PIN_BUTTON GPIO_NUM_5  // XIAO D3, to GND, 10 k to 3.3 V. One of the pins that can end a deep sleep.
#define PIN_LED GPIO_NUM_6     // XIAO D4, through 1 k to the LED

#define LINE_UART UART_NUM_1
#define LINE_RX_BUFFER 1024
#define LINE_TX_BUFFER 512  // more than one whole frame, so handing one over never waits

#define PAIRING_HOLD_MS 3000
#define FORGET_HOLD_MS 10000
#define PAIRING_WINDOW_MS 60000
#define UNPAIRED_LINK_MS 60000             // a connection that has not proven itself by then is closed
#define IDLE_SLEEP_MS (30 * 60 * 1000)     // OBD pin 16 is live with the ignition off

// ---- shared state ---------------------------------------------------------------------------------------

static SemaphoreHandle_t core_lock;
static dgl_core_t core;
static QueueHandle_t line_events;

static uint16_t notify_handle;
static uint8_t own_addr_type;
static volatile uint16_t conn = BLE_HS_CONN_HANDLE_NONE;
static volatile bool trusted;  // the link is encrypted with a bond this dongle accepts
static volatile int64_t pairing_until;
static volatile int64_t connected_at;
static volatile int64_t last_used;

static int64_t now_ms(void) { return esp_timer_get_time() / 1000; }
static bool pairing_open(void) { return now_ms() < pairing_until; }

// The stack's own gate, asked before it makes any key. At level 1 it answers a pairing request with "not
// supported"; at 0 it goes by the settings in radio_init. Neither touches a phone that is already paired:
// that one comes back with the key it has and never asks to pair.
static void gate_pairing(void) { ble_hs_cfg.sm_sec_lvl = pairing_open() ? 0 : 1; }

static void lock(void) { xSemaphoreTake(core_lock, portMAX_DELAY); }
static void unlock(void) { xSemaphoreGive(core_lock); }

// ---- the K-line -------------------------------------------------------------------------------------------

// How many bytes to gather before waking up, when the line does not go quiet first: 20 ms of them. A
// response then crosses the radio while the rest of it is still being received.
static void line_threshold(uint32_t baud) {
    const int bytes = (int)(baud / 11 / 50);
    ESP_ERROR_CHECK(uart_set_rx_full_threshold(LINE_UART, bytes > 100 ? 100 : bytes));
}

static void port_line_flush(void *ctx) {
    (void)ctx;
    uart_flush_input(LINE_UART);
    xQueueReset(line_events);
}

static void port_line_config(void *ctx, uint32_t baud) {
    ESP_ERROR_CHECK(uart_set_baudrate(LINE_UART, baud));
    line_threshold(baud);
    port_line_flush(ctx);
}

static bool port_line_send(void *ctx, const uint8_t *bytes, size_t length) {
    (void)ctx;
    if (uart_wait_tx_done(LINE_UART, 0) != ESP_OK) return false;
    return uart_write_bytes(LINE_UART, bytes, length) == (int)length;
}

static bool port_notify(void *ctx, const uint8_t *bytes, size_t length) {
    (void)ctx;
    struct os_mbuf *om = ble_hs_mbuf_from_flat(bytes, length);
    if (om == NULL) return false;
    const int rc = ble_gatts_notify_custom(conn, notify_handle, om);
    // Out of buffers is the one failure that waiting repairs. Any other means the link is ending, and
    // holding on to the packet would only block the ones behind it.
    return rc != BLE_HS_ENOMEM;
}

static const dgl_port_t PORT = {
    .line_config = port_line_config,
    .line_flush = port_line_flush,
    .line_send = port_line_send,
    .notify = port_notify,
};

static void line_init(void) {
    const uart_config_t config = {
        .baud_rate = 9600,
        .data_bits = UART_DATA_8_BITS,
        .parity = UART_PARITY_EVEN,
        .stop_bits = UART_STOP_BITS_1,
        .flow_ctrl = UART_HW_FLOWCTRL_DISABLE,
        .source_clk = UART_SCLK_DEFAULT,
    };
    ESP_ERROR_CHECK(uart_driver_install(LINE_UART, LINE_RX_BUFFER, LINE_TX_BUFFER, 32, &line_events, 0));
    ESP_ERROR_CHECK(uart_param_config(LINE_UART, &config));
    ESP_ERROR_CHECK(uart_set_pin(LINE_UART, PIN_K_TX, PIN_K_RX, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE));
    ESP_ERROR_CHECK(uart_set_rx_timeout(LINE_UART, 3));  // quiet for three characters: hand over what there is
    line_threshold(9600);
}

static void line_task(void *arg) {
    (void)arg;
    uint8_t bytes[128];
    uart_event_t event;
    for (;;) {
        // Taken off the queue only under the lock. A purge empties the queue under the same lock, so
        // what is still there afterwards happened after it, faults included.
        xQueuePeek(line_events, &event, portMAX_DELAY);
        lock();
        if (xQueueReceive(line_events, &event, 0) != pdTRUE) {
            unlock();
            continue;
        }
        uint8_t fault = 0;
        switch (event.type) {
            case UART_BREAK: fault = DGL_LINE_BREAK; break;
            case UART_FRAME_ERR: fault = DGL_LINE_FRAMING; break;
            case UART_PARITY_ERR: fault = DGL_LINE_PARITY; break;
            case UART_FIFO_OVF:
            case UART_BUFFER_FULL: fault = DGL_LINE_OVERRUN; break;
            default: break;
        }
        int got;
        while ((got = uart_read_bytes(LINE_UART, bytes, sizeof bytes, 0)) > 0) dgl_line_rx(&core, bytes, got);
        if (fault == DGL_LINE_OVERRUN) port_line_flush(NULL);
        if (fault != 0) dgl_line_error(&core, fault);
        dgl_pump(&core);
        unlock();
    }
}

// ---- GATT ---------------------------------------------------------------------------------------------------

// 85d1xxxx-f759-4003-9a3b-e64849f4d2a4, last byte first. src/lib/dme-link/bleDongle.ts has the same four,
// and verify:ble-transport compares them.
static const ble_uuid128_t SERVICE_UUID =
    BLE_UUID128_INIT(0xa4, 0xd2, 0xf4, 0x49, 0x48, 0xe6, 0x3b, 0x9a, 0x03, 0x40, 0x59, 0xf7, 0x00, 0x00, 0xd1, 0x85);
static const ble_uuid128_t WRITE_UUID =
    BLE_UUID128_INIT(0xa4, 0xd2, 0xf4, 0x49, 0x48, 0xe6, 0x3b, 0x9a, 0x03, 0x40, 0x59, 0xf7, 0x01, 0x00, 0xd1, 0x85);
static const ble_uuid128_t NOTIFY_UUID =
    BLE_UUID128_INIT(0xa4, 0xd2, 0xf4, 0x49, 0x48, 0xe6, 0x3b, 0x9a, 0x03, 0x40, 0x59, 0xf7, 0x02, 0x00, 0xd1, 0x85);
static const ble_uuid128_t INFO_UUID =
    BLE_UUID128_INIT(0xa4, 0xd2, 0xf4, 0x49, 0x48, 0xe6, 0x3b, 0x9a, 0x03, 0x40, 0x59, 0xf7, 0x03, 0x00, 0xd1, 0x85);

static int on_write(uint16_t c, uint16_t attr, struct ble_gatt_access_ctxt *ctxt, void *arg) {
    (void)attr;
    (void)arg;
    if (!trusted || c != conn) return BLE_ATT_ERR_INSUFFICIENT_AUTHOR;
    uint8_t bytes[DGL_FRAME_MAX + 2];
    uint16_t length = 0;
    if (ble_hs_mbuf_to_flat(ctxt->om, bytes, sizeof bytes, &length) != 0) return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
    last_used = now_ms();
    lock();
    dgl_gatt_write(&core, bytes, length);
    dgl_pump(&core);
    unlock();
    return 0;
}

static int on_info(uint16_t c, uint16_t attr, struct ble_gatt_access_ctxt *ctxt, void *arg) {
    (void)attr;
    (void)arg;
    if (!trusted || c != conn) return BLE_ATT_ERR_INSUFFICIENT_AUTHOR;
    uint8_t info[DGL_INFO_LENGTH];
    lock();
    dgl_link_mtu(&core, ble_att_mtu(c));
    dgl_info(&core, FIRMWARE, info);
    unlock();
    return os_mbuf_append(ctxt->om, info, sizeof info) == 0 ? 0 : BLE_ATT_ERR_INSUFFICIENT_RES;
}

static int on_notify_access(uint16_t c, uint16_t attr, struct ble_gatt_access_ctxt *ctxt, void *arg) {
    (void)c;
    (void)attr;
    (void)ctxt;
    (void)arg;
    return BLE_ATT_ERR_READ_NOT_PERMITTED;
}

static const struct ble_gatt_svc_def SERVICES[] = {
    {
        .type = BLE_GATT_SVC_TYPE_PRIMARY,
        .uuid = &SERVICE_UUID.u,
        .characteristics =
            (struct ble_gatt_chr_def[]){
                // With response only. Written without one, a packet the stack has no buffer for is dropped
                // in silence, and it could be the middle of a telegram.
                {.uuid = &WRITE_UUID.u, .access_cb = on_write, .flags = BLE_GATT_CHR_F_WRITE | BLE_GATT_CHR_F_WRITE_ENC},
                {.uuid = &NOTIFY_UUID.u, .access_cb = on_notify_access, .val_handle = &notify_handle, .flags = BLE_GATT_CHR_F_NOTIFY},
                {.uuid = &INFO_UUID.u, .access_cb = on_info, .flags = BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_READ_ENC},
                {0},
            },
    },
    {0},
};

// ---- connection ----------------------------------------------------------------------------------------------

static void advertise(bool fast);

static void drop_link(void) {
    trusted = false;
    lock();
    dgl_link_down(&core);
    unlock();
}

// The interval Apple asks for at its shortest, no skipped events, and a supervision timeout that both the
// old (2..6 s) and the new (6..18 s) edition of its guidelines allow.
static void ask_for_a_fast_link(uint16_t c) {
    const struct ble_gap_upd_params params = {
        .itvl_min = BLE_GAP_CONN_ITVL_MS(15),
        .itvl_max = BLE_GAP_CONN_ITVL_MS(15),
        .latency = 0,
        .supervision_timeout = BLE_GAP_SUPERVISION_TIMEOUT_MS(6000),
    };
    const int rc = ble_gap_update_params(c, &params);
    if (rc != 0) ESP_LOGW(TAG, "connection parameters not asked for: %d", rc);
}

static int on_gap(struct ble_gap_event *event, void *arg) {
    (void)arg;
    struct ble_gap_conn_desc desc;
    switch (event->type) {
        case BLE_GAP_EVENT_CONNECT:
            if (event->connect.status != 0) {
                advertise(true);
                return 0;
            }
            conn = event->connect.conn_handle;
            connected_at = now_ms();
            trusted = false;
            return 0;

        case BLE_GAP_EVENT_DISCONNECT:
            ESP_LOGI(TAG, "disconnected: 0x%x", event->disconnect.reason);
            conn = BLE_HS_CONN_HANDLE_NONE;
            drop_link();
            last_used = now_ms();
            advertise(true);
            return 0;

        case BLE_GAP_EVENT_ENC_CHANGE:
            if (event->enc_change.status != 0) {
                ESP_LOGW(TAG, "not encrypted: %d", event->enc_change.status);
                return 0;
            }
            if (ble_gap_conn_find(event->enc_change.conn_handle, &desc) != 0) return 0;
            if (!desc.sec_state.encrypted || !desc.sec_state.bonded) {
                ble_gap_terminate(event->enc_change.conn_handle, BLE_ERR_AUTH_FAIL);
                return 0;
            }
            trusted = true;
            last_used = now_ms();
            lock();
            dgl_link_up(&core, ble_att_mtu(event->enc_change.conn_handle));
            unlock();
            ask_for_a_fast_link(event->enc_change.conn_handle);
            ESP_LOGI(TAG, "link up");
            return 0;

        case BLE_GAP_EVENT_PARING_COMPLETE:
            // One phone per press. This also arrives when a paired phone merely comes back, and closing the
            // minute is right then too: that phone has the only connection there is.
            if (event->pairing_complete.status == 0) pairing_until = 0;
            return 0;

        case BLE_GAP_EVENT_REPEAT_PAIRING:
            // A phone that has forgotten us. Only reached while the button's minute is open.
            if (ble_gap_conn_find(event->repeat_pairing.conn_handle, &desc) == 0) ble_store_util_delete_peer(&desc.peer_id_addr);
            return BLE_GAP_REPEAT_PAIRING_RETRY;

        case BLE_GAP_EVENT_MTU:
            lock();
            dgl_link_mtu(&core, event->mtu.value);
            unlock();
            return 0;

        case BLE_GAP_EVENT_ADV_COMPLETE:
            // Thirty seconds of the fast interval are over.
            if (conn == BLE_HS_CONN_HANDLE_NONE) advertise(false);
            return 0;

        default: return 0;
    }
}

static void advertise(bool fast) {
    struct ble_hs_adv_fields fields = {
        .flags = BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP,
        .uuids128 = &SERVICE_UUID,
        .num_uuids128 = 1,
        .uuids128_is_complete = 1,
    };
    const char *name = ble_svc_gap_device_name();
    struct ble_hs_adv_fields answer = {
        .name = (const uint8_t *)name,
        .name_len = strlen(name),
        .name_is_complete = 1,
    };
    // Both intervals are on Apple's list; 20 ms is what it wants for the first thirty seconds.
    const uint16_t interval = fast ? BLE_GAP_ADV_ITVL_MS(20) : (uint16_t)(1022.5 / 0.625);
    const struct ble_gap_adv_params params = {
        .conn_mode = BLE_GAP_CONN_MODE_UND,
        .disc_mode = BLE_GAP_DISC_MODE_GEN,
        .itvl_min = interval,
        .itvl_max = interval,
    };
    int rc = ble_gap_adv_set_fields(&fields);
    if (rc == 0) rc = ble_gap_adv_rsp_set_fields(&answer);
    if (rc == 0) rc = ble_gap_adv_start(own_addr_type, NULL, fast ? 30000 : BLE_HS_FOREVER, &params, on_gap, NULL);
    if (rc != 0 && rc != BLE_HS_EALREADY) ESP_LOGE(TAG, "not advertising: %d", rc);
}

static void on_sync(void) {
    ESP_ERROR_CHECK(ble_hs_util_ensure_addr(0) == 0 ? ESP_OK : ESP_FAIL);
    ESP_ERROR_CHECK(ble_hs_id_infer_auto(0, &own_addr_type) == 0 ? ESP_OK : ESP_FAIL);
    advertise(true);
}

static void host_task(void *arg) {
    (void)arg;
    nimble_port_run();
    nimble_port_freertos_deinit();
}

// Not in a public header; this is how every NimBLE example reaches it.
void ble_store_config_init(void);

static void radio_init(void) {
    ESP_ERROR_CHECK(nimble_port_init());

    ble_hs_cfg.sync_cb = on_sync;
    ble_hs_cfg.store_status_cb = ble_store_util_status_rr;
    // Neither a screen nor keys, so pairing is "just works". What protects it is the button: outside the
    // minute it opens, a new phone is turned away however it asks.
    ble_hs_cfg.sm_io_cap = BLE_SM_IO_CAP_NO_IO;
    ble_hs_cfg.sm_bonding = 1;
    ble_hs_cfg.sm_mitm = 0;
    ble_hs_cfg.sm_sc = 1;
    ble_hs_cfg.sm_sc_only = 1;
    gate_pairing();
    ble_hs_cfg.sm_our_key_dist = BLE_SM_PAIR_KEY_DIST_ENC | BLE_SM_PAIR_KEY_DIST_ID;
    ble_hs_cfg.sm_their_key_dist = BLE_SM_PAIR_KEY_DIST_ENC | BLE_SM_PAIR_KEY_DIST_ID;

    ble_svc_gap_init();
    ble_svc_gatt_init();
    ESP_ERROR_CHECK(ble_gatts_count_cfg(SERVICES) == 0 ? ESP_OK : ESP_FAIL);
    ESP_ERROR_CHECK(ble_gatts_add_svcs(SERVICES) == 0 ? ESP_OK : ESP_FAIL);

    uint8_t mac[6];
    char name[24];
    ESP_ERROR_CHECK(esp_read_mac(mac, ESP_MAC_BT));
    snprintf(name, sizeof name, "TUNER-BLE-%02X%02X", mac[4], mac[5]);
    ESP_ERROR_CHECK(ble_svc_gap_device_name_set(name) == 0 ? ESP_OK : ESP_FAIL);

    ble_store_config_init();
    nimble_port_freertos_init(host_task);
}

// ---- button, LED, sleep -----------------------------------------------------------------------------------------

static void pins_init(void) {
    const gpio_config_t button = {
        .pin_bit_mask = 1ULL << PIN_BUTTON,
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
    };
    const gpio_config_t led = {.pin_bit_mask = 1ULL << PIN_LED, .mode = GPIO_MODE_OUTPUT};
    ESP_ERROR_CHECK(gpio_config(&button));
    ESP_ERROR_CHECK(gpio_config(&led));
}

static bool led_wanted(int64_t t) {
    if (pairing_open()) return t % 200 < 100;  // quick: a new phone may pair
    if (trusted) return true;                  // steady: a phone is connected
    return t % 2000 < 40;                      // a blink every two seconds: waiting
}

static void forget_every_phone(void) {
    ble_addr_t peers[MYNEWT_VAL(BLE_STORE_MAX_BONDS)];
    int count = 0;
    if (ble_store_util_bonded_peers(peers, &count, MYNEWT_VAL(BLE_STORE_MAX_BONDS)) != 0) return;
    for (int i = 0; i < count; i++) ble_gap_unpair(&peers[i]);  // ends its connection too
    ESP_LOGI(TAG, "%d paired phone(s) forgotten", count);
}

static void sleep_until_button(void) {
    ESP_LOGI(TAG, "nobody for 30 minutes: asleep until the button");
    gpio_set_level(PIN_LED, 0);
    // The L9637D's own pull-up holds TX high once these pins let go, so the K-line stays released.
    ESP_ERROR_CHECK(esp_sleep_enable_gpio_wakeup_on_hp_periph_powerdown(1ULL << PIN_BUTTON, ESP_GPIO_WAKEUP_GPIO_LOW));
    esp_deep_sleep_start();
}

void app_main(void) {
    esp_err_t nvs = nvs_flash_init();
    if (nvs == ESP_ERR_NVS_NO_FREE_PAGES || nvs == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_ERROR_CHECK(nvs_flash_erase());
        nvs = nvs_flash_init();
    }
    ESP_ERROR_CHECK(nvs);

    core_lock = xSemaphoreCreateMutex();
    dgl_init(&core, &PORT, NULL);
    pins_init();
    line_init();
    xTaskCreate(line_task, "line", 4096, NULL, 10, NULL);
    last_used = now_ms();
    radio_init();

    int64_t pressed_at = 0;
    bool forgotten = false;
    for (;;) {
        const int64_t t = now_ms();

        if (gpio_get_level(PIN_BUTTON) == 0) {
            if (pressed_at == 0) pressed_at = t;
            if (t - pressed_at >= PAIRING_HOLD_MS && !pairing_open() && !forgotten) {
                pairing_until = t + PAIRING_WINDOW_MS;
                last_used = t;
                if (conn == BLE_HS_CONN_HANDLE_NONE) {
                    ble_gap_adv_stop();
                    advertise(true);
                }
            }
            if (t - pressed_at >= FORGET_HOLD_MS && !forgotten) {
                forgotten = true;
                pairing_until = 0;
                forget_every_phone();
            }
        } else {
            pressed_at = 0;
            forgotten = false;
        }

        gate_pairing();
        gpio_set_level(PIN_LED, led_wanted(t));

        if (conn != BLE_HS_CONN_HANDLE_NONE && !trusted && t - connected_at > UNPAIRED_LINK_MS) {
            ble_gap_terminate(conn, BLE_ERR_REM_USER_CONN_TERM);
            connected_at = t;
        }
        if (conn == BLE_HS_CONN_HANDLE_NONE && !pairing_open() && t - last_used > IDLE_SLEEP_MS) sleep_until_button();

        lock();
        const bool drained = dgl_pump(&core);
        unlock();
        vTaskDelay(pdMS_TO_TICKS(drained ? 20 : 5));
    }
}
