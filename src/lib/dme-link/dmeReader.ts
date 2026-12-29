import {
    CableError, Link, LinkError,
    type CableKind, type CablePort, type Gate, type LineSettings, type Peer, type Timing,
} from '../mate/index.ts';
import { mss54, mss54Peer, type UserInfo } from '../ds2-next/index.ts';
import { request } from '../ds2-next/ds2/requests.ts';
import type { ByteTransport } from './byteTransport';
import { classifyEchoMismatch } from './ds2';
import type { TransferTiming } from './transferTiming';
import { DmeLinkError, type CancelledCause } from './types';

/**
 * Everything this app asks a DME without changing it: Mate's link (src/lib/mate) for time, order and
 * repeats, the MSS54 telegrams of src/lib/ds2-next for the bytes. What writes, erases, moves a part or
 * changes the speed does not come through here; it stays in webSerialDmeLink.ts until the parts for it
 * have been tried on a bench DME.
 */

/** Commands that change nothing in the DME, so asking twice does no harm. All else is refused. */
const READS: ReadonlySet<number> = new Set([
    0x06, // memory
    0x0A, // checksums
    0x0B, // live and adaptation blocks
    0x0D, // address table
    0x90, // login
    0x9E, // keep the diagnosis open
    0x9F, // end it
]);
export const readsOnly: Gate = (_peer, body) =>
    READS.has(body[0]!) ? 'read' : { refused: `Command 0x${(body[0] ?? 0).toString(16)} is not a read` };

/**
 * The login number this app has always sent. The key is made from it, so keeping it keeps the login
 * telegrams the ones this car has accepted.
 */
const LOGIN_NUMBER = 5;

const TIMING: Timing = {
    // 500 ms is what BMW's jobs allow most requests, 2000 what they allow the login and the checksums.
    // Together that is the 2000 ms this app has always waited.
    answerMs: 500,
    lateMs: 1500,
    betweenBytesMs: 50,
    // This app used to sit out any pause inside an answer. Noise must not cost that long every time.
    betweenBytesCeilingMs: 400,
    restMs: 100,
    shownRest: {
        ms: 1,
        source: 'timing reports of this app from one car: 16,000 exchanges, median rest 1 ms or less, none unanswered',
    },
    // What the adaptation reads have always allowed a DME that says it is working.
    busy: { everyMs: 150, forMs: 2000 },
};

const LINE: LineSettings = { baudRate: 9600, dataBits: 8, parity: 'even', stopBits: 1, dtr: false, rts: false };

/** How often a read is sent in all. A sample must not hold up the next one; an image must not start over. */
export const TRIES = { sample: 2, single: 3, image: 5 } as const;

export class DmeReader {
    private readonly link: Link;
    private peer: Peer;
    private readonly cable: TransportCable;
    private readonly timing: TransferTiming;

    constructor(transport: ByteTransport, timing: TransferTiming, onNote: (text: string) => void) {
        this.timing = timing;
        this.cable = new TransportCable(transport, timing);
        this.peer = newPeer();
        this.link = new Link({
            cable: this.cable,
            wire: { line: LINE, returnsOwnBytes: true, deliveryMs: transport.deliveryMs ?? CABLE_DELIVERY_MS },
            gate: readsOnly,
            readTries: TRIES.single,
            onEvent: (event) => {
                if (event.kind === 'repeat') timing.retry();
                if (event.kind === 'rest-raised') onNote(`LINK answers went missing: rest ${event.fromMs} ms -> ${event.toMs} ms until the next connect`);
            },
        });
    }

    /** Logs in whether or not it was done before: a session can lapse without a sign. */
    async login(): Promise<void> {
        // To the link this is a DME it has not talked to, so it logs in first. `Link.end` would do the same,
        // but tell the DME to end the diagnosis, which this app does only when asked to.
        this.peer = newPeer();
        await this.ask(request.keepDiagnosis(), 'Login', TRIES.single);
    }

