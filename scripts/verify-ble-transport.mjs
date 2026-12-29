/**
 * The BLE dongle end to end, without a dongle: TUNER's own link and transport on one side, the
 * firmware's own protocol code on the other.
 *
 *   phone   WebSerialDmeLink + WebBleTransport, unmodified, on a fake Web Bluetooth
 *   dongle  dongle/firmware/lib/dongle_core/dongle_core.c, compiled to WebAssembly
 *   car     a simulated K-line (it echoes, like the real one) and a DME that answers DS2 from memory
 *
 * What a wrong answer costs: a BIN with bytes missing that looks like a slow read; a telegram cut in
 * half by a lost radio reaching the car; an erase sent over a link nobody has proven.
 *
 * What it cannot say anything about: the radio, the K-line driver, the ESP32's UART, iOS. Those are
 * dongle/README.md's bench procedure. Synthetic data only.
 *
 *     node scripts/verify-ble-transport.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { WASM, WASM_SOURCES, sourceHash } from './build-dongle-wasm.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let fails = 0;
const check = (name, ok, detail) => {
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` — ${detail ?? ''}`}`);
    if (!ok) fails++;
};
const threw = async (fn) => { try { await fn(); return null; } catch (e) { return e instanceof Error ? e : new Error(String(e)); } };
const tick = () => new Promise(r => setImmediate(r));
const settle = async (n = 40) => { for (let i = 0; i < n; i++) await tick(); };
const hex = (b) => Buffer.from(b).toString('hex');

// ---- the app, bundled as it ships --------------------------------------------------------------
async function load(name, nodeEnv) {
    const entry = path.join(root, 'scripts', `.ble-${name}-entry.ts`);
    const outfile = path.join(root, 'scripts', `.ble-${name}-bundle.mjs`);
    fs.writeFileSync(entry, `
export * from '@/lib/dme-link/bleDongle';
export { WebBleTransport, BLE_HAZARDS_PROVEN } from '@/lib/dme-link/webBleTransport';
export { WebSerialDmeLink } from '@/lib/dme-link/webSerialDmeLink';
export { detectTransportKind, isIosPlatform } from '@/lib/dme-link/byteTransport';
export { bluefyWouldHelp, bluefyUrl } from '@/lib/bluefy';
export { buildDs2Frame, calculateLoginKey, Mss54HpDataTuneLayout, VanosPin } from '@/lib/dme-link/ds2';
export { SERVICE_BLOCK_PAIR_LENGTH } from '@/lib/dme-link/flashCounter';
`);
    try {
        await build({
            entryPoints: [entry], outfile, bundle: true, format: 'esm', platform: 'node', logLevel: 'warning',
            alias: { '@': path.join(root, 'src') }, define: { 'process.env.NODE_ENV': JSON.stringify(nodeEnv) },
        });
        return await import(pathToFileURL(outfile).href);
    } finally {
        fs.rmSync(entry, { force: true });
        fs.rmSync(outfile, { force: true });
    }
}
const app = await load('dev', 'development');
const prod = await load('prod', 'production');

const setGlobal = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

// ---- the dongle --------------------------------------------------------------------------------
console.log('\nthe firmware under test');
check('dongle_core.wasm was built from the C in this tree',
    fs.readFileSync(WASM_SOURCES, 'utf8').trim() === sourceHash(), 'run: node scripts/build-dongle-wasm.mjs');

const wasmModule = new WebAssembly.Module(fs.readFileSync(WASM));

class Dongle {
    constructor(line, { mtu = 185 } = {}) {
        this.line = line;
        this.mtu = mtu;
        this.onNotify = null;       // the radio, while a phone is subscribed
        this.radioOpen = true;      // false = the radio has no room, like NimBLE out of buffers
        this.configs = [];
        this.sends = [];
        this.busy = false;
        const memory = () => new Uint8Array(this.core.memory.buffer);
        this.core = new WebAssembly.Instance(wasmModule, {
            host: {
                line_config: (baud) => { this.configs.push(baud); this.line.baud = baud; },
                line_flush: () => { },
                line_send: (p, n) => {
                    if (this.busy) return 0;
                    const bytes = memory().slice(p, p + n);
                    this.sends.push(bytes);
                    this.line.transmit(bytes, this);
                    return 1;
                },
                notify: (p, n) => {
                    if (!this.radioOpen) return 0;
                    this.onNotify?.(memory().slice(p, p + n));
                    return 1;
                },
            },
        }).exports;
        this.core._initialize?.();
        this.core.init();
    }
    put(bytes) { new Uint8Array(this.core.memory.buffer).set(bytes, this.core.scratch()); return bytes.length; }
    linkUp() { this.core.link_up(this.mtu); }
    linkDown() { this.onNotify = null; this.core.link_down(); }
    gattWrite(bytes) { this.core.gatt_write(this.put(bytes)); this.core.pump(); }
    lineRx(bytes) { this.core.line_rx(this.put(bytes)); this.core.pump(); }
    lineError(bits) { this.core.line_error(bits); this.core.pump(); }
    info() { const n = this.core.info(); const p = this.core.scratch(); return new Uint8Array(this.core.memory.buffer).slice(p, p + n); }
}

// ---- the car -----------------------------------------------------------------------------------
/** What the DME holds at an address. Any function will do, so long as a shifted or missing byte shows. */
const cell = (a) => (a * 31 + (a >>> 8) * 17 + (a >>> 16) * 7 + 5) & 0xFF;

