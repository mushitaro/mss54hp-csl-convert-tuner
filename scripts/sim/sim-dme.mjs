/**
 * A simulated MSS54HP behind a ByteTransport, for driving the REAL WebSerialDmeLink offline.
 *
 * It simulates the device, not the link: flash that erases to 0xFF and can only clear bits when
 * programmed, a programming session that only an erase opens, and a baud switch that only a session
 * accepts. That is what makes the link's read-back checks a real round trip here rather than a
 * comparison of a value with itself.
 *
 * Every byte in it is synthetic. The VINs are made up, and no image of a real DME is involved.
 *
 * What it does NOT know, and must not be read as evidence of: what a real DME does after its cable
 * or its supply goes away part-way. `cutAt` only stops answering; the flash keeps what it had.
 */
import { buildDs2Frame, Ds2Control, Ds2Status, Mss54HpDataTuneLayout } from '../../src/ported/ds2-tool/ds2.ts';

const ADDRESS = 0x12;
export const AIF_POINTER = 0x001D50;
const ZIF_POINTER = 0x010000;

/** One 46-byte AIF record with an ASCII VIN, which `parseAifEntries` reads back as-is. */
export function aifEntry(vin13, dataStand = [0x0E, 0xA6, 0x00, 0x00, 0x41]) {
    const e = new Uint8Array(46).fill(0x20);
    e.set(new TextEncoder().encode(vin13.padEnd(13, ' ').slice(0, 13)), 0);
    e.set(dataStand, 17);
    return e;
}

/** A healthy 16 KB service-block pair, master first: identity in the master, a counter in both. */
export function healthyPair(vin13, { used = 5, records = 1, filler = 0x11 } = {}) {
    const pair = new Uint8Array(16384).fill(0xFF);
    pair.fill(filler, 0x100, 0x180);                       // stands in for DIF/BRIF records
    for (const base of [0, 8192]) {
        pair.fill(0x00, base + 0x800, base + 0x800 + used * 4);
        pair.set([0x00, 0x01, 0x23, 0x45], base + 0x884);  // the boot vector's place
    }
    for (let i = 0; i < records; i++) pair.set(aifEntry(vin13), AIF_POINTER + i * 46);
    return pair;
}

export class SimDme {
    /** `hooks.onRequest({ n, kind, address, erased })` runs before each telegram is answered. */
    constructor(pair, hooks = {}, { eraseBoth = true } = {}) {
        this.eraseBoth = eraseBoth;
        this.master = pair.slice(0, 8192);
        this.slave = pair.slice(8192);
        this.hooks = hooks;
        this.telegrams = [];
        this.erased = false;
        this.session = false;
        this.cut = false;                                  // the DME falls silent
        this.unplugged = false;                            // the cable is out: every call fails at once
        this.refuseNext = false;                           // answer one telegram with a refusal
        this.dmeBaud = 9600;
        this.hostBaud = 9600;
        this.rx = [];
        this.isOpen = false;
    }

