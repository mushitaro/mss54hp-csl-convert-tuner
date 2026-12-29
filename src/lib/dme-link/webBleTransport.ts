import { DmeLinkError } from './types';
import { BufferedByteTransport } from './bufferedByteTransport';
import type { ByteTransport, TransportHazard } from './byteTransport';
import {
    DONGLE_BAUDS, DONGLE_INFO, DONGLE_NOTIFY, DONGLE_PROTOCOL, DONGLE_SERVICE, DONGLE_WRITE, SMALLEST_WRITE,
    encodeFrame, encodeLine, encodePurge, lineErrorName, parseEvent, parseInfo, type DongleInfo,
} from './bleDongle';

/**
 * The K-line through TSUNAGI's own BLE dongle (`dongle/`), for the iPhone.
 *
 * iOS gives a web page neither Web Serial nor WebUSB, so no cable can reach a DME there. What it does
 * have — in Bluefy, a browser that implements Web Bluetooth; Safari does not — is BLE. The dongle is
 * a byte pipe: DS2 stays in `webSerialDmeLink.ts`, and this file is only another way for the same
 * bytes to travel.
 *
 * What a radio adds to the problem, and where each part is dealt with:
 *
 *   - **A frame may arrive in pieces.** The dongle holds a frame until it is whole and then sends it
 *     without a gap, or does not send it at all.
 *   - **Bytes are still in the air when the link says purge.** Every notification carries the epoch
 *     it belongs to, and `purge()` starts a new one. That is what lets `purge()` stay synchronous,
 *     as the contract demands, over a link where nothing else is.
 *   - **A notification can be lost.** They are numbered, and a gap latches an error instead of
 *     passing a shortened response to the DS2 layer.
 *   - **A write may never settle.** Every wait has a limit, and one that runs out ends the
 *     connection: a radio in an unknown state is a lost link, not a slow one.
 */

/**
 * Whether this link may erase flash, or move the cams of a running engine. **False until it has been
 * proven on a bench DME** — dongle/README.md has the procedure and what has to pass.
 *
 * The erase comes before the write on every path that has one, so the thing that must not happen is
 * the link dying in between. A cable has been through that on this car. The radio has not, and it can
 * also be ended by things a cable cannot: the phone's screen locking, a call, the browser going to
 * the background. A constant rather than a setting, because "I have seen it work" is a statement
 * about this code and this board, not a preference of whoever is holding the phone.
 */
export const BLE_HAZARDS_PROVEN = false;

/** Long enough for a person to read the pairing sheet and tap it. */
const PAIRING_TIMEOUT_MS = 60_000;
/** Everything else, and all of a reconnect: the phone is already paired by then. */
const STEP_TIMEOUT_MS = 8_000;
/** The other two backends' settle, sized to the break condition on the wire rather than to the host. */
const BREAK_SETTLE_MS = 100;

class BleLineError extends Error {
    constructor(name: string, message: string) {
        super(message);
        this.name = name;
    }
}

export class WebBleTransport extends BufferedByteTransport implements ByteTransport {
    /** One connection interval as iOS commonly sets it. Estimated: no dongle has been timed yet. */
    readonly deliveryMs = 30;

    private device: BluetoothDevice | null = null;
    private writer: BluetoothRemoteGATTCharacteristic | null = null;
    private notifier: BluetoothRemoteGATTCharacteristic | null = null;
    private info: DongleInfo | null = null;
    private writeSize = SMALLEST_WRITE;
    /** Which purge the bytes now arriving belong to. 1..255; the dongle starts a connection at 0, so
     *  nothing it sends before our first LINE can be taken for ours. */
    private epoch = 0;
    private nextSeq = 0;
    /** GATT allows one operation at a time, and a browser rejects the second rather than queueing it. */
    private queue: Promise<void> = Promise.resolve();
    private lineWaiter: { epoch: number; resolve: (baud: number) => void; reject: (e: Error) => void } | null = null;
    /** Rejects whatever is being waited for when the connection ends. */
    private lost: { promise: Promise<never>; fail: (e: Error) => void } | null = null;