class Car {
    constructor() {
        this.baud = 9600;
        this.telegrams = [];
        this.unlocked = false;
        /** Called with (exchange number, response) and may damage or withhold it. */
        this.tamper = null;
    }
    frame(status, payload = []) { return app.buildDs2Frame(0x12, status, Uint8Array.from(payload)); }
    answer(t) {
        const control = t[2], p = t.subarray(3, -1);
        switch (control) {
            case 0x90: {
                if (this.unlocked) return this.frame(0xA0, [0]);
                if (p.length === 4 && p[0] === 0x42) {
                    this.seed = this.frame(0xA0, Array.from({ length: 42 }, (_, i) => (i * 13 + 3) & 0xFF));
                    return this.seed;
                }
                const key = app.calculateLoginKey(5, this.seed);
                const got = ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
                this.unlocked = got === key;
                return this.frame(this.unlocked ? 0xA0 : 0xA2);
            }
            case 0x06: {
                const at = (p[1] << 16) | (p[2] << 8) | p[3];
                return this.frame(0xA0, Array.from({ length: p[4] }, (_, i) => cell(at + i)));
            }
            case 0x9E: return this.frame(0xA0);
            default: return this.frame(0xB0);
        }
    }
    /** A frame from the dongle: heard back as its own echo, then answered. In small pieces, the way a
     *  UART hands them over. */
    transmit(bytes, dongle) {
        this.telegrams.push(bytes);
        let response = this.answer(bytes);
        const echo = bytes;
        if (this.tamper) response = this.tamper(this.telegrams.length, response, dongle);
        const pieces = [];
        for (const b of [echo, response ?? new Uint8Array(0)]) for (let i = 0; i < b.length; i += 16) pieces.push(b.subarray(i, i + 16));
        dongle.busy = true;
        (async () => {
            await tick();
            dongle.busy = false;
            for (const piece of pieces) { dongle.lineRx(piece); await tick(); }
        })();
    }
}

// ---- the phone's Bluetooth ---------------------------------------------------------------------
/** One fake dongle as Web Bluetooth shows it. Enforces what a real browser does: one GATT operation at
 *  a time, nothing after a disconnect. */
