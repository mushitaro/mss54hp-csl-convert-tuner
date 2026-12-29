/**
 * The USB cables without a cable: this app's own transports (cableTransport.ts, on Mate) against a
 * simulated FTDI chip and a simulated serial port. The simulated line returns every byte it is sent, as
 * a K-line does.
 *
 * It says nothing about a real chip, a K-line or a car.
 */
import { build } from 'esbuild';

// Bundled, as verify-ble-transport.mjs does: the link's types.ts is not code Node can strip.
const { outputFiles } = await build({
    stdin: {
        contents: "export * from './cableTransport'; export { createDmeTransport, detectTransportKind } from './byteTransport';",
        resolveDir: new URL('../src/lib/dme-link', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
        loader: 'ts',
    },
    bundle: true, format: 'esm', write: false, alias: { '@': new URL('../src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') },
});
const { WebSerialTransport, WebUsbFtdiTransport, createDmeTransport, detectTransportKind } =
    await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

let failed = 0;
function check(what, ok, detail = '') {
    if (!ok) failed++;
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `  ${detail}`}`);
}
const threw = async (fn) => { try { await fn(); return null; } catch (e) { return e; } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify([...a]) === JSON.stringify([...b]);

function browser({ android = false, usb, serial, search = '' }) {
    const set = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true });
    set('navigator', { userAgent: android ? 'Android' : 'Windows', ...(usb && { usb }), ...(serial && { serial }) });
    set('location', { search });
}

const PACKET = 64;
class Chip {
    vendorId = 0x0403;
    deviceVersionMajor = 6;
    opened = false;
    configuration = null;
    requests = [];
    line = [];
    status = 0;
    echo = false;
    emptyingMs = 0;
    refuses = -1;
    gone = false;
    async open() { this.opened = true; }
    async close() { this.opened = false; }
    async selectConfiguration() {
        const end = (endpointNumber, direction) => ({ endpointNumber, direction, type: 'bulk', packetSize: PACKET });
        this.configuration = { interfaces: [{ interfaceNumber: 0, alternate: { endpoints: [end(1, 'in'), end(2, 'out')] } }] };
    }
    async claimInterface() { }
    async releaseInterface() { }
    async clearHalt() { }
    async controlTransferOut({ request, value, index }) {
        this.unplugged();
        this.requests.push([request, value, index]);
        if (request === this.refuses) return { status: 'stall' };
        if (request === 0 && value === 2) { await wait(this.emptyingMs); this.line = []; }
        return { status: 'ok' };
    }
    async transferOut(_, bytes) {
        this.unplugged();
        if (this.echo) this.line.push(...bytes);
        return { status: 'ok' };
    }
    async transferIn(_, length) {
        await wait(1);
        this.unplugged();
        const out = [];
        do out.push(1, 0x60 | this.status, ...this.line.splice(0, PACKET - 2)); while (this.line.length && out.length + PACKET <= length);
        return { status: 'ok', data: new DataView(Uint8Array.from(out).buffer) };
    }
    unplugged() { if (this.gone) throw Object.assign(new Error('The device was disconnected.'), { name: 'NetworkError' }); }
    of(request) { return this.requests.filter(([r]) => r === request).map(([, v]) => v); }
}
const bus = (...devices) => ({ asked: 0, devices, async getDevices() { return this.devices; }, async requestDevice() { this.asked++; throw Object.assign(new Error('No device selected.'), { name: 'NotFoundError' }); } });

console.log('\nwhich link this browser gets');
browser({ android: true, usb: bus(), serial: {} });
check('Android takes WebUSB although it has Web Serial', detectTransportKind() === 'web-usb-ftdi');
browser({ usb: bus(), serial: {} });
check('a computer takes Web Serial', detectTransportKind() === 'web-serial' && createDmeTransport() instanceof WebSerialTransport);
browser({ usb: bus(), serial: {}, search: '?transport=webusb' });
check('?transport=webusb pins the other one', createDmeTransport() instanceof WebUsbFtdiTransport);

console.log('\nthe FTDI cable');
{
    const chip = new Chip();
    const usb = bus(chip);
    browser({ android: true, usb });
    const t = new WebUsbFtdiTransport();
    await t.open();
    check('8E1, and DTR/RTS low after the reset', chip.of(4)[0] === 0x0208 && chip.of(1)[0] === 0x0300
        && chip.requests.findIndex(([r, v]) => r === 0 && v === 0) < chip.requests.findIndex(([r]) => r === 1));
    check('16 ms latency', same(chip.of(9), [16]));

    const answer = Array.from({ length: 300 }, (_, i) => i & 0xff);
    chip.line.push(...answer);
    check('no status byte is left inside a long answer', same(await t.readExact(300, 1000), answer));

    chip.echo = true;
    chip.emptyingMs = 20;
    t.purge();
    check('purge empties at once', t.bufferedLength() === 0);
    await t.write(Uint8Array.of(0x12, 0x04, 0x00, 0x16));
    check('a purge right before a write does not eat its echo', same(await t.readExact(4, 300).catch(() => []), [0x12, 0x04, 0x00, 0x16]));
    chip.emptyingMs = 0;

    chip.requests.length = 0;
    for (const baud of [38400, 125000, 9600]) await t.reopen(baud);
    check('the audited divisors go to the chip', same(chip.of(3), [0xc04e, 0x0018, 0x4138]), JSON.stringify(chip.of(3)));
    check('a baud change keeps the handle open and the lines still', t.reopenIsInPlace() && chip.opened && chip.of(1).length === 0);

    chip.refuses = 3;
    check('a refused baud change is an error', (await threw(() => t.reopen(125000)))?.name === 'DmeLinkError');
    chip.refuses = -1;
    await t.write(Uint8Array.of(7));
    check('...and the old rate still works', same(await t.readExact(1, 300).catch(() => []), [7]));

    await t.setLatencyTimer('log');
    await t.setLatencyTimer('idle');
    check('4 ms for a run, 16 after it', same(chip.of(9), [4, 16]));
    chip.refuses = 9;
    check('a chip that refuses it does not end the run', await threw(() => t.setLatencyTimer('log')) === null);
    chip.refuses = -1;

    const quiet = await threw(() => t.readExact(2, 30));
    check('a silent DME reads as before', /^Timed out waiting for 2 byte\(s\) \(received 0\)$/.test(quiet?.message), quiet?.message);

    chip.status = 0x10;
    const broken = await threw(() => t.readExact(1, 5000));
    check('a break names itself, and does not wait out the timeout', /^Serial read failed: BreakError/.test(broken?.message), broken?.message);
    check('the fault stays until the repair', t.hasReadError() && t.peekReadError()?.name === 'BreakError' && t.hasReadError());
    chip.status = 0;
    await t.recoverRead();
    await t.write(Uint8Array.of(9));
    check('the repair brings the line back', !t.hasReadError() && same(await t.readExact(1, 300).catch(() => []), [9]));

    chip.gone = true;
    await threw(() => t.readExact(1, 5000));
    check('a cable that was pulled out says so', t.peekReadError()?.name === 'NetworkError'
        && /unplug and replug/.test((await threw(() => t.recoverRead()))?.message));

    const back = new Chip();
    back.echo = true;
    usb.devices = [];
    check('nothing on the bus: refused, no chooser', /not on the USB bus/.test((await threw(() => t.reopenGranted()))?.message) && usb.asked === 0);
    usb.devices = [back];
    await t.reopenGranted();
    await t.write(Uint8Array.of(3));
    check('the cable that came back is reopened without the chooser', usb.asked === 0 && same(await t.readExact(1, 300), [3]));
    await t.close();
    check('closed', !back.opened && (await threw(() => t.write(Uint8Array.of(1))))?.name === 'DmeLinkError');

    usb.devices = [];
    check('a closed chooser stays a cancel', (await threw(() => t.open()))?.name === 'NotFoundError');
}

console.log('\nthe desktop cable');
{
    class Port {
        opens = [];
        signals = [];
        constructor(id) { this.id = id; }
        getInfo() { return { usbVendorId: 0x0403, usbProductId: this.id }; }
        async open(options) {
            if (this.gone) throw new Error('Failed to open serial port.');
            this.opens.push(options);
            this.readable = new ReadableStream({ start: (c) => { this.feed = c; } });
            this.writable = new WritableStream({ write: (chunk) => { this.feed.enqueue(chunk.slice()); } });
        }
        async close() { if (this.readable?.locked || this.writable?.locked) throw new Error('locked'); }
        async setSignals(s) { this.signals.push(s); }
    }
    const port = new Port(1);
    let picks = 0;
    const serial = { requestPort: async () => { picks++; return port; }, getPorts: async () => [stranger, twin] };
    const stranger = new Port(2);
    const twin = new Port(1);
    browser({ serial });
    const t = new WebSerialTransport();
    check('nothing to reopen before the first connect', /never connected/.test((await threw(() => t.reopenGranted()))?.message));
    await t.open();
    const o = port.opens[0];
    check('9600 8E1, lines low', o.baudRate === 9600 && o.parity === 'even' && o.dataBits === 8 && o.stopBits === 1 && o.bufferSize === 4096
        && port.signals[0].dataTerminalReady === false && port.signals[0].requestToSend === false);
    await t.write(Uint8Array.of(1, 2, 3));
    check('what arrives beyond a read is kept', same(await t.readExact(1, 300), [1]) && same(await t.readExact(2, 300), [2, 3]));
    await t.reopen(38400);
    check('a baud change says that it is not in place, and sets the lines again', !t.reopenIsInPlace() && port.opens[1].baudRate === 38400 && port.signals.length === 2);
    await t.close();
    port.gone = true;
    await t.reopenGranted();
    check('the same adapter under a new object is found, no picker, no other port', twin.opens.length === 1 && stranger.opens.length === 0 && picks === 1);
    await t.close();
}

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
