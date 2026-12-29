import type { Timing } from './peer.ts';

/** Clean exchanges before the next, shorter rest is tried. */
const STEADY = 8;
/** Failures at one length of rest that make it too short. A single one may be noise. */
const TOO_MANY = 2;
/** Clean exchanges after which an earlier failure at the same length no longer counts. */
const FORGIVEN = 64;

/**
 * How much rest one device gets between reads.
 *
 * It starts with the rest the device is on record to get by with (`shownRest`), else with the
 * documented one. Where the timing allows it (`restFloorMs`) it shortens by a quarter at a time
 * while nothing is lost. A rest that lost answers twice is not tried again until the next connect,
 * so the link does not keep paying for the same discovery. When the recorded rest itself loses
 * answers, the documented one comes back at once: the record did not hold for this device.
 */
export class Pace {
    private readonly longest: number;
    /** The recorded rest this pace started from, or null. */
    private readonly shown: number | null;
    private lowest: number;
    private rest: number;
    private clean = 0;
    private misses = 0;

    constructor(timing: Timing) {
        this.longest = timing.restMs;
        const shown = timing.shownRest;
        const usable = shown !== undefined && shown.source.trim() !== '' && shown.ms >= 0 && shown.ms < timing.restMs;
        this.shown = usable ? shown.ms : null;
        this.rest = this.shown ?? timing.restMs;
        this.lowest = Math.min(timing.restFloorMs ?? this.rest, this.rest);
    }

    get restMs(): number {
        return this.rest;
    }

    succeeded(): void {
        this.clean++;
        if (this.clean >= FORGIVEN) this.misses = 0;
        if (this.clean % STEADY !== 0 || this.rest <= this.lowest || this.misses > 0) return;
        this.rest = Math.max(this.lowest, Math.floor(this.rest * 0.75));
        this.clean = 0;
    }

    /**
     * Only for answers that never came: a damaged one says nothing about the rest. Returns the new
     * rest when this made it longer, else null.
     */
    missed(): number | null {
        this.clean = 0;
        this.misses++;
        if (this.misses < TOO_MANY || this.rest >= this.longest) return null;
        const next = Math.min(this.longest, Math.max(this.rest + 1, Math.ceil(this.rest / 0.75)));
        // At the recorded rest there is no step in between that anything speaks for.
        this.rest = this.shown !== null && this.rest <= this.shown ? this.longest : next;
        this.lowest = this.rest;
        this.misses = 0;
        return this.rest;
    }
}