function phone(dongle) {
    const state = { chooser: 0, connects: 0, inFlight: false, air: [], hold: false, dropNext: 0, hang: false, outOfRange: false, encrypted: false };
    const device = new EventTarget();
    const op = async (fn) => {
        if (!gatt.connected) throw new DOMException('GATT Server is disconnected.', 'NetworkError');
        if (state.inFlight) throw new DOMException('GATT operation already in progress.', 'NetworkError');
        state.inFlight = true;
        try {
            await tick();
            if (state.hang) return await new Promise(() => { });
            if (!gatt.connected) throw new DOMException('GATT Server is disconnected.', 'NetworkError');
            return await fn();
        } finally { state.inFlight = false; }
    };
    const land = (bytes) => {
        if (state.dropNext > 0) { state.dropNext--; return; }
        notifier.value = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        notifier.dispatchEvent(new Event('characteristicvaluechanged'));
    };
    const notifier = Object.assign(new EventTarget(), {
        startNotifications: () => op(() => { dongle.onNotify = (b) => { if (state.hold) state.air.push(b); else setImmediate(() => land(b)); }; }),
    });
    const writer = Object.assign(new EventTarget(), {
        writeValueWithResponse: (v) => op(() => {
            const bytes = new Uint8Array(v.buffer ?? v);
            if (bytes.length > dongle.mtu - 3) throw new DOMException('Value too long for this MTU', 'NetworkError');
            dongle.gattWrite(bytes);
        }),
    });
    const info = Object.assign(new EventTarget(), {
        readValue: () => op(() => {
            if (state.refusePairing) throw new DOMException('Encryption is insufficient.', 'NetworkError');
            state.encrypted = true; dongle.linkUp(); const b = dongle.info(); return new DataView(b.buffer);
        }),
    });
    const chars = { [app.DONGLE_WRITE]: writer, [app.DONGLE_NOTIFY]: notifier, [app.DONGLE_INFO]: info };
    const gatt = {
        connected: false,
        connect: async () => {
            state.connects++;
            await tick();
            if (state.outOfRange) return new Promise(() => { });
            gatt.connected = true;
            state.inFlight = false;
            return gatt;
        },
        disconnect: () => { if (gatt.connected) state.drop(); },
        getPrimaryService: (uuid) => op(() => {
            if (uuid !== app.DONGLE_SERVICE) throw new DOMException('No such service', 'NotFoundError');
            return { getCharacteristic: (c) => op(() => chars[c]) };
        }),
    };
    state.drop = () => { gatt.connected = false; dongle.linkDown(); device.dispatchEvent(new Event('gattserverdisconnected')); };
    state.release = () => { state.hold = false; for (const b of state.air.splice(0)) land(b); };
    device.gatt = gatt;
    state.device = device;
    setGlobal('navigator', {
        userAgent: 'node', maxTouchPoints: 0,
        bluetooth: { requestDevice: async (o) => { state.chooser++; state.filters = o.filters; return device; } },
    });
    return state;
}

function bench(options) {
    const car = new Car();
    const dongle = new Dongle(car, options);
    const radio = phone(dongle);
    const transport = new app.WebBleTransport();
    // This radio holds nothing back. The real figure is waited out after every one of thousands of answers.
    transport.deliveryMs = 5;
    return { car, dongle, radio, transport, link: new app.WebSerialDmeLink({ transport }) };
}

const { slave, master } = app.Mss54HpDataTuneLayout;
const expectedImage = (() => {
    const out = new Uint8Array(slave.length + master.length);
    for (let i = 0; i < slave.length; i++) out[i] = cell(slave.address + i);
    for (let i = 0; i < master.length; i++) out[slave.length + i] = cell(master.address + i);
    return out;
})();

// ---- 1. a read, whole --------------------------------------------------------------------------
console.log('\na DME is read through the dongle');
for (const mtu of [185, 23]) {
    const b = bench({ mtu });
    const id = await b.link.connect();
    check(`MTU ${mtu}: connects and logs in`, b.car.unlocked && id !== null);
    const image = new Uint8Array(await b.link.readPartialBin());
    check(`MTU ${mtu}: 65536 bytes, every one as the DME holds it`, hex(image) === hex(expectedImage));
    check(`MTU ${mtu}: each telegram reached the K-line once and in one piece`,
        b.dongle.sends.length === b.car.telegrams.length && b.dongle.sends.every(t => t.length === t[1]));
    check(`MTU ${mtu}: no telegram but reads, logins and questions`,
        b.car.telegrams.every(t => [0x90, 0x06, 0x0A, 0x0D, 0x9E].includes(t[2])));
    check(`MTU ${mtu}: the chooser asked for the dongle's own service`, b.radio.filters?.[0]?.services?.[0] === app.DONGLE_SERVICE);
    await b.link.disconnect();
}