    static isSupported(): boolean {
        return typeof navigator !== 'undefined' && !!navigator.bluetooth;
    }

    refusalFor(hazard: TransportHazard): string | null {
        if (BLE_HAZARDS_PROVEN) return null;
        return hazard === 'erase'
            ? 'Erasing and writing flash over the BLE dongle is locked until it has been proven on a bench DME. '
                + 'Nothing was sent. Use the K+DCAN cable for this.'
            : 'Commanding the cams over the BLE dongle is locked until it has been proven on a bench DME. '
                + 'Nothing was sent. Use the K+DCAN cable for this.';
    }

    async open(): Promise<void> {
        if (!WebBleTransport.isSupported()) {
            throw new DmeLinkError('Web Bluetooth is not available in this browser (on an iPhone, open the page in Bluefy).');
        }
        // Not wrapped: dismissing the chooser rejects with NotFoundError, which useDmeLink reads as
        // the user changing their mind rather than as a failure.
        const device = await navigator.bluetooth!.requestDevice({ filters: [{ services: [DONGLE_SERVICE] }] });
        await this.openDevice(device, PAIRING_TIMEOUT_MS);
    }

    /** The dongle this transport last held, without the chooser. A phone out of range waits for the
     *  whole step limit and then fails, and the run counts that as one attempt. */
    async reopenGranted(): Promise<void> {
        const device = this.device;
        if (!device) throw new DmeLinkError('No BLE dongle has been chosen on this page yet.');
        await this.close();
        await this.openDevice(device, STEP_TIMEOUT_MS);
    }