    // --- ByteTransport -------------------------------------------------------------------------
    setTiming() { }
    async open() { this.isOpen = true; this.hostBaud = 9600; this.rx = []; }
    async close() { this.isOpen = false; }
    async reopen(baud) { this.hostBaud = baud; }
    reopenIsInPlace() { return true; }
    purge() { this.rx = []; }
    bufferedLength() { return this.rx.length; }
    hasReadError() { return false; }
    peekReadError() { return null; }
    async recoverRead() { this.rx = []; }
    async readExact(length, timeoutMs) {
        if (this.unplugged) throw new Error('The device has been lost.');
        if (this.rx.length < length) {
            // A silence takes its whole time. Mate's link tells it from a cable that is gone by that.
            await new Promise(resolve => setTimeout(resolve, timeoutMs));
            throw new Error(`Timed out waiting for ${length} byte(s) (received ${this.rx.length})`);
        }
        return Uint8Array.from(this.rx.splice(0, length));
    }
    async write(bytes) {
        if (this.unplugged) throw new Error('The device has been lost.');
        if (this.cut) return;                              // nobody is listening, and no echo either
        const control = bytes[2];
        const p = bytes.subarray(3, bytes.length - 1);
        const address = p.length >= 4 ? (p[1] << 16) | (p[2] << 8) | p[3] : null;
        const kind = control === Ds2Control.READ_MEMORY ? 'read'
            : control !== Ds2Control.WRITE_MEMORY ? `0x${control.toString(16)}`
                : { 2: 'program', 6: 'erase', 14: 'recycle', 15: 'finish' }[p[0]] ?? `write-seg${p[0]}`;
        this.telegrams.push({ kind, address, baud: this.hostBaud });
        this.hooks.onRequest?.({ n: this.telegrams.length, kind, address, erased: this.erased });
        if (this.cut || this.hostBaud !== this.dmeBaud) return;
        this.rx.push(...bytes);                            // the K-line echo
        if (this.refuseNext) {
            this.refuseNext = false;
            this.rx.push(...buildDs2Frame(ADDRESS, Ds2Status.REJECTED));
            return;
        }
        this.rx.push(...this.answer(control, p, address));
    }

    // --- the device ----------------------------------------------------------------------------
    sector(address) {
        if (address >= 0 && address < 8192) return [this.master, address];
        if (address >= 0x800000 && address < 0x800000 + 8192) return [this.slave, address - 0x800000];
        return null;
    }
    byteAt(address) {
        const s = this.sector(address);
        if (s) return s[0][s[1]];
        if (address >= ZIF_POINTER && address < ZIF_POINTER + 78) return 0x30;
        return address & 0xFF;                             // data area: anything stable
    }
    answer(control, p, address) {
        const ok = (payload = []) => buildDs2Frame(ADDRESS, Ds2Status.ACKNOWLEDGE, Uint8Array.from(payload));
        const refuse = () => buildDs2Frame(ADDRESS, Ds2Status.REJECTED);
        switch (control) {
            case Ds2Control.REQUEST_LOGIN_SEED: return ok([0]);   // "already unlocked"
            case Ds2Control.READ_SYSTEM_ADDRESSES: {
                const table = new Array(23 * 3).fill(0);
                const put = (i, a) => table.splice(i * 3, 3, (a >> 16) & 255, (a >> 8) & 255, a & 255);
                put(19, ZIF_POINTER); put(20, AIF_POINTER);
                return ok(table);
            }
            case Ds2Control.QUERY_ENCODING_CHECKSUM: return ok([0]);
            case Ds2Control.READ_MEMORY:
                return ok(Array.from({ length: p[4] }, (_, i) => this.byteAt(address + i)));
            case Ds2Control.REQUEST_BAUD_SWITCH: {
                const baud = (p[0] << 16) | (p[1] << 8) | p[2];
                if (baud !== 9600 && !this.session) return refuse();
                // Answered at the old rate; both ends move afterwards.
                queueMicrotask(() => { this.dmeBaud = baud; });
                return ok();
            }
            case Ds2Control.WRITE_MEMORY: return this.program(p, address, ok, refuse);
            default: return ok();                          // keep-alive, reboot
        }
    }
    program(p, address, ok, refuse) {
        const segment = p[0];
        const verdict = (next, count, verify) =>
            ok([segment, (next >> 16) & 255, (next >> 8) & 255, next & 255, count, verify]);
        if (segment === 6) {
            const s = this.sector(address);
            if (!s) return refuse();
            // One erase at the master's address clears both processors. The counter reset sends just
            // that one and then sets slave counter bytes from 0x00 back to 0xFF, which only an erase
            // can do, and it verifies on a real car. `eraseBoth: false` is the other possibility.
            s[0].fill(0xFF);
            if (address === 0 && this.eraseBoth) this.slave.fill(0xFF);
            this.erased = true;
            this.session = true;
            return verdict(address, 0, 1);
        }
        if (segment === 2) {
            const [mem, at] = this.sector(address) ?? [null, 0];
            if (!mem) return refuse();
            const data = p.subarray(5);
            let verify = 1;
            data.forEach((b, i) => {
                mem[at + i] &= b;                          // NOR: programming only clears bits
                if (mem[at + i] !== b) verify = 3;
            });
            return verdict(address + data.length, data.length, verify);
        }
        return ok();                                       // recycle / finish
    }
    pair() {
        const out = new Uint8Array(16384);
        out.set(this.master, 0);
        out.set(this.slave, 8192);
        return out;
    }
}