// ---- 2. what a radio does to a stream ----------------------------------------------------------
console.log('\nbytes that are late, lost or damaged');
{
    const b = bench();
    await b.transport.open();
    b.radio.hold = true;
    b.dongle.lineRx(Uint8Array.of(1, 2, 3));
    b.transport.purge();
    b.radio.release();
    check('a notification in the air when purge() ran is dropped', b.transport.bufferedLength() === 0, `${b.transport.bufferedLength()} byte(s)`);
    await settle();
    b.dongle.lineRx(Uint8Array.of(4, 5));
    await settle();
    check('bytes the car sends after the purge still arrive (drainUntilQuiet needs to see them)',
        b.transport.bufferedLength() === 2 && hex(await b.transport.readExact(2, 50)) === '0405');

    for (let i = 0; i < 600; i++) b.transport.purge();
    await settle(1500);
    b.dongle.lineRx(Uint8Array.of(9));
    await settle();
    check('the epoch wraps without losing step', b.transport.bufferedLength() === 1 && !b.transport.hasReadError());

    b.transport.purge();
    await settle();
    b.radio.dropNext = 1;
    b.dongle.lineRx(Uint8Array.of(1, 2));
    b.dongle.lineRx(Uint8Array.of(3, 4));
    await settle();
    check('a lost notification is an error, not a shorter answer',
        b.transport.peekReadError()?.name === 'BufferOverrunError' && b.transport.bufferedLength() === 0,
        `${b.transport.peekReadError()?.name}, ${b.transport.bufferedLength()} byte(s)`);
    await b.transport.recoverRead();
    b.dongle.lineRx(Uint8Array.of(7));
    await settle();
    check('recoverRead starts the stream again', !b.transport.hasReadError() && b.transport.bufferedLength() === 1);

    b.dongle.lineError(0x02);
    b.dongle.lineError(0x01);
    await settle();
    check('a break that arrives as framing error + break is reported as the break', b.transport.peekReadError()?.name === 'BreakError', b.transport.peekReadError()?.name);
    const e = await threw(() => b.transport.readExact(5, 1000));
    check('and is named to the DS2 layer the way the cables name it', /BreakError/.test(e?.message ?? ''), e?.message);
    await b.transport.recoverRead();

    // Backpressure: the radio has no room for a while, then has it again.
    b.dongle.radioOpen = false;
    const sent = Uint8Array.from({ length: 1200 }, (_, i) => i & 0xFF);
    for (let i = 0; i < sent.length; i += 100) b.dongle.lineRx(sent.subarray(i, i + 100));
    b.dongle.radioOpen = true;
    b.dongle.core.pump();
    await settle();
    check('1200 bytes held back by a full radio arrive in order', hex(await b.transport.readExact(1200, 50)) === hex(sent));

    b.dongle.radioOpen = false;
    for (let i = 0; i < 60; i++) b.dongle.lineRx(sent.subarray(0, 100));
    b.dongle.radioOpen = true;
    b.dongle.core.pump();
    b.dongle.lineRx(Uint8Array.of(1));
    await settle();
    check('more than the dongle can hold is reported as lost', b.transport.peekReadError()?.name === 'BufferOverrunError', b.transport.peekReadError()?.name);
    await b.transport.close();
}
{
    const b = bench();
    await b.link.connect();
    const from = b.car.telegrams.length;
    b.car.tamper = (n, response, dongle) => {
        const k = n - from;
        if (k === 20) { b.radio.dropNext = 1; return response; }
        if (k === 40) { setImmediate(() => dongle.lineError(0x01)); return null; }
        if (k === 60) { const r = Uint8Array.from(response); r[10] ^= 0x10; return r; }
        return response;
    };
    const image = new Uint8Array(await b.link.readPartialBin());
    check('a read with a lost packet, a break and a flipped bit in it still ends with the right 65536 bytes', hex(image) === hex(expectedImage));
    await b.link.disconnect();
}