    private async openDevice(device: BluetoothDevice, pairingMs: number): Promise<void> {
        const gatt = device.gatt;
        if (!gatt) throw new DmeLinkError('This Bluetooth device offers no GATT server.');
        this.device = device;
        this.arm();
        device.addEventListener('gattserverdisconnected', this.onDisconnected);
        try {
            await this.within(gatt.connect(), STEP_TIMEOUT_MS, 'connecting to the dongle');
            const service = await this.within(gatt.getPrimaryService(DONGLE_SERVICE), STEP_TIMEOUT_MS, 'finding the dongle\'s service');
            const writer = await this.within(service.getCharacteristic(DONGLE_WRITE), STEP_TIMEOUT_MS, 'finding the dongle\'s service');
            const notifier = await this.within(service.getCharacteristic(DONGLE_NOTIFY), STEP_TIMEOUT_MS, 'finding the dongle\'s service');
            const infoChar = await this.within(service.getCharacteristic(DONGLE_INFO), STEP_TIMEOUT_MS, 'finding the dongle\'s service');

            // The first encrypted access, and so the moment the phone asks to pair. Before the
            // notifications rather than after: subscribing is a descriptor write, and how a phone
            // behaves when THAT is refused for want of a key is the less travelled road.
            const raw = await this.within(infoChar.readValue(), pairingMs, 'pairing with the dongle').catch((e: Error) => {
                throw new DmeLinkError(
                    'The dongle did not accept this phone. The first time, hold the dongle\'s button until its LED blinks quickly (3 s), '
                    + `then connect again within a minute. (${e.message})`);
            });
            const info = parseInfo(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
            if (info.protocol !== DONGLE_PROTOCOL) {
                throw new DmeLinkError(
                    `This dongle speaks protocol ${info.protocol} (firmware ${info.firmware}) and this app speaks ${DONGLE_PROTOCOL}. `
                    + 'Flash the firmware that belongs to this version of the app.');
            }
            this.info = info;
            this.writeSize = info.writeSize;

            notifier.addEventListener('characteristicvaluechanged', this.onNotification);
            this.notifier = notifier;
            await this.within(notifier.startNotifications(), STEP_TIMEOUT_MS, 'subscribing to the dongle');
            this.writer = writer;
            this.pumpActive = true;
            this.pumpError = null;
            await this.setLine(9600);
        } catch (e) {
            // The device is kept: a run that is reconnecting tries the same one again.
            await this.close();
            throw e;
        }
    }

    /** What the connected dongle said about itself, or null. */
    dongleInfo(): DongleInfo | null {
        return this.info;
    }

    async close(): Promise<void> {
        this.pumpActive = false;
        this.releaseWaiter();
        this.notifier?.removeEventListener('characteristicvaluechanged', this.onNotification);
        this.device?.removeEventListener('gattserverdisconnected', this.onDisconnected);
        this.writer = null;
        this.notifier = null;
        this.info = null;
        this.writeSize = SMALLEST_WRITE;
        this.fail(new DmeLinkError('The connection to the dongle was closed.'));
        this.queue = Promise.resolve();
        // Also what cancels a connect() still waiting for a dongle that is not there.
        try { this.device?.gatt?.disconnect(); } catch { }
        this.clearBuffer();
    }

    reopenIsInPlace(): boolean {
        return true;
    }

    supportsBaud(baudRate: number): boolean {
        return DONGLE_BAUDS.includes(baudRate);
    }

    /** Changes the rate of the dongle's UART. The connection, and the line, are not disturbed. */
    async reopen(baudRate: number): Promise<void> {
        if (!this.writer) throw new DmeLinkError('The BLE dongle is not connected');
        await this.setLine(baudRate);
        this.pumpError = null;
    }

    private async setLine(baudRate: number): Promise<void> {
        if (!this.supportsBaud(baudRate)) {
            throw new DmeLinkError(
                `Unsupported baud rate ${baudRate} for the BLE dongle (supported: ${DONGLE_BAUDS.join(', ')})`);
        }
        const epoch = this.beginEpoch();
        const answered = new Promise<number>((resolve, reject) => { this.lineWaiter = { epoch, resolve, reject }; });
        // Marked as handled: if the write below fails first, nobody is left waiting on this one.
        answered.catch(() => { });
        await this.send(encodeLine(epoch, baudRate));
        const got = await this.within(answered, STEP_TIMEOUT_MS, 'setting the K-line rate');
        if (got !== baudRate) throw new DmeLinkError(`The dongle set ${got} baud when asked for ${baudRate}`);
    }

    async write(bytes: Uint8Array): Promise<void> {
        if (!this.writer) throw new DmeLinkError('The BLE dongle is not connected');
        const writes = encodeFrame(bytes, this.writeSize);
        this.timing?.writeStart(performance.now());
        for (const w of writes) await this.send(w);
        this.timing?.writeEnd(performance.now());
    }

    /**
     * Empties the buffer and tells the dongle to forget what it holds, without waiting for it.
     *
     * Synchronous by contract. The new epoch counts from this line on, so a response already on its
     * way through the air is dropped when it lands; the dongle's own purge follows in the queue,
     * ahead of anything sent later. Bytes the car sends after that carry the new epoch and ARE
     * delivered — `drainUntilQuiet` depends on seeing a late response arrive.
     */
    purge(): void {
        const epoch = this.beginEpoch();
        if (!this.writer) return;
        // A failure here ends the connection or shows up on the next write; it has no caller to tell.
        void this.send(encodePurge(epoch)).catch(() => { });
    }

    async recoverRead(): Promise<void> {
        this.assertUp();
        this.releaseWaiter();
        await new Promise(r => setTimeout(r, BREAK_SETTLE_MS)); // let the break / idle condition settle
        this.assertUp();
        await this.send(encodePurge(this.beginEpoch()));
        this.pumpError = null;
    }

    private assertUp(): void {
        if (!this.writer || !this.device?.gatt?.connected) {
            throw new DmeLinkError('The BLE dongle disconnected — keep the phone near it and the screen on, then reconnect.');
        }
    }

    private beginEpoch(): number {
        this.clearBuffer();
        this.epoch = this.epoch === 255 ? 1 : this.epoch + 1;
        this.nextSeq = 0;
        return this.epoch;
    }

    private onNotification = (event: Event): void => {
        const value = (event.target as BluetoothRemoteGATTCharacteristic).value;
        if (!value) return;
        const e = parseEvent(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
        // Another epoch: it was in the air when we purged.
        if (!e || e.epoch !== this.epoch) return;

        if (e.seq !== this.nextSeq) {
            // Whatever is missing was part of a response, and there is no telling which part.
            this.latchFirst(new BleLineError('BufferOverrunError',
                `${(e.seq - this.nextSeq) & 0xFF} notification(s) from the dongle were lost`));
            return;
        }
        this.nextSeq = (e.seq + 1) & 0xFF;

        switch (e.kind) {
            case 'rx':
                // After a fault the stream has stopped, as it does on the other two backends, until
                // recoverRead starts it again.
                if (!this.pumpError && e.bytes.length > 0) this.receive(e.bytes);
                return;
            case 'lineError': {
                const { name, message } = lineErrorName(e.bits);
                this.latchFirst(new BleLineError(name, message));
                return;
            }
            case 'lineOk':
                this.settleLine(w => w.resolve(e.baud));
                return;
            case 'reject': {
                const error = new BleLineError('DongleRejected', `The dongle did not carry out the last write: ${e.reason}`);
                if (this.lineWaiter) this.settleLine(w => w.reject(error));
                else this.latchFirst(error);
            }
        }
    };

    /** Keeps the first fault, except that a break replaces the framing error it arrived as. The
     *  dongle's UART reports the two separately and in that order. */
    private latchFirst(error: Error): void {
        if (this.pumpError && !(error.name === 'BreakError' && this.pumpError.name === 'FramingError')) return;
        this.latch(error);
    }

    private settleLine(settle: (w: NonNullable<WebBleTransport['lineWaiter']>) => void): void {
        const w = this.lineWaiter;
        if (!w || w.epoch !== this.epoch) return;
        this.lineWaiter = null;
        settle(w);
    }

    private onDisconnected = (): void => {
        this.fail(new BleLineError('NetworkError', 'The BLE dongle disconnected'));
    };

    private arm(): void {
        let fail!: (e: Error) => void;
        const promise = new Promise<never>((_, reject) => { fail = reject; });
        promise.catch(() => { });
        this.lost = { promise, fail };
    }

    /** The link is over: everyone waiting on it hears so now rather than at their own timeout. */
    private fail(error: Error): void {
        this.writer = null;
        this.lineWaiter = null;
        this.lost?.fail(error);
        if (this.pumpActive) this.latch(error);
    }

    /** One GATT write, after every earlier one. */
    private send(bytes: Uint8Array): Promise<void> {
        const run = this.queue.then(async () => {
            const writer = this.writer;
            if (!writer) throw new DmeLinkError('The BLE dongle is not connected');
            // The buffer is copied: `bytes` may be a view, and some implementations have sent the
            // whole ArrayBuffer behind one.
            const value = Uint8Array.from(bytes);
            await this.within(
                writer.writeValueWithResponse ? writer.writeValueWithResponse(value) : writer.writeValue(value),
                STEP_TIMEOUT_MS, 'writing to the dongle');
        });
        this.queue = run.catch(() => { });
        return run;
    }

    /**
     * Waits for one step of the radio, or for the link to end, or for the limit.
     *
     * Running out ends the connection. The step may still complete later, and a frame that reaches
     * the car after the DS2 layer has given up on it is worse than a link that has to be reopened.
     */
    private async within<T>(step: Promise<T>, limitMs: number, doing: string): Promise<T> {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const limit = new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
                const error = new BleLineError('NetworkError', `Timed out ${doing} (${limitMs / 1000} s)`);
                this.fail(error);
                try { this.device?.gatt?.disconnect(); } catch { }
                reject(error);
            }, limitMs);
        });
        try {
            return await Promise.race([step, this.lost!.promise, limit]);
        } finally {
            clearTimeout(timer);
        }
    }
}
