import {
    CableError, FTDI_VENDOR_ID, WebSerialCable, WebUsbFtdiCable,
    type CableObserver, type CablePort, type LineSettings, type SerialPortLike,
} from '../mate/index';
import { browserSerial } from '../mate/browserSerial';
import { browserUsb } from '../mate/browserUsb';
import type { ByteTransport, TransportHazard } from './byteTransport';

/**
 * The cables, in the one shape the link above them takes: Mate's `CablePort`, and what TUNER needs
 * beyond it. The two USB cables are Mate's (src/lib/mate, a copy of mushitaro/mate-tsunagi); the BLE
 * dongle and the simulated cables of the scripts keep their own code and are handed over by `asCable`.
 */
export interface DmeCable extends CablePort {
    /** Opens the cable chosen at CONNECT without the picker: a run that lost its link has no tap to spend. */
    reopenGranted?(): Promise<void>;
    /** What to tell the driver once this cable is gone. */
    readonly gone?: string;
    /** See ByteTransport.refusalFor. */
    refusalFor?(hazard: TransportHazard): string | null;
    /** See ByteTransport.supportsBaud. */
    supportsBaud?(baudRate: number): boolean;
}

/**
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
export const LATENCY_MS = { log: 4, idle: 16 } as const;

const GONE = 'The USB device disconnected — unplug and replug the cable, then reconnect.';

/** A Mate cable takes its port when it is made, so every opening is a new one. This is what stays. */
abstract class UsbCable implements DmeCable {
    abstract readonly kind: string;
    abstract readonly keepsLineOnBaudChange: boolean;
    readonly gone = GONE;
    private open: CablePort | null = null;
    private observer: CableObserver | null = null;

    abstract connect(): Promise<void>;
    abstract reopenGranted(): Promise<void>;

    protected async attach(cable: CablePort): Promise<void> {
        await this.disconnect();
        await cable.connect();
        cable.observe(this.observer);
        this.open = cable;
    }

    async disconnect(): Promise<void> {
        const cable = this.open;
        this.open = null;
        await cable?.disconnect();
    }

    async send(bytes: Uint8Array): Promise<void> {
        await this.cable().send(bytes);
    }

    async take(count: number, timeoutMs: number): Promise<Uint8Array> {
        const cable = this.cable();
        try {
            return await cable.take(count, timeoutMs);
        } catch (e) {
            if (!(e instanceof CableError)) throw e;
            // The wording the BLE dongle uses too, and the triage table in the implementation notes: the
            // fault's name tells a disturbed K-line (BreakError) from a cable that has gone (NetworkError).
            const { fault, queued } = cable;
            throw new CableError(e.code, e.code === 'timeout' || !fault
                ? `Timed out waiting for ${count} byte(s) (received ${queued})`
                : `Serial read failed: ${fault.name} (${fault.message})`, e);
        }
    }

    endWait(): void {
        this.open?.endWait?.();
    }

    get queued(): number {
        return this.open?.queued ?? 0;
    }

    discard(): Uint8Array | void {
        return this.open?.discard();
    }

    get fault(): Error | null {
        return this.open?.fault ?? null;
    }

    async resume(quietMs?: number): Promise<void> {
        await this.cable().resume(quietMs).catch((e: unknown) => {
            throw new CableError('receive-failed', GONE, e);
        });
    }

    async changeBaudRate(baudRate: number): Promise<void> {
        await this.cable().changeBaudRate(baudRate);
    }

    /** Never rejects: a chip that refuses logs more slowly, and the run is what matters. */
    async setLatency(ms: number): Promise<void> {
        await this.open?.setLatency?.(ms).catch(() => { });
    }

    observe(observer: CableObserver | null): void {
        this.observer = observer;
        this.open?.observe(observer);
    }

    private cable(): CablePort {
        if (!this.open) throw new CableError('not-connected', 'The cable is not connected');
        return this.open;
    }
}

/** The desktop cable. */
export class DesktopCable extends UsbCable {
    readonly kind = 'web-serial';
    /**
     * Web Serial has no setting for the rate of an open port, so a change closes and opens it, which
     * may move DTR and RTS. The write path asks before it erases anything.
     */
    readonly keepsLineOnBaudChange = false;
    /** The port CONNECT opened, kept across disconnect() so a run can reopen it. */
    private lastPort: SerialPortLike | null = null;