    /** One telegram. `count` is limited by what fits into it, not by what the DME would allow. */
    memory(segment: number, address: number, count: number, tries: number, signal?: AbortSignal): Promise<Uint8Array> {
        return this.ask(request.memory(segment, address, count), `Memory read at 0x${address.toString(16)}`, tries, signal);
    }

    block(selection: number, what: string, tries: number): Promise<Uint8Array> {
        return this.ask(request.liveBlock(selection), what, tries);
    }

    addresses(): Promise<mss54.SystemAddresses> {
        return this.run('Address table read', (talk) => mss54.systemAddresses(talk));
    }

    programReference(addresses: mss54.SystemAddresses): Promise<mss54.ProgramReference> {
        return this.run('Program reference read', (talk) => mss54.programReference(talk, addresses));
    }

    userInfo(addresses: mss54.SystemAddresses): Promise<UserInfo<mss54.UserInfoEntry>> {
        return this.run('User info read', (talk) => mss54.userInfo(talk, addresses));
    }

    checksums(): Promise<mss54.Checksums> {
        return this.run('Encoding checksum query', (talk) => mss54.checksums(talk));
    }

    /** A heartbeat: asked once, so that it never keeps a real request waiting. */
    async keepAlive(): Promise<void> {
        await this.ask(request.keepDiagnosis(), 'Keep-alive', 1);
    }

    async endDiagnosis(): Promise<void> {
        await this.ask(request.endDiagnosis(), 'End of diagnosis', TRIES.single);
        this.peer = newPeer();
    }

    close(): void {
        this.link.close();
    }

    /** The answer without its status byte, which the peer has judged by then. */
    private ask(body: Uint8Array, what: string, tries: number, signal?: AbortSignal): Promise<Uint8Array> {
        return this.run(what, async (talk) => (await talk.read(body, { tries, signal })).slice(1));
    }

    private async run<T>(what: string, work: (talk: ReturnType<Link['talkTo']>) => Promise<T>): Promise<T> {
        try {
            const result = await work(this.link.talkTo(this.peer));
            // Not now: the link listens for a moment after an answer, and that is time between exchanges.
            this.timing.exchangeEnd(this.cable.lastTakenAt);
            return result;
        } catch (e) {
            throw this.explain(e, what);
        }
    }

    private explain(error: unknown, asked: string): DmeLinkError {
        if (!(error instanceof LinkError)) return new DmeLinkError(`${asked}: ${messageOf(error)}`, error);
        // The link wraps what went wrong while it logged in. The request itself was never sent then.
        const e = duringLogin(error) ?? error;
        const what = e === error ? asked : 'Login';
        if (e.code === 'cancelled') return new DmeLinkError('Read cancelled', { kind: 'cancelled' } satisfies CancelledCause);
        if (e.code === 'declined') {
            const status = e.reply?.[0];
            const said = status === undefined ? '' : ` (status 0x${status.toString(16)}${status === 0xA1 ? ' — still BUSY after retrying' : ''})`;
            return new DmeLinkError(`${what} rejected by DME${said}`, error);
        }
        const echo = e.code === 'not-returned' ? this.cable.damagedEcho() : null;
        if (echo) {
            // The analysis goes along as data: the dialog offers a physical check for an electrical fault
            // instead of a retry that cannot help.
            const analysis = classifyEchoMismatch(echo.sent, echo.got);
            return new DmeLinkError(`${what}: unexpected K-line echo — ${analysis.verdict}`, analysis);
        }
        return new DmeLinkError(`${what}: ${e.message}`, e);
    }
}

/** Whether the DME understood a read and said no, as opposed to a line that did not carry it. */
export function wasDeclined(e: unknown): boolean {
    return e instanceof DmeLinkError && e.cause instanceof LinkError && e.cause.code === 'declined' && !duringLogin(e.cause);
}

const loginErrors = new WeakSet<object>();
const duringLogin = ({ cause }: LinkError): LinkError | null =>
    (cause instanceof LinkError && loginErrors.has(cause) ? cause : null);

