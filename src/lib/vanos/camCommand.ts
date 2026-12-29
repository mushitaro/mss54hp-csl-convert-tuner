/**
 * The cam command, judged from the samples (Motion design §3.5, §11.1; review answers 07 and 08).
 *
 * Pure functions: what a command is, whether the cams got there, whether they went back, and which
 * stop condition a sample meets. The timing, the link and the keep-alive live in `camController.ts`.
 *
 * ## What the samples can and cannot show
 *
 * The 26-byte cam telegram (`IDLE_VANOS_RAM_READ`, every sample in the VANOS record) carries each
 * cam's actual angle, `EVAN_SOLL` / `AVAN_SOLL`, and the two status bytes. `EVAN_SOLL` is the MAP's
 * target — the slave writes it from KF_EVAN1_SOLL before it decides what to follow — and the target
 * actually followed under a DS2 command is in slave RAM, which this image does not serve
 * (`ramMap.ts`, `followedIntakeCamTargetDegKw`):
 *
 *     EVAN1_ST bit 3 clear   follows K_EVAN1_DRUCK          (latch not armed)
 *     else bit 2 clear       follows EVAN_SOLL              (the map)
 *     else                   follows EVAN1_SOLL_DS2 × 10    (the tester's command)
 *
 * and AVAN1_ST bit 2 is the exhaust cam's DS2 override the same way. So:
 *
 *   - **arrived** is "bit 2 is up on the commanded cam, and its actual angle is within tolerance of
 *     the angle WE commanded" — never "actual equals EVAN_SOLL", which under a command compares the
 *     cam with the map it is being kept away from (the sweep code this replaces did that);
 *   - **went back** is "bit 2 is down on both cams, and each actual angle is within tolerance of its
 *     `*_SOLL`" — the map's target, which is now the one followed. No calibration arithmetic, so no
 *     offset or rate limit to get wrong.
 *
 * Both need two consecutive samples taken AFTER the moment in question (the DME's acceptance of the
 * command, or the stop), so a sample read before it — still in flight, or carried in a slow lane —
 * can never count. A sample missing any of the four values breaks the run: one bank unread is not
 * one bank fine.
 *
 * Bit 2 as the override flag is from the disassembly and has not been seen on a car yet. If it never
 * rises, arrival times out with that as the reason, which is the first idle test's job to find.
 */

import { VANOS_STORABLE } from '@/ported/ds2-tool/ds2';

export type Cam = 'intake' | 'exhaust';

/** `EVAN1_ST` / `AVAN1_ST` bits. */
export const VANOS_ST_DS2_OVERRIDE = 0x04;
export const VANOS_ST_LATCH = 0x08;

/** One sample's cam telegram, stamped with when it was received (ms, the controller's clock). */
export interface CamReading {
    atMs: number;
    evan1Ist?: number;
    evanSoll?: number;
    avan1Ist?: number;
    avanSoll?: number;
    evan1St?: number;
    avan1St?: number;
}

/** A command the DME accepted. null = that cam is left to the map. */
export interface AcceptedCommand {
    seq: number;
    intake: number | null;
    exhaust: number | null;
    acceptedAtMs: number;
}

export interface CamTolerances {
    /** |actual − commanded| for a commanded cam, °KW. */
    arrivalTolDeg: number;
    /** |actual − map target| for a cam left to the map, °KW. */
    otherTolDeg: number;
    /** Consecutive good samples after the moment in question. */
    consecutive: number;
}

export const CAM_TOLERANCES: CamTolerances = { arrivalTolDeg: 2, otherTolDeg: 3, consecutive: 2 };

export type CamProblem =
    | 'missing'          // a cam value or status byte not in the sample
    | 'notLatched'       // EVAN1_ST bit 3 down: the controller follows K_EVAN1_DRUCK, not anything
    | 'notOverridden'    // the commanded cam's bit 2 is down: the DME is not following the command
    | 'notTracking'      // overridden, and the actual angle is not at the commanded one
    | 'otherMoving'      // a cam left to the map is away from the map's target
    | 'stillOverridden'  // after a stop: a bit 2 is still up
    | 'notAtMap';        // after a stop: bit 2 down, actual not yet at the map's target

export interface CamVerdict {
    ok: boolean;
    /** Good samples in a row at the end of the list. */
    run: number;
    /** What the latest sample after the moment was short of, or null when none came yet. */
    problem: CamProblem | null;
}

const has = (x: number | undefined): x is number => typeof x === 'number' && Number.isFinite(x);
const bit = (st: number, b: number) => (Math.round(st) & b) !== 0;

/** A sample's cam values without its clock: what `camStateOf` and `overrideDown` read. */
export type CamValues = Omit<CamReading, 'atMs'>;

function readingFor(r: CamValues, cam: Cam) {
    return cam === 'intake'
        ? { ist: r.evan1Ist, soll: r.evanSoll, st: r.evan1St }
        : { ist: r.avan1Ist, soll: r.avanSoll, st: r.avan1St };
}

