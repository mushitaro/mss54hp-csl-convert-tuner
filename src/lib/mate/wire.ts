import { sameBytes } from './gate.ts';
import { asError, quiet } from './inbox.ts';
import { LinkError, type Outcome } from './linkError.ts';
import type { Meter } from './meter.ts';
import type { Frame, Peer } from './peer.ts';
import { CableError, type CablePort, type LineSettings } from './port.ts';

export interface WireSettings {
    readonly line: LineSettings;
    /** Whether everything that is sent comes back first, as on a single wire used both ways. */
    readonly returnsOwnBytes: boolean;
    /**
     * Longest time the cable and the browser may hold bytes that have already arrived. It is added
     * to every wait, so that a slow cable is not taken for a silent device.
     */
    readonly deliveryMs: number;
}

/** The names both cables give to a disturbed line. Anything else means the cable is gone. */
const LINE_FAULTS = new Set(['BreakError', 'FramingError', 'ParityError', 'BufferOverrunError']);
/** A timer this late was held up by a busy page, and the bytes were held up with it. */
const PAGE_STALLED_MS = 20;
/** How long the wire may keep talking before it counts as disturbed. */
const NEVER_QUIET_MS = 3000;

/**
 * One request and its answer on a cable: no repeats, no queue. It leaves the line in a known state
 * after every failure, which is what makes repeating safe for the layer above.
 */
export class Wire {
    private readonly cable: CablePort;
    private readonly settings: WireSettings;
    private readonly meter: Meter;
    private baudRate: number;
    /** When the line was last heard, in `performance.now()` time, and who was talked to then. */
    private heardAt = -Infinity;
    private heardWith: Peer | null = null;
    /** Answers to requests that were sent may still come, this many at most and until then. */
    private owed = 0;
    private owedUntil = -Infinity;
    /** Requests to a device that went unanswered while the same question was being repeated. */
    private readonly unanswered = new Map<Peer, { body: Uint8Array; count: number; firstAt: number; lastAt: number }>();
    /** What arrived of the last message that was waited for, whole or not. */
    private lastSeen: Uint8Array = new Uint8Array(0) as Uint8Array;
    /** The silence each device has been seen to need inside a message, where that is more than documented. */
    private readonly pauses = new Map<Peer, number>();

    constructor(cable: CablePort, settings: WireSettings, meter: Meter) {
        this.cable = cable;
        this.settings = settings;
        this.meter = meter;
        this.baudRate = settings.line.baudRate;
    }

    /** Forgets what the last connection was waiting for. */
    async restart(): Promise<void> {
        this.owed = 0;
        this.owedUntil = -Infinity;
        this.unanswered.clear();
        this.heardAt = -Infinity;
        this.heardWith = null;
        // The cable opens again at the last speed; the other side is addressed at the first one.
        if (this.baudRate !== this.settings.line.baudRate) await this.changeBaudRate(this.settings.line.baudRate);
    }

    async changeBaudRate(baudRate: number): Promise<void> {
        try {
            await this.cable.changeBaudRate(baudRate);
        } catch (e) {
            throw this.translate(e, 'unknown');
        }
        this.baudRate = baudRate;
    }

