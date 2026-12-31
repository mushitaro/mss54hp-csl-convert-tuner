/**
 * A fake FTDI cable in place of `navigator.usb`, with a simulated DME on the far end. Runs inside the page,
 * before the app; `after` runs when the DME has taken a telegram.
 */
const BAUD = { 0x4138: 9600, 0xC04E: 38400, 0x0018: 125000 };
const packets = (bytes) => {
    const out = [];
    for (let at = 0; at === 0 || at < bytes.length; at += 62) out.push(0x01, 0x60, ...bytes.slice(at, at + 62));
    return new DataView(Uint8Array.from(out).buffer);
};

export function plugIn(dme, after = () => {}) {
    const gone = () => { if (dme.cut) throw new DOMException('The device was disconnected.', 'NetworkError'); };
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
            if (request === 0 && value === 1) dme.purge();
            return { status: 'ok', bytesWritten: 0 };
        },
        transferOut: async (_endpoint, data) => {
            gone();
            await dme.write(new Uint8Array(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength));
            after();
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
        addEventListener() { }, removeEventListener() { },
    } });
}