function judgeArrivalSample(r: CamReading, cmd: AcceptedCommand, tol: CamTolerances): CamProblem | null {
    const i = readingFor(r, 'intake');
    const e = readingFor(r, 'exhaust');
    if (![i.ist, i.soll, i.st, e.ist, e.soll, e.st].every(has)) return 'missing';
    if (!bit(i.st!, VANOS_ST_LATCH)) return 'notLatched';
    for (const cam of ['intake', 'exhaust'] as const) {
        const v = cam === 'intake' ? i : e;
        const want = cmd[cam];
        if (want === null) {
            if (Math.abs(v.ist! - v.soll!) > tol.otherTolDeg) return 'otherMoving';
            continue;
        }
        if (!bit(v.st!, VANOS_ST_DS2_OVERRIDE)) return 'notOverridden';
        if (Math.abs(v.ist! - want) > tol.arrivalTolDeg) return 'notTracking';
    }
    return null;
}

function judgeReturnSample(r: CamReading, tol: CamTolerances): CamProblem | null {
    const i = readingFor(r, 'intake');
    const e = readingFor(r, 'exhaust');
    if (![i.ist, i.soll, i.st, e.ist, e.soll, e.st].every(has)) return 'missing';
    if (bit(i.st!, VANOS_ST_DS2_OVERRIDE) || bit(e.st!, VANOS_ST_DS2_OVERRIDE)) return 'stillOverridden';
    if (Math.abs(i.ist! - i.soll!) > tol.arrivalTolDeg || Math.abs(e.ist! - e.soll!) > tol.arrivalTolDeg) return 'notAtMap';
    return null;
}

/** What one sample is short of for "the cams are where `cmd` says" (null: nothing). The follow form
 *  asks it sample by sample: its command moves with the map, so there is no one moment to arrive at. */
export function camProblem(r: CamReading, cmd: AcceptedCommand, tol: Partial<CamTolerances> = {}): CamProblem | null {
    return judgeArrivalSample(r, cmd, { ...CAM_TOLERANCES, ...tol });
}

/** Both status bytes are in the sample and neither cam's DS2 override bit is up: the DME has the cams. */
export function overrideGone(r: CamReading): boolean {
    return has(r.evan1St) && has(r.avan1St) && !bit(r.evan1St, VANOS_ST_DS2_OVERRIDE) && !bit(r.avan1St, VANOS_ST_DS2_OVERRIDE);
}

function verdict(readings: readonly CamReading[], afterMs: number, need: number, judge: (r: CamReading) => CamProblem | null): CamVerdict {
    const after = readings.filter(r => r.atMs > afterMs).sort((a, b) => a.atMs - b.atMs);
    let run = 0;
    let problem: CamProblem | null = null;
    for (const r of after) {
        problem = judge(r);
        run = problem === null ? run + 1 : 0;
    }
    return { ok: run >= need, run, problem };
}

/** Have the cams reached the accepted command? Only samples received after its acceptance count. */
export function judgeArrival(cmd: AcceptedCommand, readings: readonly CamReading[], tol: Partial<CamTolerances> = {}): CamVerdict {
    const t = { ...CAM_TOLERANCES, ...tol };
    return verdict(readings, cmd.acceptedAtMs, t.consecutive, r => judgeArrivalSample(r, cmd, t));
}

/** Have the cams gone back to the map since `stoppedAtMs`? */
export function judgeReturn(stoppedAtMs: number, readings: readonly CamReading[], tol: Partial<CamTolerances> = {}): CamVerdict {
    const t = { ...CAM_TOLERANCES, ...tol };
    return verdict(readings, stoppedAtMs, t.consecutive, r => judgeReturnSample(r, t));
}

// ── The window and the ramp ─────────────────────────────────────────────────────────────────────

/** Inside what the cams can hold AND the map can store afterwards (`VANOS_STORABLE`). */
export function isStorable(cam: Cam, degKw: number): boolean {
    const w = VANOS_STORABLE[cam];
    return Number.isFinite(degKw) && degKw >= w.min && degKw <= w.max;
}

/**
 * Whole-degree steps from `from` to `to`, none larger than `stepDeg`, ending exactly on `to`. The
 * override bypasses the DME's own rate limiter, and |target − actual| over K_EVAN1_XD_MAX (10 °KW)
 * sets a VANOS fault, so a command is never one jump. Empty when there is nothing to do.
 */
export function planRamp(from: number, to: number, stepDeg = 2): number[] {
    const step = Math.max(1, Math.abs(stepDeg));
    const start = Math.round(from);
    const end = Math.round(to);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start === end) return [];
    const dir = end > start ? 1 : -1;
    const out: number[] = [];
    let cur = start;
    for (let i = 0; i < Math.ceil(Math.abs(end - start) / step) + 1 && cur !== end; i++) {
        cur = dir > 0 ? Math.min(end, cur + step) : Math.max(end, cur - step);
        out.push(cur);
    }
    return out;
}

// ── Stop conditions (design §3.5: the tab enforces them) ────────────────────────────────────────