function newPeer(): Peer {
    const peer = mss54Peer({ login: true, loginNumber: () => LOGIN_NUMBER, timing: TIMING });
    return {
        ...peer,
        prepare: async (talk) => {
            try {
                await peer.prepare!(talk);
            } catch (e) {
                if (e instanceof LinkError) loginErrors.add(e);
                throw e;
            }
        },
    };
}

/** The FTDI chip's own default for holding a short answer. Web Serial offers no way to change or ask it. */
const CABLE_DELIVERY_MS = 16;

/** The transports time their waits with `Date.now`, whose whole milliseconds can end a wait a little early. */
const CLOCK_SLACK_MS = 3;

/**
 * This app's byte transports as Mate's link wants a cable. The link needs only the bytes; opening, closing
 * and the speed stay with webSerialDmeLink.ts, because the writing path works on the same transport.
 */
class TransportCable implements CablePort {
    readonly kind: CableKind = 'web-serial';
    readonly keepsLineOnBaudChange: boolean;
    lastTakenAt = 0;

    private readonly transport: ByteTransport;
    private readonly timing: TransferTiming;
    private sent: Uint8Array = new Uint8Array(0);
    private back: number[] = [];

    constructor(transport: ByteTransport, timing: TransferTiming) {
        this.transport = transport;
        this.timing = timing;
        this.keepsLineOnBaudChange = transport.reopenIsInPlace();
    }

    /** What was sent last and what the wire gave back for it, when those differ. */
    damagedEcho(): { sent: Uint8Array; got: Uint8Array } | null {
        if (this.back.length < this.sent.length || this.sent.every((b, i) => b === this.back[i])) return null;
        return { sent: this.sent, got: Uint8Array.from(this.back) };
    }

    async send(bytes: Uint8Array): Promise<void> {
        this.sent = bytes.slice();
        this.back = [];
        this.timing.exchangeStart(performance.now());
        this.timing.label(nameOf(bytes));
        try {
            await this.transport.write(bytes);
        } catch (e) {
            throw new CableError('send-failed', messageOf(e), e);
        }
    }

    async take(count: number, timeoutMs: number): Promise<Uint8Array> {
        let bytes: Uint8Array;
        const until = performance.now() + timeoutMs;
        try {
            bytes = await this.transport.readExact(count, timeoutMs);
        } catch (e) {
            // A transport reports a silence and a cable that is gone with the same kind of error. Only the
            // silence takes its whole time.
            const waited = !this.transport.hasReadError() && performance.now() >= until - CLOCK_SLACK_MS;
            throw new CableError(waited ? 'timeout' : 'receive-failed', messageOf(e), e);
        }
        this.lastTakenAt = performance.now();
        if (this.back.length < this.sent.length) {
            this.back.push(...bytes);
            if (this.back.length >= this.sent.length) this.timing.echoComplete(this.lastTakenAt);
        }
        return bytes;
    }

    get queued(): number {
        return this.transport.bufferedLength();
    }

    discard(): void {
        this.transport.purge();
    }

    get fault(): Error | null {
        return this.transport.peekReadError();
    }

    resume(): Promise<void> {
        return this.transport.recoverRead();
    }

    connect(): Promise<void> {
        return this.transport.open();
    }

    disconnect(): Promise<void> {
        return this.transport.close();
    }

    changeBaudRate(baudRate: number): Promise<void> {
        return this.transport.reopen(baudRate);
    }

    observe(): void {
        // Arrival times go from the transport to the timing report directly (ByteTransport.setTiming).
    }
}

/** Short, stable names: they are keys in the stored timing reports and get compared across runs. */
function nameOf(telegram: Uint8Array): string {
    const [, , command, ...rest] = telegram;
    if (command === 0x0B) return `block${rest[0]}`;
    if (command === 0x06) return `ram${rest[4]}`;
    return `ctrl0x${command!.toString(16).padStart(2, '0')}`;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