    async connect(): Promise<void> {
        const serial = browserSerial();
        if (!serial) throw new CableError('unsupported-browser', 'Web Serial API is not available in this browser (Chrome/Edge desktop required).');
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
        if (!last) throw new CableError('not-connected', 'No cable to reopen: this link was never connected.');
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
        throw new CableError('not-connected',
            `The cable could not be reopened: ${failure instanceof Error ? failure.message : String(failure)}`, failure);
    }

    private async openPort(port: SerialPortLike): Promise<void> {
        await this.attach(new WebSerialCable(DS2_LINE, { requestPort: async () => port }));
        this.lastPort = port;
    }
}

/** The Android cable: an FTDI chip over WebUSB. */
export class AndroidCable extends UsbCable {
    readonly kind = 'webusb-ftdi';
    /** One control transfer on the open handle; DTR and RTS never move. */
    readonly keepsLineOnBaudChange = true;

    async connect(): Promise<void> {
        await this.attach(new WebUsbFtdiCable(DS2_LINE, { latencyMs: LATENCY_MS.idle }));
    }

    /**
     * The granted list and nothing else. A cable that dropped off the bus comes back as a new device, so
     * the one this cable held is not the thing to reopen; the grant is. The chooser needs a tap the
     * driver cannot give.
     */
    async reopenGranted(): Promise<void> {
        const granted = (await browserUsb()?.getDevices() ?? []).filter((d) => d.vendorId === FTDI_VENDOR_ID);
        if (granted.length === 0) {
            throw new CableError('not-connected', 'The cable is not on the USB bus (no FTDI device granted to this page is connected).');
        }
        await this.connect();
    }
}

/** A cable as it is, or a byte transport in the shape of one. */
export function asCable(link: DmeCable | ByteTransport): DmeCable {
    return 'take' in link ? link : new TransportCable(link);
}

class TransportCable implements DmeCable {
    readonly kind = 'transport';

    constructor(private readonly transport: ByteTransport) { }

    connect = () => this.transport.open();
    disconnect = () => this.transport.close();
    send = (bytes: Uint8Array) => this.transport.write(bytes).catch(asCableError('send-failed'));
    take = (count: number, timeoutMs: number) => this.transport.readExact(count, timeoutMs).catch((e: unknown) =>
        // A transport says "time is over" in words only; a stream that stopped has left its error behind.
        asCableError(!this.fault && e instanceof Error && e.message.startsWith('Timed out') ? 'timeout' : 'receive-failed')(e));
    discard = () => this.transport.purge();
    resume = () => this.transport.recoverRead().catch(asCableError('receive-failed'));
    changeBaudRate = (baudRate: number) => this.transport.reopen(baudRate);
    setLatency = async (ms: number) => this.transport.setLatencyTimer?.(ms === LATENCY_MS.log ? 'log' : 'idle');
    supportsBaud = (baudRate: number) => this.transport.supportsBaud?.(baudRate) ?? true;
    refusalFor = (hazard: TransportHazard) => this.transport.refusalFor?.(hazard) ?? null;
    observe = (observer: CableObserver | null) => this.transport.setTiming(observer && {
        rx: (at) => observer.arrived?.(at, 0),
        writeStart: (at) => observer.sendStarted?.(at),
        writeEnd: (at) => observer.sendFinished?.(at),
        parkStart: (at) => observer.waitStarted?.(at),
        parkEnd: (at) => observer.waitFinished?.(at),
    });

    get reopenGranted() {
        const reopen = this.transport.reopenGranted;
        return reopen && (() => reopen.call(this.transport));
    }

    get queued() {
        return this.transport.bufferedLength();
    }

    get fault() {
        return this.transport.peekReadError();
    }

    get keepsLineOnBaudChange() {
        return this.transport.reopenIsInPlace();
    }
}

function asCableError(code: 'timeout' | 'send-failed' | 'receive-failed') {
    return (e: unknown): never => {
        throw new CableError(code, e instanceof Error ? e.message : String(e), e);
    };
}
