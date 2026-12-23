#include "dongle_core.h"

#include <string.h>

#define DEFAULT_BAUD 9600u

// The L9637D is specified to 50 kHz of toggling, which is 100 kbit/s. 9600 and 38400 are inside
// that. 125000 toggles at up to 62.5 kHz and is outside it, so it is refused here rather than
// allowed to work on one board and corrupt a flash write on the next.
bool dgl_baud_supported(uint32_t baud) { return baud == 9600u || baud == 38400u; }

static uint16_t notify_room(const dgl_core_t *core) {
    uint16_t room = (uint16_t)(core->att_mtu - 3);
    return room > DGL_NOTIFY_MAX ? DGL_NOTIFY_MAX : room;
}

static void out_put(dgl_core_t *core, uint8_t byte) {
    core->out[(core->out_head + core->out_used) % DGL_OUT_BYTES] = byte;
    core->out_used++;
}

// Queue one notification. The sequence number is spent even when there is no room for it: the phone
// then sees a gap and says bytes were lost, which is the truth. Dropping without a trace would hand
// the app a shorter response that looks like a slow one.
static void queue_event(dgl_core_t *core, uint8_t type, const uint8_t *body, size_t length) {
    const uint8_t seq = core->seq++;
    const size_t packet = DGL_NOTIFY_HEADER + length;
    if (core->out_used + 1 + packet > DGL_OUT_BYTES) return;
    out_put(core, (uint8_t)packet);
    out_put(core, type);
    out_put(core, core->epoch);
    out_put(core, seq);
    for (size_t i = 0; i < length; i++) out_put(core, body[i]);
}

static void reject(dgl_core_t *core, uint8_t reason) { queue_event(core, DGL_EV_REJECT, &reason, 1); }

static void drop_frame(dgl_core_t *core) {
    core->frame_total = 0;
    core->frame_have = 0;
}

// Everything received before this belongs to the old epoch. What is still queued for the radio is
// thrown away too: the phone would drop it by its epoch, so sending it only costs air time.
static void begin_epoch(dgl_core_t *core, uint8_t epoch) {
    core->epoch = epoch;
    core->seq = 0;
    core->out_head = 0;
    core->out_used = 0;
    drop_frame(core);
}

void dgl_init(dgl_core_t *core, const dgl_port_t *port, void *ctx) {
    memset(core, 0, sizeof *core);
    core->port = port;
    core->ctx = ctx;
    core->att_mtu = DGL_ATT_MTU_DEFAULT;
    core->baud = DEFAULT_BAUD;
}

void dgl_link_mtu(dgl_core_t *core, uint16_t att_mtu) {
    if (att_mtu >= DGL_ATT_MTU_DEFAULT) core->att_mtu = att_mtu;
}

void dgl_link_up(dgl_core_t *core, uint16_t att_mtu) {
    core->att_mtu = DGL_ATT_MTU_DEFAULT;
    dgl_link_mtu(core, att_mtu);
    begin_epoch(core, 0);
    core->linked = true;
}

// A frame that was half received is gone, and the line goes back to the rate a DME starts at.
// Nothing is sent on the phone's behalf: a dongle that kept a session alive on its own would keep
// commanding a car nobody is holding.
void dgl_link_down(dgl_core_t *core) {
    core->linked = false;
    core->att_mtu = DGL_ATT_MTU_DEFAULT;
    begin_epoch(core, 0);
    if (core->baud != DEFAULT_BAUD) {
        core->baud = DEFAULT_BAUD;
        core->port->line_config(core->ctx, DEFAULT_BAUD);
    }
}