const { slave, master } = Mss54HpDataTuneLayout;
const DATA = [slave.address, master.address];

/** The same DME with a tune in it that can be erased and written, and with the blocks of live values. */
export class SimCar extends SimDme {
    /** `tune` is 64 KB, the slave's half first, as a partial BIN has it. */
    constructor(pair, tune, ...rest) {
        super(pair, ...rest);
        this.data = [tune.slice(0, 32768), tune.slice(32768)];
    }
    /** What a block answers. Any bytes will do here; `overrides` puts a value of one's own in: block → { offset: byte }. */
    overrides = {};
    isTune(a) { return DATA.some(base => a >= base && a < base + 32768); }
    /** The address of a telegram that is acknowledged and not programmed. */
    ignored = null;
    sector(a) {
        const i = DATA.findIndex(base => a >= base && a < base + 32768);
        return i < 0 ? super.sector(a) : [this.data[i], a - DATA[i]];
    }
    byteAt(a) {
        const s = this.sector(a);
        return s ? s[0][s[1]] : (Math.imul(a, 2654435761) >>> 13) & 0xFF;
    }
    answer(control, p, address) {
        const ok = (x) => buildDs2Frame(0x12, Ds2Status.ACKNOWLEDGE, Uint8Array.from(x));
        if (control === Ds2Control.READ_IO_STATUS) {
            return ok(Array.from({ length: { 3: 35, 19: 90, 83: 52 }[p[0]] ?? 120 }, (_, i) => this.overrides[p[0]]?.[i] ?? ((i * 11 + p[0]) & 127)));
        }
        if (control === Ds2Control.WRITE_MEMORY && p[0] === 6 && address >= 0xA00000) {
            for (const d of this.data) d.fill(0xFF);
            this.erased = this.session = true;
            return ok([...p.subarray(0, 4), 0, 1]);
        }
        if (control === Ds2Control.WRITE_MEMORY && (p[0] === 14 || p[0] === 15)) return ok([...p.subarray(0, 4), 0, 1]);
        if (control === Ds2Control.WRITE_MEMORY && p[0] === 2 && address === this.ignored) {
            const next = address + p.length - 5;
            return ok([2, (next >> 16) & 255, (next >> 8) & 255, next & 255, p.length - 5, 1]);
        }
        return super.answer(control, p, address);
    }
}

/**
 * Time that passes only while everybody waits. The link measures silences and rests with the clock, so
 * timers alone cannot be hurried: here a wait of two seconds ends at once, and the clock says two seconds.
 */
export function virtualTime() {
    const real = globalThis.setImmediate;
    const waiting = new Map();
    let now = 1_000_000, ids = 0, pumping = false;
    const pump = () => {
        const next = [...waiting].reduce((a, b) => (a && a[1].at <= b[1].at ? a : b), null);
        if (!next) { pumping = false; return; }
        waiting.delete(next[0]);
        now = Math.max(now, next[1].at);
        next[1].fn();
        // One turn of the event loop, so that all that follows from this timer happens before the next.
        real(pump);
    };
    globalThis.setTimeout = (fn, ms = 0, ...rest) => {
        waiting.set(++ids, { at: now + Math.max(0, ms), fn: () => fn(...rest) });
        if (!pumping) { pumping = true; real(pump); }
        return ids;
    };
    globalThis.clearTimeout = (id) => { waiting.delete(id); };
    performance.now = () => now;
    Date.now = () => now;
}