export interface StopLimits {
    /** Exhaust temperature ceiling, °C. */
    egtMaxC: number;
    /** Lean side: either bank's lambda integrator above this. */
    lambdaMax: number;
    /** Ignition this far below the reference for the cell, degrees. */
    ignitionRetardDeg: number;
    /** |actual − followed target| this close to K_EVAN1_XD_MAX (10 °KW). */
    camGapDeg: number;
}

export const STOP_LIMITS: StopLimits = { egtMaxC: 850, lambdaMax: 1.15, ignitionRetardDeg: 4, camGapDeg: 8 };

export type StopReason =
    | 'egt' | 'lean' | 'ignition' | 'camGap'
    /** The DME stopped following the command while the controller still held it (the override bit
     *  fell): the samples from then on are not the step's, and nothing must be said to be held. */
    | 'overrideLost'
    /** The engine speed left the range the step is for (design §3.5: the angle is held only there). */
    | 'rpmLimit'
    /** Part load, following the copy: the hold was let go (not a stop) and the cam was not seen back
     *  on the map in time. From there it is a stop, by the ladder. */
    | 'notReleased'
    | 'noSamples'
    | 'linkLost' | 'recordEnded' | 'arrivalTimeout' | 'refused' | 'exception' | 'operator'
    /** The parked test's own end: the app moved the cam, saw it arrive, and lets go to time the
     *  return (useVanosFlow). Nobody pressed anything, so it is not said as 'operator'. */
    | 'testEnd';

/** The sample fields the stop conditions read. */
export interface StopSample extends CamReading {
    exhaustTemp?: number;
    stft1?: number;
    stft2?: number;
    /** Mean ignition angle of the six cylinders, degrees. */
    ignition?: number;
}

/**
 * The first stop condition this sample meets, or null. `ignitionRef` is the reference ignition for
 * the sample's cell (the same cell at the map's angles), or null when there is none — then that
 * condition is not checked, and the caller says so. `cmd` is what is being commanded: the gap is
 * measured against the commanded angle for a commanded cam and against the map's for the other.
 */
export function stopCondition(
    s: StopSample, cmd: { intake: number | null; exhaust: number | null }, ignitionRef: number | null,
    limits: Partial<StopLimits> = {},
): StopReason | null {
    const l = { ...STOP_LIMITS, ...limits };
    if (has(s.exhaustTemp) && s.exhaustTemp > l.egtMaxC) return 'egt';
    if ((has(s.stft1) && s.stft1 > l.lambdaMax) || (has(s.stft2) && s.stft2 > l.lambdaMax)) return 'lean';
    if (ignitionRef !== null && has(s.ignition) && s.ignition < ignitionRef - l.ignitionRetardDeg) return 'ignition';
    const gap = (ist?: number, target?: number | null) => (has(ist) && typeof target === 'number' ? Math.abs(ist - target) : 0);
    if (gap(s.evan1Ist, cmd.intake ?? s.evanSoll) >= l.camGapDeg || gap(s.avan1Ist, cmd.exhaust ?? s.avanSoll) >= l.camGapDeg) return 'camGap';
    return null;
}

/**
 * What a sample says the cams were doing, for the step results (stepResult.ts): at the commanded
 * angles, on the map, or neither. Read off the car, not off what the controller believes it sent
 * (independent review, 2026-12-21): a DME that let go while the controller still said "holding"
 * left its samples counted as the step's.
 *
 *   held   every commanded cam has its DS2-override bit up and its actual angle within the arrival
 *          tolerance of the commanded angle; a cam left to the map is at the map's target
 *   free   nothing is commanded, both override bits are down, both actual angles at the map's targets
 *   null   anything else, including a sample that lacks one of the values: it counts for neither
 */
export function camStateOf(
    r: CamValues, cmd: { intake: number | null; exhaust: number | null }, tol: Partial<CamTolerances> = {},
): 'held' | 'free' | null {
    const t = { ...CAM_TOLERANCES, ...tol };
    const i = readingFor(r, 'intake');
    const e = readingFor(r, 'exhaust');
    if (![i.ist, i.soll, i.st, e.ist, e.soll, e.st].every(has)) return null;
    const commanded = cmd.intake !== null || cmd.exhaust !== null;
    for (const cam of ['intake', 'exhaust'] as const) {
        const v = cam === 'intake' ? i : e;
        const want = cmd[cam];
        const over = bit(v.st!, VANOS_ST_DS2_OVERRIDE);
        if (want === null) {
            if (over || Math.abs(v.ist! - v.soll!) > t.otherTolDeg) return null;
        } else if (!over || Math.abs(v.ist! - want) > t.arrivalTolDeg) return null;
    }
    return commanded ? 'held' : 'free';
}

/** The commanded cam's override bit is down in this sample (null when the sample cannot say). */
export function overrideDown(r: CamValues, cmd: { intake: number | null; exhaust: number | null }): boolean | null {
    let any = false;
    for (const cam of ['intake', 'exhaust'] as const) {
        if (cmd[cam] === null) continue;
        const st = readingFor(r, cam).st;
        if (!has(st)) return null;
        if (!bit(st, VANOS_ST_DS2_OVERRIDE)) any = true;
    }
    return any;
}