    /**
     * Sends one message and returns the message that answers it.
     *
     * `mayGo` is asked at the last moment, after every wait: what was allowed when a request was
     * queued may not be allowed when its turn comes.
     *
     * `changes` says that the message changes the device: then nothing is taken on trust about what
     * a damaged answer was. With `once`, whatever the device says to this request is returned as it is: busy and refused
     * too. The caller reads the meaning, and nothing here waits for a better answer.
     */
    async exchange(
        peer: Peer,
        body: Uint8Array,
        times: { restMs: number; answerMs?: number; once?: boolean; changes?: boolean },
        mayGo: () => void,
    ): Promise<Frame> {
        const { restMs } = times;
        const answerMs = times.answerMs ?? peer.timing.answerMs;
        const lateMs = peer.timing.lateMs ?? peer.timing.answerMs;
        const message = peer.framing.encode(peer.address, body);
        try {
            const before = this.unanswered.get(peer);
            if (before && !sameBytes(before.body, body)) {
                // That question was given up, and its answers could now meet this one. The moment to be
                // careful is cheap here: the device is in trouble anyway. It gets one more listening time.
                this.owed = before.count;
                this.owedUntil = before.lastAt + 2 * (answerMs + lateMs);
                this.unanswered.delete(peer);
            }
            await this.waitOutOwed(peer);
            await this.rest(this.heardWith === peer ? restMs : (peer.timing.afterOthersMs ?? peer.timing.restMs));
            this.heardWith = peer;
            if (this.cable.fault) await this.recoverLine();
            if (this.cable.queued > 0) {
                // Nobody was asked anything. Either noise, or an answer that came later than `lateMs`.
                this.meter.strayed(this.cable.queued);
                this.cable.discard();
            }
            mayGo();
        } catch (e) {
            // Nothing of this request has left yet, whatever went wrong while the line was made ready.
            const error = this.translate(e, 'not-sent');
            if (error.outcome === 'not-sent') throw error;
            throw new LinkError(error.code, error.message, { outcome: 'not-sent', cause: error });
        }

        let outcome: Outcome = 'unknown';
        const startedAt = performance.now();
        try {
            await this.cable.send(message);
            if (this.settings.returnsOwnBytes) await this.takeOwnBytes(message, peer);
            const sentAt = performance.now();
            const onTheWay = this.settings.returnsOwnBytes ? 0 : message.length * this.byteMs;

            const busyUntil = sentAt + (peer.timing.busy?.forMs ?? 0);
            let firstMs = onTheWay + answerMs + lateMs;
            for (;;) {
                const { frame, total } = await this.takeFrame(peer, firstMs);
                if (performance.now() - sentAt > onTheWay + answerMs + total * this.byteMs + this.settings.deliveryMs) this.meter.late();
                const judgement = peer.judge(body, frame);
                if (judgement === 'unrelated') {
                    throw new LinkError('broken-answer', `${peer.name} sent something that answers another request`, { outcome });
                }
                outcome = 'answered';
                if (times.once) {
                    if (await this.moreFollows()) {
                        throw new LinkError('broken-answer', `More bytes followed the answer of ${peer.name}`, { outcome: 'unknown' });
                    }
                    const now = performance.now();
                    this.meter.answered({
                        totalMs: now - startedAt,
                        waitMs: Math.max(0, now - sentAt - total * this.byteMs),
                        wireMs: (message.length + total) * this.byteMs,
                        bytes: message.length + total,
                    });
                    return frame;
                }
                if (judgement === 'wait' && peer.timing.busy && performance.now() < busyUntil) {
                    outcome = 'unknown';
                    firstMs = busyUntil - performance.now();
                    continue;
                }
                if (judgement !== 'answer') {
                    const said = judgement === 'declined' ? 'refused the request' : 'is busy';
                    throw new BusyOrDeclined(judgement === 'ask-again', `${peer.name} ${said}`, frame.body);
                }
                // One check byte passes one damaged message in 256. Stray bytes inside a message push its
                // end out of it, and those are caught here: nothing may follow a whole message.
                // Unless the same question went unanswered before: then its other answers may follow.
                if (!this.unanswered.has(peer) && (await this.moreFollows())) {
                    throw new LinkError('broken-answer', `More bytes followed the answer of ${peer.name}`, { outcome: 'unknown' });
                }
                const now = performance.now();
                const earlier = this.unanswered.get(peer);
                if (earlier) {
                    // This may be the answer to the first of several sends of the same question. If the
                    // device answers each of them, as late as this one, the others are still to come,
                    // and they must not meet another question.
                    this.owed = earlier.count;
                    this.owedUntil = earlier.lastAt + (now - earlier.firstAt) + answerMs;
                    this.unanswered.delete(peer);
                }
                const wireMs = (message.length + total) * this.byteMs;
                this.meter.answered({
                    totalMs: now - startedAt,
                    waitMs: Math.max(0, now - sentAt - total * this.byteMs),
                    wireMs,
                    bytes: message.length + total,
                });
                return frame;
            }
        } catch (e) {
            const error = this.translate(e, outcome);
            this.meter.failed(error.code);
            // The request may have arrived, and its answer was not seen whole. After a silence that
            // lasted the whole time nothing is owed; after anything else the answer can still come.
            // That includes a damaged message: it may have been stray bytes, with the answer behind
            // them. Only the device's protocol can tell (`isOwn`), and for a message that changes
            // the device the link does not rely on that either.
            const damaged = error.code === 'cut-short' || error.code === 'broken-answer';
            const wasTheAnswer = damaged && !times.once && !times.changes && peer.isOwn?.(this.lastSeen) === true;
            if (error.outcome === 'unknown' && !wasTheAnswer && (damaged || error.code === 'not-returned' || error.code === 'line-disturbed')) {
                this.owed = 1;
                this.owedUntil = startedAt + message.length * this.byteMs + answerMs + lateMs;
            }
            if (error.code === 'no-answer' && times.once) {
                // It will not be asked again, so there is no repeat for a late answer to meet. Whatever
                // is asked next waits one more listening time, and what comes in it is thrown away.
                this.owed = 1;
                this.owedUntil = performance.now() + answerMs + lateMs;
            } else if (error.code === 'no-answer') {
                const earlier = this.unanswered.get(peer);
                this.unanswered.set(peer, { body, count: (earlier?.count ?? 0) + 1, firstAt: earlier?.firstAt ?? startedAt, lastAt: startedAt });
            }
            throw error;
        }
    }

