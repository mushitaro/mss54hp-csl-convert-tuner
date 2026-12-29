/**
 * How long a whole READ and a log's samples take over a simulated cable, and that neither takes longer than it did.
 *
 *     npm run verify:read-time                  this tree, against the times below
 *     npm run verify:read-time -- <tree>        another source tree: its times only
 *
 * The line carries 11 bits a byte and returns an echo; the FTDI chip hands bytes over when 62 are waiting
 * or its latency timer runs out; the DME takes the median time a real one took. So the seconds are near a
 * car's but are not a car's: what this can say is whether one tree is slower than another.
 */
import { build } from 'esbuild';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { SimDme, healthyPair, virtualTime } from './sim-dme.mjs';
import { buildDs2Frame, Ds2Control, Ds2Status } from '../../src/lib/dme-link/ds2.ts';
import { computeNonErasedSpans } from '../../src/lib/dme-link/fastEntry.ts';

/**
 * What this very model gave for commit 21e99c1, the last one before the cable parts were replaced: seconds
 * from READ to the tune in hand and the DME ready for a log, and forty samples of that log. Neither may get
 * slower than this.
 */
const BEFORE = {
    'Android, backup stored': { TOTAL: 36.03, 'forty samples': 11.20 },
    'Android, first READ': { TOTAL: 66.24, 'forty samples': 11.20 },
    computer: { TOTAL: 120.46, 'forty samples': 11.52 },
};

const tree = resolve(process.argv[2] ?? '.');
const { outputFiles } = await build({
    stdin: {
        contents: "export { WebSerialDmeLink } from './webSerialDmeLink'; export { createDmeTransport } from './byteTransport';",
        resolveDir: `${tree}/src/lib/dme-link`, loader: 'ts',
    },
    bundle: true, format: 'esm', write: false, alias: { '@': `${tree}/src` },
});
const file = `${mkdtempSync(`${tmpdir()}/read-time-`)}/link.mjs`;
writeFileSync(file, outputFiles[0].text);

virtualTime();
const { WebSerialDmeLink, createDmeTransport } = await import(pathToFileURL(file).href);

const byteMs = (baud) => 11_000 / baud;
/** Milliseconds from the last byte asked to the first answered. */
const THINK = { 9600: 55, 125000: 16, program: 32, erase: 600 };

/** The K-line and the DME: bytes with the moment each reaches the cable. */
class Line extends SimDme {
    coming = [];
    freeAt = 0;
    onBytes = () => { };
    async put(bytes) {
        const baud = this.hostBaud, before = this.telegrams.length;
        await this.write(bytes);
        const kind = this.telegrams[before].kind;
        let at = Math.max(performance.now(), this.freeAt);
        this.rx.splice(0).forEach((b, i) => {
            if (i === bytes.length) at += THINK[kind] ?? THINK[baud];
            at += byteMs(baud);
            this.coming.push([at, b]);
        });
        this.freeAt = at;
        this.onBytes();
    }
    /** What has arrived by now. */
    take(max) {
        const now = performance.now();
        let n = 0;
        while (n < max && n < this.coming.length && this.coming[n][0] <= now) n++;
        return this.coming.splice(0, n).map(([, b]) => b);
    }
}

/** An FTDI chip as WebUSB sees it. */
class Chip {
    vendorId = 0x0403; deviceVersionMajor = 6; opened = false; configuration = null;
    latency = 16; lastPacket = 0; transfer = null; timer = null;
    constructor(line) { this.line = line; line.onBytes = () => this.run(); }
    async open() { this.opened = true; }
    async close() { this.opened = false; clearTimeout(this.timer); this.transfer = null; }
    async selectConfiguration() {
        const end = (endpointNumber, direction) => ({ endpointNumber, direction, type: 'bulk', packetSize: 64 });
        this.configuration = { interfaces: [{ interfaceNumber: 0, alternate: { endpoints: [end(1, 'in'), end(2, 'out')] }, alternates: [{ endpoints: [end(1, 'in'), end(2, 'out')] }] }] };
    }
    async claimInterface() { }
    async releaseInterface() { }
    async clearHalt() { }
    async controlTransferOut({ request, value }) {
        await usb();
        if (request === 3) this.line.hostBaud = { 0x4138: 9600, 0xc04e: 38400, 0x0018: 125000 }[value];
        if (request === 9) this.latency = value;
        if (request === 0 && value !== 2) this.line.take(Infinity);
        return { status: 'ok' };
    }
    async transferOut(_, data) { await usb(); await this.line.put(new Uint8Array(data)); return { status: 'ok' }; }
    transferIn(_, length) { return new Promise((done) => { this.transfer = { done, length, out: [] }; this.run(); }); }
    run() {
        clearTimeout(this.timer);
        const t = this.transfer;
        if (!t) return;
        const now = performance.now(), { coming } = this.line;
        const full = coming.length >= 62 && coming[61][0] <= now, due = now >= this.lastPacket + this.latency;
        if (full || due) {
            t.out.push(1, 0x60, ...this.line.take(62));
            this.lastPacket = now;
            if (!full || t.out.length >= t.length) {
                this.transfer = null;
                setTimeout(() => t.done({ status: 'ok', data: new DataView(Uint8Array.from(t.out).buffer) }), 0.5);
                return;
            }
            return this.run();
        }
        const next = Math.min(this.lastPacket + this.latency, coming.length >= 62 ? coming[61][0] : Infinity);
        this.timer = setTimeout(() => this.run(), next - now + 0.001);
    }
}
const usb = () => new Promise((r) => setTimeout(r, 0.5));