// ---- 3. a link that ends -----------------------------------------------------------------------
console.log('\na link that ends');
{
    const b = bench({ mtu: 23 });
    await b.transport.open();
    const telegram = app.buildDs2Frame(0x12, 0x07, new Uint8Array(100));
    const [first] = app.encodeFrame(telegram, 20);
    b.dongle.gattWrite(first);
    b.radio.drop();
    await settle();
    check('a telegram cut short by the radio puts nothing on the K-line', b.dongle.sends.length === 0);
    check('the transport says the dongle is gone', b.transport.peekReadError()?.name === 'NetworkError', b.transport.peekReadError()?.name);
    const e = await threw(() => b.transport.write(telegram));
    check('and refuses to write', /not connected/.test(e?.message ?? ''), e?.message);
    check('and to recover', /disconnected/.test((await threw(() => b.transport.recoverRead()))?.message ?? ''));

    await b.transport.reopenGranted();
    b.dongle.gattWrite(app.encodeFrame(telegram, 20)[1]);
    await settle();
    check('the rest of that telegram, arriving on the next connection, is refused', b.dongle.sends.length === 0 && b.transport.hasReadError());
    check('reopening asked for no second chooser', b.radio.chooser === 1 && b.radio.connects === 2, `${b.radio.chooser} chooser(s)`);
    await b.transport.recoverRead();
    await b.transport.reopen(38400);
    check('38400 is set in place', b.dongle.configs.at(-1) === 38400 && b.radio.connects === 2);
    b.radio.drop();
    check('a lost link puts the line back to 9600', b.dongle.configs.at(-1) === 9600);
    await b.transport.close();
}
{
    const b = bench();
    await b.link.connect();
    const from = b.car.telegrams.length;
    b.car.tamper = (n, response) => { if (n - from === 30) { b.radio.drop(); return null; } return response; };
    const t0 = Date.now();
    const e = await threw(() => b.link.readPartialBin());
    check('a read whose link dies fails instead of hanging', e !== null, 'it resolved');
    check('and fails without sitting out the DS2 timeouts', Date.now() - t0 < 6500, `${Date.now() - t0} ms`);
    b.car.tamper = null;
    await b.link.reconnect('test');
    const image = new Uint8Array(await b.link.readPartialBin());
    check('the same link reconnects and reads the whole image', hex(image) === hex(expectedImage));
    await b.link.disconnect();
}
{
    // The step limits are 8 s and 60 s of a person's time; a hundredth of that is enough here.
    const real = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms, ...a) => real(fn, ms / 100, ...a);
    try {
        const b = bench();
        await b.transport.open();
        b.radio.hang = true;
        const e = await threw(() => b.transport.write(Uint8Array.of(0x12, 0x04, 0x9E, 0x88)));
        check('a write that never settles ends the connection', /Timed out writing/.test(e?.message ?? '') && !b.radio.device.gatt.connected, e?.message);
        b.radio.hang = false;
        b.radio.outOfRange = true;
        const far = await threw(() => b.transport.reopenGranted());
        check('a dongle out of range is one failed attempt, not a wait without end', /Timed out connecting/.test(far?.message ?? ''), far?.message);
        b.radio.outOfRange = false;
        await b.transport.reopenGranted();
        check('and the next attempt can still succeed', b.radio.device.gatt.connected && !b.transport.hasReadError());
        await b.transport.close();
    } finally { globalThis.setTimeout = real; }
}