    /**
     * Whether another byte comes right behind a message. It waits as long as the cable can hold a
     * byte back; the rest before the next request runs meanwhile, so this costs little.
     */
    private async moreFollows(): Promise<boolean> {
        if (this.cable.queued > 0) return true;
        try {
            await this.cable.take(1, this.settings.deliveryMs + 2 * this.byteMs);
            return true;
        } catch (e) {
            if (e instanceof CableError && e.code === 'timeout') return false;
            throw e;
        }
    }

    /** Clears the line after a failed exchange, so that the next one starts clean. */
    async settle(peer: Peer, after: LinkError): Promise<void> {
        if (this.cable.fault) await this.recoverLine();
        const more = await this.untilQuiet(this.silenceMs(peer), this.silenceMs(peer));
        const ceiling = peer.timing.betweenBytesCeilingMs;
        if (after.code === 'cut-short' && more > 0 && ceiling !== undefined) {
            // It had not finished: it paused for longer than expected. Next time, wait longer.
            const now = this.pauses.get(peer) ?? peer.timing.betweenBytesMs;
            this.pauses.set(peer, Math.min(Math.max(ceiling, peer.timing.betweenBytesMs), now * 2));
        }
    }

    /** The silence this device gets inside a message right now, in milliseconds. */
    pauseOf(peer: Peer): number {
        return this.pauses.get(peer) ?? peer.timing.betweenBytesMs;
    }

    private get byteMs(): number {
        const { dataBits, parity, stopBits } = this.settings.line;
        return ((1 + dataBits + (parity === 'none' ? 0 : 1) + stopBits) * 1000) / this.baudRate;
    }

    /** A silence this long means that nothing more of the message is coming. */
    private silenceMs(peer: Peer): number {
        return this.pauseOf(peer) + this.settings.deliveryMs;
    }

    private async rest(restMs: number): Promise<void> {
        const left = this.heardAt + restMs - performance.now();
        if (left <= 0) return;
        const from = performance.now();
        await quiet(Math.ceil(left));
        this.meter.rested(performance.now() - from);
    }

    private async takeOwnBytes(message: Uint8Array, peer: Peer): Promise<void> {
        const back = await this.collect(message.length, message.length * this.byteMs + this.silenceMs(peer), peer, 0).catch(
            (e: unknown) => {
                if (e instanceof LinkError && (e.code === 'no-answer' || e.code === 'cut-short')) {
                    throw new LinkError('not-returned', 'The wire did not return what was sent. Is the cable plugged into the car, and the ignition on?', { outcome: 'unknown' });
                }
                throw e;
            },
        );
        if (!sameBytes(back, message)) {
            throw new LinkError('not-returned', 'The wire returned something else than what was sent', { outcome: 'unknown' });
        }
    }

    private async takeFrame(peer: Peer, firstMs: number): Promise<{ frame: Frame; total: number }> {
        let bytes: Uint8Array = new Uint8Array(0);
        for (;;) {
            const step = peer.framing.examine(bytes);
            this.lastSeen = bytes;
            if (step.kind === 'broken') {
                throw new LinkError('broken-answer', `Damaged answer from ${peer.name}: ${step.reason}`, { outcome: 'unknown' });
            }
            if (step.kind === 'frame') return { frame: step.frame, total: step.total };
            const missing = step.total - bytes.length;
            if (missing <= 0) throw new Error(`The framing of ${peer.name} asks for bytes it already has`);
            const wait = bytes.length === 0 ? firstMs + this.settings.deliveryMs : this.silenceMs(peer);
            const more = await this.collect(missing, wait, peer, bytes.length, (part) => (this.lastSeen = join(bytes, part)));
            bytes = join(bytes, more);
        }
    }

    /**
     * Takes `count` bytes. Waits `firstMs` for the first ones, then for as long as bytes keep coming:
     * how many are missing says nothing about whether they will come, a silence does. That way a
     * damaged length costs one silence, not the time of the bytes it promised.
     */
    private async collect(count: number, firstMs: number, peer: Peer, already: number, cutShort?: (got: Uint8Array) => void): Promise<Uint8Array> {
        const bytes = new Uint8Array(count);
        let got = 0;
        let wait = firstMs;
        let forgiven = false;
        while (got < count) {
            const deadline = performance.now() + wait;
            try {
                // Whatever is here already, or else the next byte: every arrival starts the silence anew.
                const part = await this.cable.take(Math.min(count - got, Math.max(1, this.cable.queued)), wait);
                bytes.set(part, got);
                got += part.length;
                this.heardAt = performance.now();
                wait = this.silenceMs(peer);
            } catch (e) {
                if (!(e instanceof CableError) || e.code !== 'timeout') throw e;
                if (performance.now() - deadline > PAGE_STALLED_MS && !forgiven) {
                    // The page was held up, and the bytes with it. They get one more silence.
                    forgiven = true;
                    wait = this.silenceMs(peer);
                    continue;
                }
                cutShort?.(bytes.subarray(0, got));
                if (got + already === 0) throw new LinkError('no-answer', `${peer.name} did not answer`, { outcome: 'unknown' });
                throw new LinkError('cut-short', `The message from ${peer.name} stopped after ${got + already} byte(s)`, { outcome: 'unknown' });
            }
        }
        return bytes;
    }

