import { CableError, Link, LinkError, permitWrite, type CableObserver, type CablePort } from '../mate/index';
import { DS2_DEFAULT_ADDRESS, Ds2Control, buildDs2Frame, type Ds2Frame } from '@/ported/ds2-tool/ds2';
import type { DmeCable } from './dmeCable';
import {
    BRINGS_DATA, BULK, CHANGES, DME, DS2_FRAMING, ONCE, ONE_READ, RESPONSE_TIMEOUT_MS, RESUME_MS, STEPS,
    frameOf, gateWith, markerFor, toHex, type Asking,
} from './dmePeer';
import { classifyEchoMismatch } from './echoMismatch';
import type { TransferTiming } from './transferTiming';
import { DmeLinkError, type CancelledCause } from './types';

/**
 * One connection to the DME: a DS2 question in, its answer out. Mate's link carries it — the echo, the
 * waiting, the repeats, and keeping a late answer from being taken for the next one — by what dmePeer.ts
 * says about this DME.
 *
 * The baud rate is changed on the cable directly and not through the link. The link only keeps the rate to
 * go back to it after a hold, a write run or a reopening of its own, and none of those is used here:
 * the order of a flash is webSerialDmeLink.ts's, as it was proven on the car.
 */
export class DmeLine {
    /**
     * From the first write telegram until the DME has closed the session. Nothing of our own is put in
     * between there: what the DME makes of an extra read among its write telegrams has not been seen.
     */
    programming = false;
    /** How many tries got no usable answer since this line was opened. */
    failures = 0;
    /**
     * The last question did not even come back from the line. The cable is off the car, or the computer or
     * the cable stood still for a moment, and then the DME heard it all the same.
     */
    private stoodStill = false;
    private readonly link: Link;

    constructor(
        private readonly cable: DmeCable,
        timing: TransferTiming,
        private readonly onLateAnswer: (answers: number) => void,
    ) {
        this.link = new Link({
            cable: timed(cable, timing), baudRate: 9600, returnsOwnBytes: true, steps: STEPS, readTries: 1,
            gate: gateWith((hazard) => cable.refusalFor?.(hazard) ?? null),
            onEvent: (event) => { if (event.kind === 'repeat') this.failures++; },
        });
    }

    /** Whether an answer to an earlier question may still be on its way. */
    get pending(): boolean {
        return this.link.openRequests(DME.plain) > 0;
    }

    close(): void {
        this.link.close();
    }

    /** Resolves with whatever the DME said, a refusal included. Rejects when nothing usable came. */
    async ask(control: number, payload: Uint8Array, timeoutMs = RESPONSE_TIMEOUT_MS, how?: Asking, signal?: AbortSignal): Promise<Ds2Frame> {
        if (control === Ds2Control.WRITE_MEMORY) {
            // The last moment to ask: from here on nothing of our own is put in, and an answer still on its
            // way would be read as the DME's word on this write.
            await this.settle();
            this.programming = true;
        }
        const body = Uint8Array.of(control, ...payload);
        const brings = BRINGS_DATA.has(control);
        const { tries, steps } = how ?? (brings ? ONE_READ : ONCE);
        const thrownAway = this.pending ? this.link.statistics().thrownAway : null;
        try {
            if (CHANGES.has(control)) {
                const permit = permitWrite(DME.plain, body, timeoutMs);
                return frameOf(await this.link.write(DME.plain, body, permit, { steps, answerMs: timeoutMs }));
            }
            const marked = brings && !this.programming;
            const peer = how?.whileBusy ? (marked ? DME.adaptations : DME.clearing) : marked ? DME.data : DME.plain;
            const asked = { tries, steps, answerMs: timeoutMs, signal };
            const { stoodStill } = this;
            this.stoodStill = false;
            return frameOf(await this.link.read(peer, body, asked).catch((e: unknown) => {
                // The standstill is over: what was asked during it came back, all at once, where this question or
                // its answer was to come. That is no failure of this try, so it is made once more, behind the marker.
                if (marked && e instanceof LinkError && stoodStill && (e.code === 'line-disturbed' && e.received || e.returned === 'other')) return this.link.read(peer, body, asked);
                throw e;
            }));
        } catch (e) {
            if (!(e instanceof LinkError)) throw e;
            if (e.code === 'declined') return frameOf(e.reply!);
            if (e.code !== 'cancelled') this.failures++;
            if (e.returned === 'nothing') this.stoodStill = true;
            // A whole answer that names another place in the flash: the DME's word on this write, and the caller
            // stops on it. Sending the telegram again would be the wrong answer to it. Our own bytes coming back
            // damaged are not its word, though a stretch of them can pass for a telegram.
            const said = CHANGES.has(control) && e.returned !== 'other' && e.received && DS2_FRAMING.examine(e.received, DS2_DEFAULT_ADDRESS);
            if (said && said.kind === 'frame') return frameOf(said.frame.body);
            throw this.describe(e, body);
        } finally {
            const more = thrownAway === null ? 0 : this.link.statistics().thrownAway - thrownAway;
            if (more > 0) this.onLateAnswer(more);
        }
    }

