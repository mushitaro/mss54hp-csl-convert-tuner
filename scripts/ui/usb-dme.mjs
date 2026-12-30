/**
 * The simulated DME of ../sim/sim-dme.mjs behind a fake FTDI cable, for driving the app's own screens.
 *
 * Runs inside the page, before the app. It stands in for `navigator.usb` only: the WebUSB transport, the
 * link, the hook, the store and every screen are the app's. The DME's flash outlives a reload through
 * sessionStorage, as a car's outlives the tab. With `window.simTune` (a partial BIN, base64) set before it,
 * the DME also has that tune and live values.
 */
import { SimCar, SimDme, healthyPair } from '../sim/sim-dme.mjs';

const BAUD = { 0x4138: 9600, 0xC04E: 38400, 0x0018: 125000 };
const KEPT = 'sim-dme:pair';
const VIN = 'TESTTAAAA0001';
const kept = sessionStorage.getItem(KEPT);
const pair = kept ? Uint8Array.from(atob(kept), c => c.charCodeAt(0)) : healthyPair(VIN);

const bytesOf = (b64) => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
const dme = window.simTune ? new SimCar(pair, bytesOf(window.simTune)) : new SimDme(pair);
const listeners = new Set();
let busyUntil = 0;
const sim = window.simDme = {
    dme,
    /** Cable out just before the first byte of the slave's half goes back: the VIN is home, the rest is not. */
    cutInRestore: false,
    b64: () => btoa(String.fromCharCode(...dme.pair())),
    /** How long every answer takes, and by how much the next one is late, in ms. */
    thinkMs: 0,
    lateMs: 0,
    unplug: () => { dme.cut = true; for (const told of listeners) told({ device }); },
    plug: () => { dme.cut = false; dme.dmeBaud = 9600; dme.session = false; },
    tune: () => btoa(Array.from(dme.data[0], b => String.fromCharCode(b)).join('') + Array.from(dme.data[1], b => String.fromCharCode(b)).join('')),
    healthy: () => btoa(String.fromCharCode(...healthyPair(VIN))),
};
dme.hooks.onRequest = ({ kind, address, erased }) => {
    if (sim.cutInRestore && erased && kind === 'program' && address >= 0x800000) dme.cut = true;
};

const gone = () => { if (dme.cut) throw new DOMException('The device was disconnected.', 'NetworkError'); };
const keep = () => sessionStorage.setItem(KEPT, sim.b64());
const packets = (bytes) => {
    const out = [];
    for (let at = 0; at === 0 || at < bytes.length; at += 62) out.push(0x01, 0x60, ...bytes.slice(at, at + 62));
    return new DataView(Uint8Array.from(out).buffer);
};
const device = {
    vendorId: 0x0403, productId: 0x6001, deviceVersionMajor: 6, productName: 'simulated cable',
    configuration: { interfaces: [{ interfaceNumber: 0, alternate: { endpoints: [
        { direction: 'in', type: 'bulk', endpointNumber: 1, packetSize: 64 },
        { direction: 'out', type: 'bulk', endpointNumber: 2, packetSize: 64 },
    ] } }] },
    open: async () => { await dme.open(); }, close: async () => { await dme.close(); },
    selectConfiguration: async () => { }, claimInterface: async () => { }, releaseInterface: async () => { },
    clearHalt: async () => { },
    controlTransferOut: async ({ request, value }) => {
        gone();
        if (request === 3) await dme.reopen(BAUD[value]);
        if (request === 0 && value === 2) dme.purge();   // what the chip has received; see ftdiChip.ts
        return { status: 'ok', bytesWritten: 0 };
    },
    transferOut: async (_endpoint, data) => {
        gone();
        const bytes = new Uint8Array(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength), had = dme.rx.length;
        await dme.write(bytes);
        const answer = dme.rx.splice(had + bytes.length);
        // In turn, as one device on one wire: nothing overtakes an answer that is late.
        const now = performance.now(), wait = Math.max(0, busyUntil - now) + sim.thinkMs + sim.lateMs;
        busyUntil = now + wait;
        sim.lateMs = 0;
        if (wait > 0) setTimeout(() => dme.rx.push(...answer), wait); else dme.rx.push(...answer);
        keep();
        return { status: 'ok', bytesWritten: data.byteLength };
    },
    transferIn: async () => {
        gone();
        for (let i = 0; i < 4 && dme.rx.length === 0; i++) await new Promise(r => setTimeout(r, 1));
        return { status: 'ok', data: packets(dme.rx.splice(0, 8 * 62)) };
    },
};
Object.defineProperty(navigator, 'usb', { configurable: true, value: {
    getDevices: async () => [device], requestDevice: async () => device,
    addEventListener: (_, told) => listeners.add(told), removeEventListener: (_, told) => listeners.delete(told),
} });