    /** Listens until every answer that is still owed has come and gone, or can no longer come. */
    private async waitOutOwed(peer: Peer): Promise<void> {
        while (this.owed > 0) {
            const left = this.owedUntil - performance.now();
            if (left <= 0) break;
            const heard = await this.hear(Math.ceil(left), this.silenceMs(peer));
            if (heard === null) break;
            // Stray bytes do not settle it: the answer can still be behind them. A whole message does.
            if (peer.framing.examine(heard).kind === 'frame') this.owed--;
        }
        this.owed = 0;
    }

    /**
     * What arrives in one piece: waits `firstMs` for its beginning and then until nothing came for
     * `thenMs`. Null when nothing came at all. All of it is thrown away.
     */
    private async hear(firstMs: number, thenMs: number): Promise<Uint8Array | null> {
        const giveUpAt = performance.now() + firstMs + NEVER_QUIET_MS;
        let wait = firstMs;
        let heard: Uint8Array | null = null;
        for (;;) {
            try {
                const part = await this.cable.take(Math.max(1, this.cable.queued), wait);
                heard = join(heard ?? new Uint8Array(0), part);
            } catch (e) {
                if (e instanceof CableError && e.code === 'timeout') return heard;
                const error = this.translate(e, 'unknown');
                if (error.code !== 'line-disturbed') throw error;
                await this.recoverLine();
                // Something came and was lost with the error. It cannot be told what it was.
                heard = new Uint8Array(0);
            }
            this.heardAt = performance.now();
            wait = thenMs;
            if (performance.now() > giveUpAt) {
                throw new LinkError('line-disturbed', 'The wire does not go quiet', { outcome: 'unknown' });
            }
        }
    }

    /**
     * Throws arriving bytes away until none came for `firstMs`, or for `thenMs` once some did.
     * Returns how many arrived while it waited.
     */
    private async untilQuiet(firstMs: number, thenMs: number): Promise<number> {
        const giveUpAt = performance.now() + firstMs + NEVER_QUIET_MS;
        let wait = firstMs;
        let arrived = 0;
        for (;;) {
            this.cable.discard();
            try {
                await this.cable.take(1, wait);
                arrived += 1 + this.cable.queued;
            } catch (e) {
                if (e instanceof CableError && e.code === 'timeout') return arrived;
                const error = this.translate(e, 'unknown');
                if (error.code !== 'line-disturbed') throw error;
                await this.recoverLine();
            }
            this.heardAt = performance.now();
            wait = thenMs;
            if (performance.now() > giveUpAt) {
                throw new LinkError('line-disturbed', 'The wire does not go quiet', { outcome: 'unknown' });
            }
        }
    }

    private async recoverLine(): Promise<void> {
        if (!LINE_FAULTS.has(this.cable.fault?.name ?? '')) throw this.translate(this.cable.fault, 'not-sent');
        try {
            await this.cable.resume(this.settings.deliveryMs);
        } catch (e) {
            throw new LinkError('lost', asError(e).message, { cause: e });
        }
    }

    private translate(e: unknown, outcome: Outcome): LinkError {
        if (e instanceof LinkError) return e;
        if (e instanceof CableError || e === this.cable.fault) {
            const fault = this.cable.fault;
            const disturbed = fault !== null && LINE_FAULTS.has(fault.name);
            const message = asError(e).message;
            return new LinkError(disturbed ? 'line-disturbed' : 'lost', message, { outcome, cause: e });
        }
        // A mistake in a protocol or in this file. Hiding it as a line problem would repeat it.
        throw e;
    }
}

function join(a: Uint8Array, b: Uint8Array): Uint8Array {
    const joined = new Uint8Array(a.length + b.length);
    joined.set(a);
    joined.set(b, a.length);
    return joined;
}

/** Internal: lets the layer above see whether a refusal means "ask me again". Callers see a `declined` error. */
export class BusyOrDeclined extends LinkError {
    readonly askAgain: boolean;

    constructor(askAgain: boolean, message: string, reply: Uint8Array) {
        super('declined', message, { outcome: 'answered', reply });
        this.askAgain = askAgain;
    }
}