/** The same chip behind Web Serial: bytes come as a stream. */
class Port {
    readable = null; writable = null;
    constructor(line) { this.line = line; }
    getInfo() { return { usbVendorId: 0x0403, usbProductId: 0x6001 }; }
    addEventListener() { }
    removeEventListener() { }
    async setSignals() { }
    async open({ baudRate }) {
        const line = this.line;
        line.hostBaud = baudRate;
        let on = true;
        const stream = () => new ReadableStream({
            async pull(c) {
                while (on) {
                    await new Promise((r) => setTimeout(r, 16));
                    const b = line.take(Infinity);
                    if (b.length) { c.enqueue(Uint8Array.from(b)); return; }
                }
            },
            cancel() { on = false; },
        });
        this.readable = stream();
        this.writable = new WritableStream({ write: (b) => line.put(new Uint8Array(b)) });
    }
    async close() { this.readable = this.writable = null; }
}

const set = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true });
function cable(line, android) {
    const events = { addEventListener() { }, removeEventListener() { } };
    set('location', { search: '' });
    set('navigator', android
        ? { userAgent: 'Android', usb: { ...events, getDevices: async () => [new Chip(line)] } }
        : { userAgent: 'Windows', serial: { ...events, requestPort: async () => new Port(line), getPorts: async () => [] } });
}

const VIN = 'TESTVIN0000000001';
async function whole({ android, stored }) {
    const pair = healthyPair(VIN, { records: 2 });
    const line = new Line(pair);
    cable(line, android);
    const seed = {
        spans: [...computeNonErasedSpans(pair.subarray(0, 8192), 'master'), ...computeNonErasedSpans(pair.subarray(8192), 'slave')],
        hasMaster: true, hasSlave: true,
    };
    const guard = { beforeErase: async () => { }, afterVerified: () => { } };
    const out = {};
    let from = performance.now();
    const lap = (name) => { const now = performance.now(); out[name] = now - from; from = now; };
    let link = new WebSerialDmeLink({ transport: createDmeTransport() });
    await link.connect();
    link.setTimingEnabled(true);
    lap('connect');
    if (android && !stored) { await link.readServiceBlocks(); lap('backup'); }
    if (android) link.setFastRead(seed, guard);
    const bytes = await link.readPartialBin();
    const report = link.getLastTransferTiming();
    lap('read');
    out.bulk = report?.elapsedMs ?? NaN;
    out.prepare = out.read - out.bulk;
    if (link.getLastReadBaud() === 125000) {
        await link.rebootDme();
        line.dmeBaud = 9600; line.session = false;
        await link.disconnect();
        link = new WebSerialDmeLink({ transport: createDmeTransport() });
        await link.connect();
        lap('reboot and reconnect');
    }
    out.TOTAL = (out.backup ?? 0) + out.read + (out['reboot and reconnect'] ?? 0);
    if (bytes.byteLength !== 65536) throw new Error('short read');
    // Then the log: how long one sample takes, which decides how many there are in a second.
    line.answer = ((answer) => (control, p, address) => {
        const block = { 3: 35, 19: 90 }[p[0]];
        return control === Ds2Control.READ_IO_STATUS && block
            ? buildDs2Frame(0x12, Ds2Status.ACKNOWLEDGE, new Uint8Array(block)) : answer.call(line, control, p, address);
    })(line.answer);
    link.beginLogTiming();
    from = performance.now();
    for (let i = 0; i < 40; i++) await link.pollLiveMeasurement();
    lap('forty samples');
    return { baud: line.telegrams.filter(t => t.kind === 'read').some(t => t.baud === 125000) ? 125000 : 9600, ...out };
}

const rows = {};
for (const [name, options] of Object.entries({
    'Android, backup stored': { android: true, stored: true },
    'Android, first READ': { android: true, stored: false },
    computer: { android: false, stored: true },
})) {
    rows[name] = Object.fromEntries(Object.entries(await whole(options)).map(([k, v]) => [k, k === 'baud' ? v : `${(v / 1000).toFixed(2)} s`]));
}
console.table(rows);
let slower = 0;
if (!process.argv[2]) for (const [name, limits] of Object.entries(BEFORE)) {
    for (const [what, limit] of Object.entries(limits)) {
        const ok = parseFloat(rows[name][what]) <= limit + 0.05 && rows[name].baud === (name === 'computer' ? 9600 : 125000);
        if (!ok) slower++;
        console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}, ${what}: ${rows[name][what]}, before ${limit} s`);
    }
}
process.exit(slower ? 1 : 0);