{
    const b = bench();
    b.radio.refusePairing = true;
    const e = await threw(() => b.transport.open());
    check('a phone the dongle will not pair with is told about the button', /hold the dongle's button/.test(e?.message ?? ''), e?.message);
    check('and is not left half connected', !b.radio.device.gatt.connected);
}

// ---- 3b. the desk test ---------------------------------------------------------------------------
// dongle/README tells the builder to press CONNECTION with no car, and to read from the message which half
// of the board works. These are the messages it quotes.
console.log('\nthe desk test the guide describes');
{
    const quiet = bench();
    quiet.car.answer = () => null;
    const heard = await threw(() => quiet.link.connect());
    check('the board hears itself and no DME answers: "MSS54 did not answer"',
        /^Login: MSS54 did not answer$/.test(heard?.message ?? ''), heard?.message);
    const dead = bench();
    dead.car.transmit = function (bytes) { this.telegrams.push(bytes); };
    const deaf = await threw(() => dead.link.connect());
    check('the board does not hear itself: "The wire did not return what was sent"',
        /^Login: The wire did not return what was sent\./.test(deaf?.message ?? ''), deaf?.message);
}

// ---- 4. what the dongle refuses ----------------------------------------------------------------
console.log('\nwhat the dongle refuses');
{
    const b = bench();
    await b.transport.open();
    const over = await threw(() => b.transport.reopen(125000));
    check('the app does not ask for 125000', /Unsupported baud/.test(over?.message ?? ''), over?.message);
    b.dongle.gattWrite(app.encodeLine(77, 125000));
    check('and the dongle would refuse it: the K-line driver is not specified for it', !b.dongle.configs.includes(125000));
    b.transport.purge();
    await settle();
    b.dongle.busy = true;
    await b.transport.write(Uint8Array.of(0x12, 0x04, 0x9E, 0x88));
    await settle();
    check('a telegram on top of one still going out is refused, and said', /still being sent/.test(b.transport.peekReadError()?.message ?? ''), b.transport.peekReadError()?.message);
    b.dongle.busy = false;
    for (const [what, bytes] of [
        ['an unknown operation', [0x7F, 0]], ['an empty write', []], ['a frame of length 0', [0x10, 0]],
        ['a frame longer than it said', [0x10, 2, 1, 2, 3]], ['a LINE cut short', [0x01, 1, 0]],
    ]) {
        await b.transport.recoverRead();
        const before = b.dongle.sends.length;
        b.dongle.gattWrite(Uint8Array.from(bytes));
        await settle();
        check(`${what} is refused`, b.transport.peekReadError()?.name === 'DongleRejected', b.transport.peekReadError()?.name);
        check(`${what} puts nothing on the K-line`, b.dongle.sends.length === before);
    }
    await b.transport.close();
}

// ---- 5. the lock on erasing --------------------------------------------------------------------
console.log('\nnothing that erases, and no cam command, over BLE');
{
    check('the lock is on in this tree', app.BLE_HAZARDS_PROVEN === false);
    const b = bench();
    await b.link.connect();
    const image = new ArrayBuffer(65536);
    const pair = new ArrayBuffer(app.SERVICE_BLOCK_PAIR_LENGTH);
    let backedUp = false;
    for (const [what, run] of [
        ['WRITE', l => l.writePartialBin(image, { verifyMode: 'quick' })],
        ['the flash-counter reset', l => l.resetFlashCounter(async () => { backedUp = true; })],
        ['the service-block restore', l => l.restoreServiceBlock(pair)],
        ['a cam command', l => l.setVanosTarget(app.VanosPin.INTAKE, 20)],
    ]) {
        const before = b.car.telegrams.length;
        const e = await threw(() => run(b.link));
        check(`${what} is refused with the reason`, /locked until it has been proven/.test(e?.message ?? ''), e?.message);
        check(`${what} sent the car nothing`, b.car.telegrams.length === before, `${b.car.telegrams.length - before} telegram(s)`);
    }
    check('the reset did not get as far as its backup', !backedUp);

    b.link.setFastRead({ master: [], slave: [] });
    check('FAST READ does not arm, even with a seed', b.link.getFastReadArmed() === false);
    check('the two methods every erase goes through refuse on their own',
        /locked/.test((await threw(() => b.link.sendProgrammingControl(0x01, 0, 100, true)))?.message ?? '')
        && /locked/.test((await threw(() => b.link.writeChunkTelegramWithRetry(0, new Uint8Array(2), 100)))?.message ?? ''));
    await b.link.disconnect();

    // The same operations with the lock taken off. If these sent nothing either, the checks above
    // would be passing for some other reason.
    const open = bench();
    open.transport.refusalFor = () => null;
    await open.link.connect();
    open.link.setFastRead({ master: [], slave: [] });
    check('with the lock off, FAST READ still does not arm: the dongle has no 125000 to erase for', open.link.getFastReadArmed() === false);
    open.link.setWriteBaud(125000);
    check('and the write boost stays at 9600', open.link.getWriteBaud() === 9600);
    const cable = { ...open.transport, reopenIsInPlace: () => true, setTiming: () => { } };
    const wired = new app.WebSerialDmeLink({ transport: cable });
    wired.setFastRead({ master: [], slave: [] });
    check('a cable that says nothing about rates or refusals arms it, as before', wired.getFastReadArmed() === true);
    cable.refusalFor = () => 'no';
    wired.setFastRead({ master: [], slave: [] });
    check('and one that refuses erasing does not', wired.getFastReadArmed() === false);
    await threw(() => open.link.writePartialBin(image, { verifyMode: 'quick' }));
    check('with the lock off, WRITE does reach the car', open.car.telegrams.some(t => t[2] === 0x07));
    await threw(() => open.link.setVanosTarget(app.VanosPin.INTAKE, 20));
    check('with the lock off, a cam command does reach the car', open.car.telegrams.some(t => t[2] === 0x0C));
    await open.link.disconnect();
}

// ---- 6. who gets it ----------------------------------------------------------------------------
console.log('\nwhich browser gets which link');
{
    const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15';
    const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15';
    const PIXEL = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) Chrome/143';
    const DESK = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143';
    const ask = (m, { ua, touch = 0, search = '', variant = null, has = {} }) => {
        setGlobal('navigator', { userAgent: ua, maxTouchPoints: touch, ...has });
        setGlobal('location', { search });
        setGlobal('document', { querySelector: () => variant ? { getAttribute: () => variant } : null });
        return { kind: m.detectTransportKind(), help: m.bluefyWouldHelp() };
    };
    const bluetooth = {}, serial = {}, usb = {};
    const is = (name, got, kind, help) => check(name, got.kind === kind && got.help === help, JSON.stringify(got));
    is('iPhone in Bluefy, ACW: the dongle', ask(prod, { ua: IPHONE, touch: 5, variant: 'preview', has: { bluetooth } }), 'web-ble', false);
    is('iPad in Bluefy, ACW: the dongle', ask(prod, { ua: IPAD, touch: 5, variant: 'preview', has: { bluetooth } }), 'web-ble', false);
    is('iPhone in Safari, ACW: nothing, and Bluefy is offered', ask(prod, { ua: IPHONE, touch: 5, variant: 'preview' }), 'none', true);
    is('iPhone in Bluefy, production: nothing, and nothing promised', ask(prod, { ua: IPHONE, touch: 5, has: { bluetooth } }), 'none', false);
    is('iPhone in Safari, production: the same', ask(prod, { ua: IPHONE, touch: 5 }), 'none', false);
    is('iPhone in Bluefy, staging: production\'s answer', ask(prod, { ua: IPHONE, touch: 5, variant: 'staging', has: { bluetooth } }), 'none', false);
    is('a Mac is not an iPad', ask(prod, { ua: IPAD, variant: 'preview', has: { bluetooth, serial } }), 'web-serial', false);
    is('Android keeps the cable though it has Bluetooth', ask(prod, { ua: PIXEL, touch: 5, variant: 'preview', has: { bluetooth, serial, usb } }), 'web-usb-ftdi', false);
    is('a desktop keeps the cable too', ask(prod, { ua: DESK, variant: 'preview', has: { bluetooth, serial, usb } }), 'web-serial', false);
    is('?transport=webble puts a desktop on the dongle, for the bench', ask(prod, { ua: DESK, search: '?transport=webble', variant: 'preview', has: { bluetooth, serial } }), 'web-ble', false);
    is('and does nothing in production', ask(prod, { ua: DESK, search: '?transport=webble', has: { bluetooth, serial } }), 'none', false);
    is('the dev server counts as ACW', ask(app, { ua: IPHONE, touch: 5, has: { bluetooth } }), 'web-ble', false);
    check('the Bluefy address is host and path, without the query',
        app.bluefyUrl(new URL('https://example.pages.dev/?x=1')) === 'bluefy-pwa://example.pages.dev/');
}

// ---- 7. the two copies of the addresses --------------------------------------------------------
console.log('\nthe firmware and the app name the same service');
{
    const main = fs.readFileSync(path.join(root, 'dongle', 'firmware', 'src', 'main.c'), 'utf8');
    // NimBLE takes a UUID as 16 bytes, last one first.
    const inC = (uuid) => uuid.replace(/-/g, '').match(/../g).reverse().map(h => `0x${h}`).join(', ');
    for (const [name, uuid] of [['service', app.DONGLE_SERVICE], ['write', app.DONGLE_WRITE], ['notify', app.DONGLE_NOTIFY], ['info', app.DONGLE_INFO]]) {
        check(`${name} UUID`, main.replace(/\s+/g, ' ').includes(inC(uuid)), inC(uuid));
    }
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