static void op_line(dgl_core_t *core, const uint8_t *bytes, size_t length) {
    if (length != 6) {
        reject(core, DGL_REJECT_MALFORMED);
        return;
    }
    const uint32_t baud = (uint32_t)bytes[2] | (uint32_t)bytes[3] << 8 | (uint32_t)bytes[4] << 16 |
                          (uint32_t)bytes[5] << 24;
    begin_epoch(core, bytes[1]);
    if (!dgl_baud_supported(baud)) {
        core->port->line_flush(core->ctx);
        reject(core, DGL_REJECT_BAUD);
        return;
    }
    core->baud = baud;
    core->port->line_config(core->ctx, baud);
    queue_event(core, DGL_EV_LINE_OK, bytes + 2, 4);
}

static void frame_append(dgl_core_t *core, const uint8_t *bytes, size_t length) {
    if (length == 0 || core->frame_have + length > core->frame_total) {
        drop_frame(core);
        reject(core, DGL_REJECT_MALFORMED);
        return;
    }
    memcpy(core->frame + core->frame_have, bytes, length);
    core->frame_have = (uint16_t)(core->frame_have + length);
    if (core->frame_have < core->frame_total) return;

    // Whole, and only now does any of it reach the car. A frame cut short by a lost link never
    // becomes a short telegram on the K-line.
    const size_t total = core->frame_total;
    drop_frame(core);
    if (!core->port->line_send(core->ctx, core->frame, total)) reject(core, DGL_REJECT_LINE_BUSY);
}

void dgl_gatt_write(dgl_core_t *core, const uint8_t *bytes, size_t length) {
    if (!core->linked) return;
    if (length < 2) {
        reject(core, DGL_REJECT_MALFORMED);
        return;
    }
    switch (bytes[0]) {
        case DGL_OP_LINE:
            op_line(core, bytes, length);
            return;
        case DGL_OP_PURGE:
            begin_epoch(core, bytes[1]);
            core->port->line_flush(core->ctx);
            return;
        case DGL_OP_FRAME:
            // A new frame replaces one that was never finished.
            drop_frame(core);
            core->frame_total = bytes[1];
            frame_append(core, bytes + 2, length - 2);
            return;
        case DGL_OP_FRAME_MORE:
            if (core->frame_total == 0 || bytes[1] != core->frame_have) {
                drop_frame(core);
                reject(core, DGL_REJECT_OUT_OF_ORDER);
                return;
            }
            frame_append(core, bytes + 2, length - 2);
            return;
        default:
            reject(core, DGL_REJECT_UNKNOWN_OP);
    }
}

void dgl_line_rx(dgl_core_t *core, const uint8_t *bytes, size_t length) {
    if (!core->linked) return;
    const size_t room = notify_room(core) - DGL_NOTIFY_HEADER;
    while (length > 0) {
        const size_t part = length < room ? length : room;
        queue_event(core, DGL_EV_RX, bytes, part);
        bytes += part;
        length -= part;
    }
}

void dgl_line_error(dgl_core_t *core, uint8_t bits) {
    if (!core->linked) return;
    queue_event(core, DGL_EV_LINE_ERROR, &bits, 1);
}

bool dgl_pump(dgl_core_t *core) {
    uint8_t packet[DGL_NOTIFY_MAX];
    while (core->linked && core->out_used > 0) {
        const uint8_t length = core->out[core->out_head];
        for (size_t i = 0; i < length; i++) packet[i] = core->out[(core->out_head + 1 + i) % DGL_OUT_BYTES];
        if (!core->port->notify(core->ctx, packet, length)) return false;
        core->out_head = (uint16_t)((core->out_head + 1 + length) % DGL_OUT_BYTES);
        core->out_used = (uint16_t)(core->out_used - 1 - length);
    }
    return true;
}

void dgl_info(const dgl_core_t *core, const uint8_t firmware[3], uint8_t out[DGL_INFO_LENGTH]) {
    out[0] = DGL_PROTOCOL_VERSION;
    memcpy(out + 1, firmware, 3);
    out[4] = (uint8_t)(core->att_mtu & 0xFF);
    out[5] = (uint8_t)(core->att_mtu >> 8);
    out[6] = DGL_FRAME_MAX;
}
