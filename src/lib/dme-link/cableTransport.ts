import {
    CableError, FTDI_VENDOR_ID, WebSerialCable, WebUsbFtdiCable,
    type CablePort, type LineSettings, type SerialPortLike,
} from '../mate/index.ts';
import { browserSerial } from '../mate/browserSerial.ts';
import { browserUsb } from '../mate/browserUsb.ts';
import type { ByteTransport } from './byteTransport';
import type { TransferTiming } from './transferTiming';
import { DmeLinkError } from './types';

/**
 * The two USB cables: Mate (src/lib/mate, a copy of mushitaro/mate-tsunagi) behind the contract the
 * DS2 link calls. Mate moves the bytes and knows nothing of a DME; what the link needs beyond that —
 * the line settings, the words its messages are written in, reopening a cable without its picker — is
 * here.
 *
 * 8E1 is mandatory — do not "simplify" it to 8N1 while chasing line errors. DS2/MSS54 is even-parity,
 * and an 8N1 receiver faults on every byte with an even number of set bits: DS2's own address 0x12 and
 * ACK 0xA0 are two of them. DTR and RTS are held low because some K+DCAN cables gate the K-line
 * transceiver with them.
 */
const DS2_LINE: LineSettings = { baudRate: 9600, dataBits: 8, parity: 'even', stopBits: 1, dtr: false, rts: false };

/**
 * How long the FTDI chip holds a short answer, in ms. 16 is its default and stays so for bulk reads,
 * where a sweep on the car found nothing in lowering it. A datalog is many short round trips and gains
 * from 4; the price is 250 wakeups a second, so it lasts only as long as the run.
 */
const LATENCY_MS = { log: 4, idle: 16 } as const;

const GONE = 'The USB device disconnected — unplug and replug the cable, then reconnect.';

abstract class CableTransport implements ByteTransport {
    private cable: CablePort | null = null;
    private timing: TransferTiming | null = null;

    abstract open(): Promise<void>;
    abstract reopenGranted(): Promise<void>;
    abstract reopenIsInPlace(): boolean;

    /** Mate's cables take their port when they are made, so every opening is a new one. */
    protected async attach(cable: CablePort): Promise<void> {
        await this.close();
        try {
            await cable.connect();
        } catch (e) {
            throw asLinkError(e);
        }
        this.cable = cable;
        this.setTiming(this.timing);
    }

    async close(): Promise<void> {
        const cable = this.cable;
        this.cable = null;
        await cable?.disconnect();
    }

    async reopen(baudRate: number): Promise<void> {
        await this.connected().changeBaudRate(baudRate).catch(rethrow);
    }

    async write(bytes: Uint8Array): Promise<void> {
        await this.connected().send(bytes).catch(rethrow);
    }

    async readExact(length: number, timeoutMs: number): Promise<Uint8Array> {
        const cable = this.connected();
        try {
            return await cable.take(length, timeoutMs);
        } catch (e) {
            if (!(e instanceof CableError)) throw e;
            // The wording the BLE dongle's reads use too, and the triage table in the implementation notes:
            // the error's name tells a disturbed K-line (BreakError) from a cable that has gone.
            if (e.code === 'timeout') {
                throw new DmeLinkError(`Timed out waiting for ${length} byte(s) (received ${cable.queued})`, e);
            }
            const fault = cable.fault ?? e;
            throw new DmeLinkError(`Serial read failed: ${fault.name} (${fault.message})`, e);
        }
    }

    purge(): void {
        this.cable?.discard();
    }

    bufferedLength(): number {
        return this.cable?.queued ?? 0;
    }

    hasReadError(): boolean {
        return this.peekReadError() !== null;
    }

    peekReadError(): Error | null {
        return this.cable?.fault ?? null;
    }

    async recoverRead(): Promise<void> {
        // 100 ms is sized to a break on the wire, not to anything about the browser.
        await this.connected().resume(100).catch((e: unknown) => {
            throw e instanceof CableError ? asLinkError(e) : new DmeLinkError(GONE, e);
        });
    }

