// The dongle's protocol, with nothing of the ESP32 in it.
//
// Everything the phone and the K-line can observe is decided here: how a DS2 frame is put together
// from GATT writes, what a purge means, how received bytes are numbered. main.c only moves bytes
// between this file and the hardware. That split is what lets TUNER's own transport be run against
// this exact code on a desk (scripts/verify-ble-transport.mjs, through dongle_core.wasm) instead of
// against a model of it.
//
// The wire format is written down in dongle/PROTOCOL.md. No allocation, no locking: the caller
// serialises every call (main.c holds one mutex around them).

#ifndef DONGLE_CORE_H
#define DONGLE_CORE_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define DGL_PROTOCOL_VERSION 1

// A DS2 frame says its own length in one byte, so no frame is longer than this.
#define DGL_FRAME_MAX 255

// [type][epoch][seq] in front of every notification.
#define DGL_NOTIFY_HEADER 3
#define DGL_NOTIFY_MAX 253

// The smallest ATT MTU, and so the only one that may be assumed before the exchange has happened.
#define DGL_ATT_MTU_DEFAULT 23

#define DGL_INFO_LENGTH 7

// Phone -> dongle, the first byte of a GATT write.
enum {
    DGL_OP_LINE = 0x01,        // [op][epoch][baud u32 LE]  set the rate, purge, answer LINE_OK
    DGL_OP_PURGE = 0x02,       // [op][epoch]               forget everything received so far
    DGL_OP_FRAME = 0x10,       // [op][total][bytes...]     the start of a frame of `total` bytes
    DGL_OP_FRAME_MORE = 0x11,  // [op][offset][bytes...]    the rest of it, in order
};

// Dongle -> phone, the first byte of a notification.
enum {
    DGL_EV_RX = 0x81,          // [ev][epoch][seq][bytes...]  what the K-line carried, echo included
    DGL_EV_LINE_ERROR = 0x82,  // [ev][epoch][seq][bits]
    DGL_EV_LINE_OK = 0x83,     // [ev][epoch][seq][baud u32 LE]
    DGL_EV_REJECT = 0x84,      // [ev][epoch][seq][reason]    a write that was not carried out
};

// DGL_EV_LINE_ERROR bits.
enum {
    DGL_LINE_BREAK = 0x01,
    DGL_LINE_FRAMING = 0x02,
    DGL_LINE_PARITY = 0x04,
    DGL_LINE_OVERRUN = 0x08,
};

// DGL_EV_REJECT reasons.
enum {
    DGL_REJECT_MALFORMED = 1,
    DGL_REJECT_OUT_OF_ORDER = 2,  // a fragment that does not continue the frame being assembled
    DGL_REJECT_LINE_BUSY = 3,     // the previous frame is still going out
    DGL_REJECT_BAUD = 4,          // a rate this hardware is not specified for
    DGL_REJECT_UNKNOWN_OP = 5,
};

typedef struct {
    // Change the UART's rate in place. Always 8E1. Discards what the UART holds.
    void (*line_config)(void *ctx, uint32_t baud);
    // Discard received bytes the UART still holds.
    void (*line_flush)(void *ctx);
    // Put one whole frame on the K-line, without a gap. False if the transmitter is still busy, and
    // then nothing of it may have been sent.
    bool (*line_send)(void *ctx, const uint8_t *bytes, size_t length);
    // Hand one notification to the radio. False if it has no room now; it is offered again later.
    bool (*notify)(void *ctx, const uint8_t *bytes, size_t length);
} dgl_port_t;

// Room for more than a second of a 9600 baud line while the radio cannot send.
#define DGL_OUT_BYTES 4096

typedef struct {
    const dgl_port_t *port;
    void *ctx;

    bool linked;
    uint16_t att_mtu;
    uint32_t baud;
    uint8_t epoch;
    uint8_t seq;

    uint8_t frame[DGL_FRAME_MAX];
    uint16_t frame_total;  // 0 = no frame is being assembled
    uint16_t frame_have;

    // Notifications waiting for the radio, each as [length][bytes].
    uint8_t out[DGL_OUT_BYTES];
    uint16_t out_head;
    uint16_t out_used;
} dgl_core_t;

void dgl_init(dgl_core_t *core, const dgl_port_t *port, void *ctx);

// The link is up AND encrypted with an accepted bond. Nothing is received or sent before this.
void dgl_link_up(dgl_core_t *core, uint16_t att_mtu);
void dgl_link_mtu(dgl_core_t *core, uint16_t att_mtu);
void dgl_link_down(dgl_core_t *core);

void dgl_gatt_write(dgl_core_t *core, const uint8_t *bytes, size_t length);
void dgl_line_rx(dgl_core_t *core, const uint8_t *bytes, size_t length);
void dgl_line_error(dgl_core_t *core, uint8_t bits);

// Offer the radio what is waiting. Call it whenever the radio may have room again.
// True if nothing is left.
bool dgl_pump(dgl_core_t *core);

// What the INFO characteristic reads as: [protocol][major][minor][patch][att_mtu u16 LE][frame max].
void dgl_info(const dgl_core_t *core, const uint8_t firmware[3], uint8_t out[DGL_INFO_LENGTH]);

// True for the rates the K-line driver is specified for. 125000 is deliberately not one of them.
bool dgl_baud_supported(uint32_t baud);

#endif
