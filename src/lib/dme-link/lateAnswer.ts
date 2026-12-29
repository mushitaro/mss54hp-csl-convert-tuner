import { DS2_DEFAULT_ADDRESS, Ds2Control, Ds2Status, Mss54HpDataTuneLayout, buildDs2Frame, buildReadMemoryPayload } from '@/ported/ds2-tool/ds2';
import { ServiceBlockLayout } from '@/ported/ds2-tool/flashCounter';
import { DmeLinkError } from './types';
import type { ByteTransport } from './byteTransport';

/**
 * Keeps an answer that comes late from being taken for the answer to the next question.
 *
 * A DS2 answer does not say what was asked. When the link gives up on a question and the DME answers it
 * afterwards, that answer has the right shape for the next question too, and from then on each answer can
 * be the one before: a READ came out complete, with every block after that point in the wrong place.
 *
 * Nothing here runs while answers come. Once one failed to come, the next question that brings data back is
 * preceded by a small read whose length nobody else is waiting for. The DME answers in turn, so when
 * that length arrives, everything asked before it has been answered or never will be.
 *
 * A read and not a tester-present, because all acknowledgements look alike: after two of them the first
 * answer could not be told from the second.
 */

/** The first length tried. Longer than any RAM read of ours and unlike every block's: 35, 52, 83, 85, 90. */
const FIRST_LENGTH = 37;
/** Which bytes: the flash counter, which every connect reads from this address anyway. */
const MARKER_ADDRESS = ServiceBlockLayout.master.address + ServiceBlockLayout.counterOffset;
const MARKER_TIMEOUT_MS = 2000;
/** After a late answer has gone by and the line is silent this long, the marker was not heard. Ask again. */
const SILENCE_MS = 300;
const MARKER_ROUNDS = 3;

export class LateAnswers {
    /** Lengths that may still arrive: of the questions given up on, and of markers without an answer. */
    private readonly owedLengths = new Set<number>();
    private owed = false;
    /** How many questions were given up on since this link was made. */
    failures = 0;

    constructor(private readonly transport: ByteTransport) { }

    /** A question went out and no usable answer came. */
    gaveUpOn(control: number, payload: Uint8Array): void {
        this.owed = true;
        this.failures++;
        if (control === Ds2Control.READ_MEMORY) this.owedLengths.add(payload[payload.length - 1]);
    }

    get pending(): boolean {
        return this.owed;
    }

    /**
     * Resolves once nothing asked earlier can still be answered, with the number of bytes that were thrown
     * away. Rejects when the DME did not answer the marker; the question behind it must not be sent then.
     */
    async clear(): Promise<number> {
        let thrownAway = 0;
        for (let round = 0; round < MARKER_ROUNDS; round++) {
            const length = this.unusedLength();
            const request = buildDs2Frame(DS2_DEFAULT_ADDRESS, Ds2Control.READ_MEMORY,
                buildReadMemoryPayload(Mss54HpDataTuneLayout.readSegment, MARKER_ADDRESS, length));
            this.owedLengths.add(length);
            await this.transport.write(request);
            const seen = await this.listenFor(length, request.length);
            thrownAway += seen.other;
            if (seen.found) {
                this.owed = false;
                this.owedLengths.clear();
                return thrownAway;
            }
        }
        throw new DmeLinkError('The DME kept answering earlier requests');
    }

    private unusedLength(): number {
        let length = FIRST_LENGTH;
        while (this.owedLengths.has(length)) length += 2;
        // Dozens of markers without one answer: this DME does not serve the read at all.
        if (length > Mss54HpDataTuneLayout.readChunkSize) throw new DmeLinkError('Timed out waiting for the DME to finish earlier requests');
        return length;
    }

    /**
     * Reads whatever comes until the marker's answer stands at its end. Not frame by frame: a late answer
     * can lie in front of the marker's echo or across it, and then nothing before the end can be parsed.
     */
    private async listenFor(length: number, echo: number): Promise<{ found: boolean; other: number }> {
        const heard: number[] = [];
        const deadline = performance.now() + MARKER_TIMEOUT_MS;
        for (;;) {
            const left = deadline - performance.now();
            // More than the marker's own echo came: a late answer. If the DME was still at it when the marker went
            // out, it may not have heard the marker.
            const passing = heard.length > echo;
            try {
                heard.push(...await this.transport.readExact(1, passing ? Math.min(SILENCE_MS, Math.max(1, left)) : Math.max(1, left)));
            } catch (e) {
                if (this.transport.hasReadError() || !passing) throw e;
                return { found: false, other: heard.length - echo };
            }
            const rest = this.transport.bufferedLength();
            if (rest > 0) heard.push(...await this.transport.readExact(rest, 1));
            if (endsWithAnswer(heard, length)) return { found: true, other: Math.max(0, heard.length - echo - length - 4) };
        }
    }
}

/** Whether the last bytes are one whole positive answer with `length` bytes of data. */
export function endsWithAnswer(heard: readonly number[], length: number): boolean {
    const start = heard.length - length - 4;
    if (start < 0 || heard[start] !== DS2_DEFAULT_ADDRESS || heard[start + 1] !== length + 4
        || heard[start + 2] !== Ds2Status.ACKNOWLEDGE) return false;
    let sum = 0;
    for (let i = start; i < heard.length; i++) sum ^= heard[i];
    return sum === 0;
}
