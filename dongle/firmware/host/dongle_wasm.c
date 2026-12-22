// The dongle's protocol core as a WebAssembly module, so that TUNER's transport can be run against the
// code that is flashed rather than against a description of it. Built by scripts/build-dongle-wasm.mjs,
// used by scripts/verify-ble-transport.mjs. Not part of the firmware.

#include "../lib/dongle_core/dongle_core.h"

#define HOST(name) __attribute__((import_module("host"), import_name(#name)))
#define EXPORT(name) __attribute__((export_name(#name)))

HOST(line_config) void host_line_config(uint32_t baud);
HOST(line_flush) void host_line_flush(void);
HOST(line_send) int host_line_send(const uint8_t *bytes, size_t length);
HOST(notify) int host_notify(const uint8_t *bytes, size_t length);

static void line_config(void *ctx, uint32_t baud) { (void)ctx; host_line_config(baud); }
static void line_flush(void *ctx) { (void)ctx; host_line_flush(); }
static bool line_send(void *ctx, const uint8_t *b, size_t n) { (void)ctx; return host_line_send(b, n) != 0; }
static bool notify(void *ctx, const uint8_t *b, size_t n) { (void)ctx; return host_notify(b, n) != 0; }

static const dgl_port_t PORT = {line_config, line_flush, line_send, notify};
static dgl_core_t core;
static uint8_t scratch[1024];

EXPORT(scratch) uint8_t *w_scratch(void) { return scratch; }
EXPORT(init) void w_init(void) { dgl_init(&core, &PORT, NULL); }
EXPORT(link_up) void w_link_up(uint32_t mtu) { dgl_link_up(&core, (uint16_t)mtu); }
EXPORT(link_mtu) void w_link_mtu(uint32_t mtu) { dgl_link_mtu(&core, (uint16_t)mtu); }
EXPORT(link_down) void w_link_down(void) { dgl_link_down(&core); }
EXPORT(gatt_write) void w_gatt_write(size_t n) { dgl_gatt_write(&core, scratch, n); }
EXPORT(line_rx) void w_line_rx(size_t n) { dgl_line_rx(&core, scratch, n); }
EXPORT(line_error) void w_line_error(uint32_t bits) { dgl_line_error(&core, (uint8_t)bits); }
EXPORT(pump) int w_pump(void) { return dgl_pump(&core); }
EXPORT(info) size_t w_info(void) {
    static const uint8_t firmware[3] = {0, 0, 0};
    dgl_info(&core, firmware, scratch);
    return DGL_INFO_LENGTH;
}