    setTiming(timing: TransferTiming | null): void {
        this.timing = timing;
        this.cable?.observe(timing && {
            arrived: (at) => timing.rx(at),
            sendStarted: (at) => timing.writeStart(at),
            sendFinished: (at) => timing.writeEnd(at),
            waitStarted: (at) => timing.parkStart(at),
            waitFinished: (at) => timing.parkEnd(at),
        });
    }

    /** Never rejects: a chip that refuses logs more slowly, and the run is what matters. */
    async setLatencyTimer(mode: 'log' | 'idle'): Promise<void> {
        await this.cable?.setLatency?.(LATENCY_MS[mode]).catch(() => {});
    }

    private connected(): CablePort {
        if (!this.cable) throw new DmeLinkError('The cable is not connected');
        return this.cable;
    }
}

/** The desktop cable. */
export class WebSerialTransport extends CableTransport {
    /** The port CONNECT opened, kept across close() so a run can reopen it. */
    private lastPort: SerialPortLike | null = null;

    /**
     * Web Serial has no setting for the rate of an open port, so a change closes and opens it, which
     * may move DTR and RTS. The write path asks before it erases anything.
     */
    reopenIsInPlace(): boolean {
        return false;
    }

    async open(): Promise<void> {
        const serial = browserSerial();
        if (!serial) throw new DmeLinkError('Web Serial API is not available in this browser (Chrome/Edge desktop required).');
        // Must be called from within a real user gesture (e.g. a button click handler).
        await this.openPort(await serial.requestPort());
    }

    /**
     * The port object first. After a USB re-enumeration the same adapter can come back as a new object,
     * which the granted list then holds, so the ports there with the same USB vendor and product id are
     * tried after it. Nothing else is: a port this page was never granted is not the cable the run
     * started on.
     */
    async reopenGranted(): Promise<void> {
        const last = this.lastPort as SerialPort | null;
        if (!last) throw new DmeLinkError('No cable to reopen: this link was never connected.');
        const candidates: SerialPort[] = [last];
        try {
            const want = last.getInfo();
            for (const port of await navigator.serial!.getPorts()) {
                if (port === last) continue;
                const info = port.getInfo();
                if (want.usbVendorId !== undefined && info.usbVendorId === want.usbVendorId
                    && info.usbProductId === want.usbProductId) candidates.push(port);
            }
        } catch { /* the old object is still worth trying on its own */ }
        let failure: unknown = null;
        for (const port of candidates) {
            try {
                await this.openPort(port as SerialPortLike);
                return;
            } catch (e) {
                failure = e;
            }
        }
        throw new DmeLinkError(`The cable could not be reopened: ${failure instanceof Error ? failure.message : String(failure)}`);
    }

    private async openPort(port: SerialPortLike): Promise<void> {
        await this.attach(new WebSerialCable(DS2_LINE, { requestPort: async () => port }));
        this.lastPort = port;
    }
}

/** The Android cable: an FTDI chip over WebUSB. */
export class WebUsbFtdiTransport extends CableTransport {
    /** One control transfer on the open handle; DTR and RTS never move. */
    reopenIsInPlace(): boolean {
        return true;
    }

    async open(): Promise<void> {
        await this.attach(new WebUsbFtdiCable(DS2_LINE, { latencyMs: LATENCY_MS.idle }));
    }

    /**
     * The granted list and nothing else. A cable that dropped off the bus comes back as a new device, so
     * the one this transport held is not the thing to reopen; the grant is. The chooser needs a tap the
     * driver cannot give.
     */
    async reopenGranted(): Promise<void> {
        const granted = (await browserUsb()?.getDevices() ?? []).filter((d) => d.vendorId === FTDI_VENDOR_ID);
        if (granted.length === 0) {
            throw new DmeLinkError('The cable is not on the USB bus (no FTDI device granted to this page is connected).');
        }
        await this.open();
    }
}

/** Anything that is not the cable's own error passes through: useDmeLink reads a closed picker by its name. */
function asLinkError(e: unknown): unknown {
    return e instanceof CableError ? new DmeLinkError(e.message, e) : e;
}

function rethrow(e: unknown): never {
    throw asLinkError(e);
}
