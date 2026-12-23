import type { CamPhase, CamState } from '@/lib/vanos/camController';
import { vanosMapTarget, type VanosMap } from '@/lib/vanos/vanosMaps';
import type { LiveMeasurement } from '@/lib/dme-link/types';

/**
 * The last minute of the cams, for FIELD TEST's graph and its two live numbers.
 *
 * A store and not page state, for the reason LiveTelemetryStrip gives: a sample arrives four or five
 * times a second, and only the two boxes that draw it should render for it.
 */
export interface TracePoint {
    /** Seconds since the trace began. */
    t: number;
    rpm: number;
    ro: number;
    /** The measured angles, degrees KW as the DME gives them. */
    intake: number | null;
    exhaust: number | null;
    /** What the car's own map asks for in the same sample, degrees KW. */
    mapIntake: number | null;
    mapExhaust: number | null;
    /** The app was commanding a cam. */
    commanding: boolean;
    sample: LiveMeasurement;
}

export interface TraceView {
    points: readonly TracePoint[];
    /** When the last stop came, on the trace's clock. */
    stoppedAt: number | null;
    /** The parked test, kept after it ends: the cam's move from where it stood, and when the command
     *  ended. Seconds from its own start. */
    idle: { points: readonly { t: number; deg: number }[]; endedAt: number | null } | null;
}

const EMPTY: TraceView = { points: [], stoppedAt: null, idle: null };
const KEEP_S = 62;
/** What the parked test's graph shows around the move itself. */
const IDLE_BEFORE_S = 2, IDLE_AFTER_S = 5;
const COMMANDING: readonly CamPhase[] = ['moving', 'holding', 'following'];
const RESTING: readonly CamPhase[] = ['idle', 'armed', 'stopping', 'stopped'];
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export class CamTrace {
    private view: TraceView = EMPTY;
    private last: LiveMeasurement | null = null;
    private t0: number | null = null;
    private phase: CamPhase = 'idle';
    private idleFrom: number | null = null;
    private idleEnd: number | null = null;
    private idleBase: number | null = null;
    /** The cable was pulled in the test: nothing was timed, so no end is given. */
    private idlePulled = false;
    private readonly listeners = new Set<() => void>();

    readonly subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
    readonly get = (): TraceView => this.view;
    readonly getServer = (): TraceView => EMPTY;

    /** Takes the newest sample once. */
    read(sample: LiveMeasurement | null, state: CamState, maps: { intake: VanosMap; exhaust: VanosMap } | null, nowMs: number): void {
        if (!sample || sample === this.last) return;
        this.last = sample;
        // Judged from sample to sample, so a change that falls between two of them is not lost.
        const stopped = (state.phase === 'stopping' || state.phase === 'stopped') && !RESTING.includes(this.phase);
        const started = RESTING.includes(this.phase) && !RESTING.includes(state.phase) && state.step <= 1;
        this.phase = state.phase;
        this.t0 ??= nowMs;
        const t = (nowMs - this.t0) / 1000;
        const rpm = num(sample.rpm) ?? 0, ro = num(sample.rawLoad) ?? 0;
        const at = (m: VanosMap | undefined) => (m ? vanosMapTarget(m, rpm, ro) : null);
        const point: TracePoint = {
            t, rpm, ro, intake: num(sample.evan1Ist), exhaust: num(sample.avan1Ist),
            mapIntake: at(maps?.intake), mapExhaust: at(maps?.exhaust),
            commanding: COMMANDING.includes(state.phase), sample,
        };
        this.view = {
            points: [...this.view.points.filter(p => t - p.t <= KEEP_S), point],
            stoppedAt: stopped ? t : started ? null : this.view.stoppedAt,
            idle: state.plan?.kind === 'idle' ? this.idleOf(t, started, stopped, state.stopReason === 'linkLost') : this.view.idle,
        };
        this.listeners.forEach(fn => fn());
    }

    private idleOf(t: number, started: boolean, stopped: boolean, pulled: boolean): TraceView['idle'] {
        const seen = [...this.view.points].filter(p => p.intake !== null);
        if (started) {
            this.idleFrom = t - IDLE_BEFORE_S;
            this.idleEnd = null;
            // The test begins on the record's first samples: with none before it, this one is where
            // the cam stood.
            const earlier = seen.filter(p => p.t >= this.idleFrom! && p.t < t);
            const before = earlier.length ? earlier : seen.slice(-1);
            this.idleBase = before.length ? before.reduce((a, p) => a + p.intake!, 0) / before.length : null;
        }
        if (stopped) { this.idleEnd = t; this.idlePulled = pulled; }
        if (this.idleFrom === null || this.idleBase === null) return this.view.idle;
        if (this.idleEnd !== null && t - this.idleEnd > IDLE_AFTER_S) return this.view.idle;
        const from = this.idleFrom, base = this.idleBase;
        // The intake's degrees KW and the screen's angles differ by a constant: a move is the same in both.
        return { points: seen.filter(p => p.t >= from).map(p => ({ t: p.t - from, deg: p.intake! - base })), endedAt: this.idleEnd === null || this.idlePulled ? null : this.idleEnd - from };
    }

    /** A new record: an older one's angles are not this one's. */
    clear(): void {
        this.view = { ...EMPTY, idle: this.view.idle };
        this.t0 = null;
        this.idleFrom = null;
        this.listeners.forEach(fn => fn());
    }
}