    /**
     * Asks one thing more when an answer is still open, so that the marker in front of it closes the books. After
     * a question that did not come back it shows that the line carries again: an erase sent into a standstill
     * would be reported as failed here and carried out in the car.
     */
    async settle(): Promise<void> {
        const question = markerFor([])!;
        if ((this.pending || this.stoodStill) && !this.programming) await this.ask(question[0], question.subarray(1), undefined, BULK);
    }

    /**
     * Readies the read side: a latched break needs the pump restarted; a plain stale tail just needs the
     * buffer dropped. It sends nothing, so it cannot disturb a programming session it runs inside.
     */
    async resync(): Promise<void> {
        if (this.cable.fault) await this.cable.resume(RESUME_MS).catch(inWords);
        else this.cable.discard();
    }

    private describe(e: LinkError, body: Uint8Array): DmeLinkError {
        if (e.code === 'cancelled') return new DmeLinkError('Read cancelled', { kind: 'cancelled' } satisfies CancelledCause);
        if (e.returned === 'other' && e.received && e.outcome !== 'not-sent') {
            const { cable } = this;
            // Say WHICH failure this is: a stale response read in the echo's place (software desync), or the
            // line pulled low mid-transmission (electrical). It rides along as data so that the dialog can offer
            // the physical checklist instead of "check the connection and retry".
            const request = buildDs2Frame(DS2_DEFAULT_ADDRESS, body[0], body.subarray(1));
            const a = classifyEchoMismatch(request, e.received);
            return new DmeLinkError(
                `Unexpected K-line echo (sent ${toHex(request)}, got ${toHex(e.received)}) — ${a.verdict} ` +
                `[lag +${a.lag}, ${a.flips1to0} bit(s) 1→0, ${a.flips0to1} bit(s) 0→1, ` +
                `${a.trailingZeroRun}-byte zero tail, ${cable.queued} byte(s) still buffered` +
                `${cable.fault ? `, latched ${cable.fault.name}` : ''}]`,
                a,
            );
        }
        const { cause } = e;
        if (e.code === 'lost' && this.cable.gone) return new DmeLinkError(this.cable.gone, e);
        if (cause instanceof CableError) return new DmeLinkError(cause.message, e);
        return new DmeLinkError(cause instanceof Error && e.code === 'lost' ? `Serial read failed: ${cause.name} (${cause.message})` : e.message, e);
    }
}

/** A cable's error as this app's. Anything else passes: useDmeLink reads a closed picker by its name. */
export function inWords(e: unknown): never {
    throw e instanceof CableError ? new DmeLinkError(e.message, e) : e;
}

/**
 * The cable with the stopwatch's marks on it. An exchange begins with its telegram; what is taken after that
 * is the echo, then the head of the answer, then the rest of it. Only a whole one is recorded: a failed one
 * would blend its timeout into the turnaround, the one number this instrument exists to isolate.
 */
function timed(cable: DmeCable, timing: TransferTiming): CablePort {
    let part = 0;
    return new Proxy<CablePort>(cable, {
        get(target, name) {
            if (name === 'send') return async (bytes: Uint8Array) => {
                part = 0;
                timing.exchangeStart(performance.now());
                timing.label(nameOf(bytes));
                await target.send(bytes);
            };
            if (name === 'take') return async (count: number, timeoutMs: number) => {
                const bytes = await target.take(count, timeoutMs);
                part++;
                if (part === 1) timing.echoComplete(performance.now());
                if (part === 3) timing.exchangeEnd(performance.now());
                return bytes;
            };
            const value = Reflect.get(target, name, target);
            return typeof value === 'function' ? value.bind(target) : value;
        },
    });
}

/** Short, stable strings: they end up as JSON keys in the diagnostics store and get compared across runs. */
function nameOf(telegram: Uint8Array): string {
    const control = telegram[2], payload = telegram.subarray(3, -1);
    if (control === Ds2Control.READ_IO_STATUS && payload.length >= 1) return `block${payload[0]}`;
    // buildReadMemoryPayload puts the count last, and the count is what decides the response size.
    if (control === Ds2Control.READ_MEMORY && payload.length === 5) return `ram${payload[4]}`;
    return `ctrl0x${control.toString(16).padStart(2, '0')}`;
}

export function observing(timing: TransferTiming): CableObserver {
    return {
        arrived: (at) => timing.rx(at),
        sendStarted: (at) => timing.writeStart(at),
        sendFinished: (at) => timing.writeEnd(at),
        waitStarted: (at) => timing.parkStart(at),
        waitFinished: (at) => timing.parkEnd(at),
    };
}
