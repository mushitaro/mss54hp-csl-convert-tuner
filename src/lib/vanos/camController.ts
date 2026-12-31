/**
 * The cam test (Motion design §3.5, §11.1 and §12 D1; review answers 07 and 08): a plan of angle
 * steps that a person arms on the screen while parked, which the app then sends — one numbered step
 * at a time, each only when the gate's conditions hold — and the one stop path every way out goes
 * through.
 *
 * What it guarantees, and the tests in `verify-vanos-cam.mjs` hold it to:
 *
 *   - **Nothing outside an armed plan is ever sent.** There is no "send this angle" method. A plan
 *     is armed only while nothing is commanded and the car is stationary, every angle in it inside
 *     what the map can store. `next(n)` moves to step n only when n is the step after the current
 *     one; any other number, or any call after a stop, does nothing and says why.
 *   - **A step is sent only when the gate holds** at that moment: both cams read in a fresh
 *     sample, RO at or below the step's own ceiling (angles are moved before a pull, not during
 *     one). Absent values are refusals, not passes.
 *   - **There is no coolant condition.** The DME has none for a cam command: it takes one while the
 *     engine runs and the oil-pressure latch (`EVAN1_ST` bit 3) is up, and its own lower limit for
 *     VANOS (`K_EVAN_TMOT_BEGR`, slave 0x1817) is −48 °C on 0401. Until 2026-12-26 this gate
 *     refused below 75 °C, a number with no source in the car, and the owner's winter drive
 *     (65–77 °C) could not be tested (owner: 「根拠が無いものは設定してはいけません。」). What a cold
 *     engine cannot give is caught by what the test reads: a λ integrator that is not regulating
 *     never turns, so its samples are not counted (passResult.ts), and a cam that does not arrive
 *     or come back is a stop.
 *   - **Arrival is judged on samples after the DME accepted the command** (`judgeArrival`), two in
 *     a row, both banks present, the commanded cam's DS2-override bit up. Not arriving in time is a
 *     stop.
 *   - **A plan is held to the design's limits before it is armed** (`checkWindow`): every angle
 *     within 15 degrees of the car's own map at the step's point, the simulated air no more than
 *     10 % a step and +15 % in all (5 degrees a step without a simulation), a full-load step only
 *     where the same cam was compared at part load in the same band of engine speed.
 *   - **A held angle is let go** when the engine speed leaves the step's range, and when the DME
 *     itself stops following the command (its override bit falls while this side still holds).
 *   - **Every way out is `stop(reason)`**: a stop condition on a sample, a refusal from the DME, a
 *     thrown exception, a lost link, the operator, the voice. It stops the keep-alive first, always,
 *     and then CONFIRMS the cams went back (`judgeReturn`: override bits down, actual at the map's
 *     target), rather than assuming it.
 *
 * ## Going back to the map
 *
 * There is no "release" telegram. The slave drops the override on the background cycle after
 * `b_diag` falls — when the diagnostic session ends (disassembly, `FUN_0002c4a2`). Every valid
 * telegram sets `b_diag` (0xD9C), so a record that keeps polling keeps the cam held whatever the
 * keep-alive does: rung 1 works only with nothing polling, and 0x9F, which clears it 250 ticks
 * later (0x1C3E), is the rung that works during a record. The ladder records which one did:
 *
 *     1. stop the keep-alive, wait `releaseWaitMs` for the cams to be back
 *     2. if the link can end the diagnostic mode (0x9F), do it, wait again
 *     3. still held: send the map's own angle at the current rpm and RO and keep sending it
 *        ("follow the map") — the cams are then where the DME would put them, and the screen says
 *        the override is still on and the only full stop is the ignition key
 *
 * Rung 3 is the design's fallback ("幅の外でも、車の BIN のマップから出した角度を送り続ける").
 */

import type { VanosAck, VanosPinValue } from '@/ported/ds2-tool/ds2';
import { VanosPin } from '@/ported/ds2-tool/ds2';
import { camProblem,
    type AcceptedCommand, type Cam, type CamReading, type CamVerdict, type StopLimits, type StopReason,
    type StopSample, STOP_LIMITS, camStateOf, isStorable, judgeArrival, judgeReturn, overrideDown, overrideGone, planRamp, stopCondition,
} from './camCommand';
import {
    type FollowCell, type FollowOptions, type FollowPoint, type FollowSpec, type LetGoReason,
    FOLLOW_DEFAULTS, LET_GO_WORDS, catchUpAllowance, cellAngle, cellAt, gridRo, inBox, inCellPlace, letGoReason, nextCommand, offsetAt, steadyStep,
} from './follow';

/** What the controller needs from the link. `endDiagnosticMode` is optional (rung 2). */
export interface CamLink {
    setVanosTarget(pin: VanosPinValue, angleDegKw: number): Promise<VanosAck>;
    keepAlive(): Promise<boolean>;
    endDiagnosticMode?(): Promise<void>;
}

/**
 * One numbered step. null leaves that cam to the map — only until it is first commanded: there is
 * no telegram that hands ONE cam back, so a plan that commands a cam must keep giving it an angle
 * in every later step (`arm` refuses one that does not).
 */
export interface CamStep {
    n: number;
    intake: number | null;
    exhaust: number | null;
    /** The RO (%) at or below which the cams may be moved for this step. */
    moveMaxRo: number;
    /** What the step is for, in the screen's words. */
    label?: string;
    /**
     * The operating point the step is measured at — the test cell — when the plan comes from the
     * simulation. Step 1's ratio then takes only the samples there (stepResult.ts): the cams are
     * moved at RO ≤ moveMaxRo and the cell is usually above it, so the time between is not the step.
     */
    at?: { rpm: number; ro: number };
    /** What the simulation says the air does at this step against the map's own angles, in %
     *  (the file's `expected`); null or absent when there is no simulation for it. `arm` holds a
     *  plan to 10 % a step and +15 % in all when it has these, and to 5 degrees a step when not. */
    expectedPct?: { min: number; max: number } | null;
    /** Above this engine speed the angle is let go (a stop). Absent: the step's point + `rpmAbovePoint`,
     *  or `idleMaxRpm` in an idle plan. */
    maxRpm?: number;
    /** A 'follow' plan: which stage of the copy this step is (0 = the car's own map, the reference). */
    stage?: number;
}

export interface CamPlan {
    /**
     * 'idle' is the first test (§3.5 ① – ④); the other two need it passed.
     * 'drive' holds one fixed angle per step: full load (D9, D13).
     * 'follow' is part load (design 0.13, D14): one cam follows a copy of the car's map through a
     * range (follow.ts). Its steps are stages of the copy and carry no angle of their own; the cells
     * and their angles are in `follow`. Nothing in it needs the opening held.
     */
    kind: 'idle' | 'drive' | 'follow';
    steps: CamStep[];
    /** The copy a 'follow' plan follows. */
    follow?: FollowSpec;
    /** Steps of the simulation file's test that this plan does not carry, each with the reason, in
     *  the screen's words (estimateV2 `planFor`). */
    leftOut?: string[];
}

export interface GateSample extends Omit<StopSample, 'atMs'> {
    rpm?: number;
    rawLoad?: number;
    vehicleSpeed?: number;
}

export interface CamControllerOptions {
    /** A sample older than this does not count as "the cams were read". */
    freshMs: number;
    rampStepDeg: number;
    rampIntervalMs: number;
    keepAliveMs: number;
    arrivalTimeoutMs: number;
    releaseWaitMs: number;
    /** While following the map after a failed release: how often to re-send. */
    mapFollowMs: number;
    /** Stationary for arming, km/h. */
    parkedMaxKmh: number;
    /** A step's angle may be this far from the angle the car's map holds at the step's point, °KW
     *  (design §11.1: the window, held before anything is sent). */
    windowDeg: number;
    /** With a simulation: the simulated air may change by no more than this from one step to the
     *  next, in points, and stand no more than `maxTotalPct` above the map's own angles. */
    maxStepPct: number;
    maxTotalPct: number;
    /** Without one: a cam may move by no more than this from one step to the next, °KW (D8). */
    maxStepDegNoSim: number;
    /** A step at or above this RO is a full-load step: armed only where the same cam has been
     *  compared at part load in the same band of engine speed (`CamDeps.partLoadCompared`). */
    fullLoadRo: number;
    /** A step is let go this far above its point's engine speed… */
    rpmAbovePoint: number;
    /** …and an idle plan above this. */
    idleMaxRpm: number;
    /** The override bit down on this many samples in a row while holding = the DME let go. */
    overrideLostSamples: number;
    /** How far back `mapHere` averages the map's angles (ms). */
    mapNowWindowMs: number;
    /** Following a copy (follow.ts). */
    follow: FollowOptions;
    /** After letting go, the cam has this long to be seen back on the map; else it is a stop. */
    followReleaseWaitMs: number;
    /** A let-go slower than this is too slow for the road (the first road run's check, design §3.5). */
    followReleaseMaxMs: number;
    /** A cam the plan leaves to the DME may be away from its own target for this many samples in a
     *  row before it is a stop (`camGap`): when the foot moves, the map's target jumps by tens of
     *  degrees and the cam is one sample behind it. A commanded cam away from its command stops at once.
     *  The owner's July 2026 drives: 46 of 3,868 samples above 1,200 rpm had a cam 8° or more from
     *  its own target with nothing commanded, never two samples in a row. */
    mapGapSamples: number;
    /** After the first command of a following stretch, the DME has this many samples to show the
     *  override bit; else it is not following the command, and it is a stop. */
    overrideWaitSamples: number;
    /** While an angle is commanded, the newest sample may be this old; older, and the stop conditions
     *  are no longer being checked: stop (the keep-alive's own tick looks). */
    blindMs: number;
    limits: Partial<StopLimits>;
}

/** A command is whole degrees, so a fraction this small is inside the window: a map whose RO
 *  breakpoint is 29.9988 put a cell exactly 15 degrees away at 15.0003 and refused it (the first
 *  real file: 7 of 110 cells, screen check of 2026-12-21). */
export const WINDOW_EPS = 0.05;

export const CAM_CONTROLLER_DEFAULTS: CamControllerOptions = {
    freshMs: 1000,
    rampStepDeg: 2,
    rampIntervalMs: 150,
    keepAliveMs: 2000,
    arrivalTimeoutMs: 6000,
    releaseWaitMs: 3000,
    mapFollowMs: 400,
    parkedMaxKmh: 2,
    windowDeg: 15,
    maxStepPct: 10,
    maxTotalPct: 15,
    maxStepDegNoSim: 5,
    fullLoadRo: 85,
    rpmAbovePoint: 800,
    idleMaxRpm: 2000,
    overrideLostSamples: 2,
    mapNowWindowMs: 5000,
    follow: FOLLOW_DEFAULTS,
    followReleaseWaitMs: 2500,
    followReleaseMaxMs: 1500,
    mapGapSamples: 2,
    overrideWaitSamples: 4,
    blindMs: 2000,
    limits: {},
};

/** Two things the D1 gate names that the VANOS record cannot read; the screen asks the driver to
 *  look at the car's own gauges for them. */
export const GATE_UNCHECKED = ['oilTemp', 'voltage'] as const;

export type CamPhase =
    | 'idle'          // no plan
    | 'armed'         // a plan, nothing commanded yet (or between steps, at the last arrival)
    | 'moving'        // ramping / waiting for arrival
    | 'holding'       // arrived at step n
    | 'waiting'       // a follow plan at stage n, nothing commanded: waiting for a steady stretch in the range
    | 'following'     // a follow plan: a command per sample, along the copy
    | 'releasing'     // a follow plan: the hold was let go, waiting to see the cam back on the map
    | 'stopping'      // the stop ladder is running
    | 'stopped'       // the cams are confirmed back on the map
    | 'mapFollow';    // the override would not drop; the map's angle is being sent

export type ReleaseRung = 'keepAliveStopped' | 'diagnosticEnded' | 'none';

export interface CamState {
    phase: CamPhase;
    plan: CamPlan | null;
    /** The step the cams are at or moving to; 0 before the first. */
    step: number;
    /** What was last sent per cam (null = never / left to the map). */
    sent: { intake: number | null; exhaust: number | null };
    command: AcceptedCommand | null;
    keepAliveOn: boolean;
    stopReason: StopReason | null;
    releasedBy: ReleaseRung | null;
    /** From the stop to the confirmed return, ms (the idle test's item ②). */
    releasedAfterMs: number | null;
    /** From the rung that worked (the keep-alive stopped, or the diagnostic mode ended) to the
     *  confirmed return, ms: how quickly this car lets go, which the follow form stands on. */
    releasedRungMs: number | null;
    /** Of `releasedRungMs`, the part until the DME itself dropped the command: from the rung that
     *  worked to the first sample with neither override bit up. The rest is the cam moving back.
     *  One sample period (0.43 s) is as fine as it can be told (the screen shows the two apart, so
     *  a slow return can be put down to the DME or to the cam: owner, 2026-12-23). */
    releasedOverrideMs: number | null;
    /** The samples stood away around the release, so its times say how long the page stood still. */
    releasedAcrossGap?: boolean;
    /**
     * After a stop nothing could confirm (a lost link, an ended record, samples that stopped): what
     * the samples that came later showed, two in a row. 'back' = no override bit and the cams at the
     * map's angle; 'held' = the DME still had the command, and this side ended the diagnostic mode;
     * 'heldThenBack' = the same, and the cams were then seen back. Null until samples say, and for
     * every stop that was confirmed when it happened (`releasedBy`).
     */
    seenLater: 'back' | 'held' | 'heldThenBack' | null;
    /** A follow plan's account of itself; null for the other plans. */
    follow: FollowStatus | null;
    /** Plain words for the screen, Japanese. Always says what is happening and what to do. */
    message: string;
}

/** What a follow plan has done so far (the first road run's check reads it). */
export interface FollowStatus {
    cam: Cam;
    /** Times the app started to follow. */
    engagements: number;
    /** The last let-go, and how long the cam took to be back on the map (null until confirmed). */
    lastLetGo: { reason: LetGoReason; returnMs: number | null } | null;
    /** Confirmed let-goes, and the slowest of them. */
    letGoes: number;
    worstReturnMs: number | null;
}

/** One sample as a follow plan read it — what the results count with (useCamTest). */
export interface FollowTick {
    atMs: number;
    step: number;
    stage: number;
    cam: Cam;
    /** The app was following when the sample came, and went on following after it. */
    following: boolean;
    /** Which stretch of following this is (1, 2, …). */
    engagement: number;
    /** What was commanded when the sample was taken, °KW (null: nothing). */
    sent: number | null;
    /** The copy's angle where the engine was, and how much of it is the stage's offset. */
    copy: number;
    offset: number;
    /** The change the car measured in this sample: its cam minus what its own map asks for, °KW. */
    delta: number | null;
    /** The command was within `countDeg` of the copy and the car said the cam was at the command. */
    tracking: boolean;
    /** The changed cell nearest the engine, when there is one. */
    cell: FollowCell | null;
    /** The sample counts for `cell`: the car says the cam is under the command, the change it
     *  measured is the cell's own at this stage, and the engine is in the cell's place (follow.ts). */
    counted: boolean;
}

export interface CamDeps {
    link: CamLink;
    now(): number;
    sleep(ms: number): Promise<void>;
    setInterval(fn: () => void, ms: number): unknown;
    clearInterval(handle: unknown): void;
    /** The map's own target at the sample's rpm and RO, for rung 3. Null when the BIN cannot say. */
    mapTarget?(s: GateSample): { intake: number; exhaust: number } | null;
    /** Reference ignition for the sample's cell, or null (then that stop condition is not checked). */
    ignitionRef?(s: GateSample): number | null;
    /** This cam has been moved and compared at part load near this engine speed, on the table the
     *  car holds now (a step with a ratio). A full-load step is armed only where it has: the
     *  design's "a full-load command only where the same band was compared at part load" (§3.5).
     *  The band, not the angle: the map's angle at part load is far from the one at full load (the
     *  intake of the first car: 25° at RO 20, 0° at full load, 3,100 rpm), so the same angle is
     *  often outside the ±15° a plan may reach there. */
    partLoadCompared?(cam: Cam, rpm: number): boolean;
    /** How this car lets go of a hold quickly, as the idle test found it: the rung that brought the
     *  cams back within `followReleaseMaxMs`, or null when none did (or the test is not done). A
     *  follow plan is armed only with one, and uses it from the start (design §3.5). */
    quickRelease?(): 'keepAliveStopped' | 'diagnosticEnded' | null;
    /** The way THIS stop lets go first, whatever the car is known for: a try of the parked test
     *  times one way by itself — the first try stopping the keep-alive, the second ending the
     *  diagnostic mode at once, after the first took longer than 1.5 s (owner, 2026-12-23:
     *  「こうなった場合次はどうするのですか？」). Null for every other stop. */
    releaseWith?(): 'keepAliveStopped' | 'diagnosticEnded' | null;
    /** The first road run (following the car's own map, no angle changed) passed on this car. A
     *  follow plan with a changed stage is armed only after it. */
    followChecked?(): boolean;
    onChange?(state: CamState): void;
}

export type Refusal =
    | 'notIdle' | 'emptyPlan' | 'badNumbering' | 'notStorable' | 'cantHandBack' | 'notParked' | 'idleTestFirst'
    | 'noPoint' | 'noMap' | 'outsideWindow' | 'stepTooLarge' | 'totalTooLarge' | 'partLoadFirst'
    | 'noFollow' | 'releaseSlow' | 'followCheckFirst'
    | 'noPlan' | 'stopped' | 'busy' | 'wrongStep' | 'planEnd'
    | 'noCams' | 'staleCams' | 'loadTooHigh';

export interface Outcome { ok: boolean; refusal?: Refusal; message: string }

const CAMS: readonly Cam[] = ['intake', 'exhaust'];
const pinOf = (cam: Cam): VanosPinValue => (cam === 'intake' ? VanosPin.INTAKE : VanosPin.EXHAUST);
const has = (x: number | undefined): x is number => typeof x === 'number' && Number.isFinite(x);

const STOP_WORDS: Record<StopReason, string> = {
    egt: '排気温度が上限を超えました',
    lean: 'λ 積分器が 1.15 を超えました（薄い側）',
    ignition: '点火時期が基準より 4 度以上遅れました',
    camGap: '実際のカム角と指令の角度の差が 8 度以上になりました',
    overrideLost: 'DME 側で指令が解除されていました',
    rpmLimit: '回転数が、このステップで角度を指令する範囲を超えました',
    notReleased: '指令を解除しても、カムがマップの角度に戻ったと確かめられませんでした',
    noSamples: '車からのサンプルが届かなくなりました。止める条件を確かめられないので、指令を続けません',
    linkLost: '車との接続が切れました',
    recordEnded: '記録が終わりました',
    arrivalTimeout: '時間内に指令の角度へ届きませんでした',
    refused: 'DME が指令を受けませんでした',
    exception: '指令の途中で例外が起きました',
    operator: '「止める」が押されました',
    testEnd: '動作テストの手順が終わりました',
};

export class CamTestController {
    private readonly o: CamControllerOptions;
    private readonly readings: (CamReading & GateSample)[] = [];
    private latest: (GateSample & { atMs: number }) | null = null;
    /** The map's angles of the last few seconds of samples (`mapHere`). */
    private mapRecent: { atMs: number; intake: number; exhaust: number }[] = [];
    private keepAliveHandle: unknown = null;
    private followHandle: unknown = null;
    /** Bumped by every stop, so an in-flight ramp sees it and gives up. */
    private epoch = 0;
    private seq = 0;
    /** Samples in a row, while holding, whose commanded cam had its override bit down. */
    private overrideDownRun = 0;
    /** A lost link or an ended record that arrived while the stop ladder was still waiting. */
    private stopInterrupt: 'linkLost' | 'recordEnded' | null = null;
    /** A stop that ended unconfirmed: when, and why it stopped, until later samples say what the car did. */
    private late: { atMs: number; why: string; ended: boolean } | null = null;
    private idlePassed: boolean;
    private s: CamState;
    // ── Following a copy (a 'follow' plan) ──
    /** The sample before this one, as the follow rules read it. */
    private fPrev: FollowPoint | null = null;
    private fPrevAt: number | null = null;
    private fSteady = 0;
    private fTrack = { caughtUp: false, samples: 0, allowed: 0 };
    private fEngagement = 0;
    private fSending = false;
    /** The override bit was seen up in this stretch; samples since its first command without it. */
    private fOverrideSeen = false;
    private fNoOverride = 0;
    private fFirstAcceptMs: number | null = null;
    /** While a let-go waits: looks whether samples come at all. */
    private silenceHandle: unknown = null;
    private fRelease: { atMs: number; reason: LetGoReason } | null = null;
    private mapGapRun = 0;
    /** While following: when the car last said the cams were where the command says. */
    private fLastHeldMs: number | null = null;
    private fStats = { followed: 0, tracked: 0 };
    private fTick: FollowTick | null = null;

    private readonly d: CamDeps;

    constructor(deps: CamDeps, opts: Partial<CamControllerOptions> = {}, idleTestPassed = false) {
        this.d = deps;
        this.o = { ...CAM_CONTROLLER_DEFAULTS, ...opts };
        this.idlePassed = idleTestPassed;
        this.s = {
            phase: 'idle', plan: null, step: 0, sent: { intake: null, exhaust: null }, command: null,
            keepAliveOn: false, stopReason: null, releasedBy: null, releasedAfterMs: null, releasedRungMs: null, releasedOverrideMs: null, seenLater: null, follow: null,
            message: '計画がありません。停車中に計画をセットしてください。',
        };
    }

    get state(): CamState { return { ...this.s, sent: { ...this.s.sent } }; }
    get idleTestPassed(): boolean { return this.idlePassed; }

    private set(patch: Partial<CamState>) {
        this.s = { ...this.s, ...patch };
        this.d.onChange?.(this.state);
    }
    /** A change nobody is told of: the command of one sample while following (the page must not
     *  re-render per sample; the transitions are told). */
    private quiet(patch: Partial<CamState>) { this.s = { ...this.s, ...patch }; }

    /** The last sample as the follow plan read it; null when the plan is not one, or it could not be read. */
    get followTick(): FollowTick | null { return this.fTick; }
    /** While following: samples, and those with the command within `countDeg` of the copy. */
    get followStats(): { followed: number; tracked: number } { return { ...this.fStats }; }

    /** Record that the first idle test passed (a person confirms ① – ④ on the screen). */
    markIdleTestPassed(): void { this.idlePassed = true; }
    /** The idle test belongs to a car: opening another car's session takes the pass away again. */
    setIdleTestPassed(passed: boolean): void { this.idlePassed = passed; }

    // ── Samples ──────────────────────────────────────────────────────────────────────────────────

    /** Every live sample goes through here. Checks the stop conditions while anything is commanded. */
    onSample(sample: GateSample): void {
        const atMs = this.d.now();
        const r = { ...sample, atMs };
        this.latest = r;
        const mapNow = this.d.mapTarget?.(sample) ?? null;
        if (mapNow) {
            this.mapRecent.push({ atMs, ...mapNow });
            while (this.mapRecent.length > 1 && atMs - this.mapRecent[0].atMs > this.o.mapNowWindowMs) this.mapRecent.shift();
        }
        if (has(r.evan1Ist) || has(r.avan1Ist) || has(r.evan1St)) {
            this.readings.push(r);
            if (this.readings.length > 400) this.readings.splice(0, this.readings.length - 400);
        }
        this.fTick = null;
        if (this.late && this.s.phase === 'stopped') { this.lookLater(); return; }
        if (this.s.plan?.kind === 'follow' && (this.s.phase === 'waiting' || this.s.phase === 'following' || this.s.phase === 'releasing')) {
            this.followSample(r);
            return;
        }
        if (this.s.phase === 'moving' || this.s.phase === 'holding') {
            const ref = this.d.ignitionRef?.(sample) ?? null;
            let why = this.mapGapStands(stopCondition(r, this.s.sent, ref, this.o.limits), r);
            // The step's own range of engine speed (design §3.5): outside it the angle is let go.
            const limit = this.rpmLimit();
            // Under load only: the cams are moved off the throttle, at whatever speed the car is rolling.
            const st = this.s.plan?.steps[this.s.step - 1];
            const loaded = !st || !has(sample.rawLoad) || sample.rawLoad > st.moveMaxRo;
            if (!why && limit !== null && loaded && has(r.rpm) && r.rpm > limit) why = 'rpmLimit';
            // The DME let go by itself (its diagnostic session fell, VANOS gave up): from here the
            // cams are on the map whatever this side believes, so stop and say so.
            // A cam that is away from the command WITH its override bit down is the same event, said
            // by its cause: the gap is there because the DME let go.
            if ((!why || why === 'camGap') && this.s.phase === 'holding' && this.s.command) {
                const down = overrideDown(r, this.s.command);
                this.overrideDownRun = down === true ? this.overrideDownRun + 1 : down === false ? 0 : this.overrideDownRun;
                if (this.overrideDownRun >= this.o.overrideLostSamples || (why === 'camGap' && down === true)) why = 'overrideLost';
            }
            if (why) void this.stop(why);
        }
    }

    /** The engine speed above which the current step is let go; null when it has none. */
    private rpmLimit(): number | null {
        const plan = this.s.plan;
        const st = plan?.steps[this.s.step - 1];
        if (!plan || !st) return null;
        return st.maxRpm ?? (st.at ? st.at.rpm + this.o.rpmAbovePoint : plan.kind === 'idle' ? this.o.idleMaxRpm : null);
    }

    /**
     * The stop conditions that are NOT being checked on the latest sample, in the screen's words:
     * a condition whose value is absent is skipped, and the driver has to know which (review,
     * 2026-12-21). Empty when all are.
     */
    uncheckedNow(): string[] {
        const s = this.latest;
        const out: string[] = [];
        if (!s || !has(s.exhaustTemp)) out.push('排気温度（読めていません）');
        if (!s || (!has(s.stft1) && !has(s.stft2))) out.push('λ 積分器（読めていません）');
        if (!s || (this.d.ignitionRef?.(s) ?? null) === null) out.push('点火時期の遅れ（この回転数と開度を、マップの角度のままで走った記録がまだ無いので、比べられません）');
        return out;
    }

    /**
     * The angles the car's map holds where the engine is now: the mean over the last few seconds of
     * samples, not one sample's. At idle the maps are steep in RO (the 0401 exhaust map moves 12
     * degrees for one point of RO), so one sample's lookup wanders by several degrees with the
     * sample's own noise, and a plan that was 5 degrees from the map a moment ago would be refused
     * as 8 degrees away (found by the workflow simulation, 2026-12-21). The plan editor's example
     * plan and `checkWindow` both read this.
     */
    mapHere(): { intake: number; exhaust: number } | null {
        const now = this.d.now();
        const xs = this.mapRecent.filter(m => now - m.atMs <= this.o.mapNowWindowMs);
        if (!xs.length) return null;
        const mean = (k: 'intake' | 'exhaust') => xs.reduce((a, m) => a + m[k], 0) / xs.length;
        return { intake: mean('intake'), exhaust: mean('exhaust') };
    }

    /** The limits in force, for the screen (the exhaust temperature limit is fixed in the app). */
    /** The last three samples came close together, the last of them just now: the page is not standing still. */
    samplesFlow(): boolean {
        const x = [...this.readings.slice(-3).map(r => r.atMs), this.d.now()];
        return x.length === 4 && x.every((t, i) => i === 0 || t - x[i - 1] <= this.o.freshMs);
    }

    /** Waits for that, a few seconds at most. */
    async waitFlow(): Promise<void> {
        const until = this.d.now() + this.o.arrivalTimeoutMs;
        while (!this.samplesFlow() && !this.stopInterrupt && this.d.now() < until) await this.d.sleep(50);
    }

    get limits(): StopLimits { return { ...STOP_LIMITS, ...this.o.limits }; }

    /** The link went away. Same path as everything else. */
    onLinkLost(): void { this.endWithoutSamples('linkLost'); }

    /** The record stopped: no more samples will come, so nothing after this can be confirmed. */
    onRecordEnded(): void { this.endWithoutSamples('recordEnded'); }

    private endWithoutSamples(reason: 'linkLost' | 'recordEnded') {
        // 'stopping' too: the ladder is waiting for samples that will not come, and has to be told.
        if (this.s.keepAliveOn || ['moving', 'holding', 'following', 'releasing', 'mapFollow', 'stopping'].includes(this.s.phase)) {
            void this.stop(reason);
        }
    }

    // ── Arming ───────────────────────────────────────────────────────────────────────────────────

    arm(plan: CamPlan): Outcome {
        if (!['idle', 'armed', 'stopped'].includes(this.s.phase) || this.s.command) {
            return this.refuse('notIdle', '指令が出ている間は計画をセットできません。先に止めてください。');
        }
        this.late = null;
        if (plan.steps.length === 0) return this.refuse('emptyPlan', 'ステップの無い計画です。');
        if (plan.steps.some((st, i) => st.n !== i + 1)) return this.refuse('badNumbering', 'ステップの番号は 1 から順に振ってください。');
        if (plan.kind === 'follow') return this.armFollow(plan);
        for (const st of plan.steps) {
            for (const cam of CAMS) {
                const a = st[cam];
                if (a !== null && !isStorable(cam, a)) {
                    return this.refuse('notStorable', `ステップ ${st.n} の${cam === 'intake' ? '吸気' : '排気'} ${a}° は、マップに書き戻せる範囲の外です（吸気 0〜60、排気 0〜45 °KW）。`);
                }
            }
        }
        for (const cam of CAMS) {
            const first = plan.steps.findIndex(st => st[cam] !== null);
            const back = first < 0 ? undefined : plan.steps.slice(first).find(st => st[cam] === null);
            if (back) {
                return this.refuse('cantHandBack', `ステップ ${back.n} で${cam === 'intake' ? '吸気' : '排気'}をマップに戻すことになっています。`
                    + '片方のカムだけをマップに戻す指令は無いので、一度動かしたカムには、後のステップでも角度を入れてください。');
            }
        }
        if (plan.kind === 'drive' && !this.idlePassed) {
            return this.refuse('idleTestFirst', '走行のテストの前に、停車中のカム角の動作テストを済ませてください。');
        }
        const window = this.checkWindow(plan);
        if (window) return window;
        const v = this.latest?.vehicleSpeed;
        if (!has(v) || v > this.o.parkedMaxKmh) {
            return this.refuse('notParked', has(v) ? '計画は停車中にセットしてください。' : '車速が読めていません。接続して記録を始めてから、停車中にセットしてください。');
        }
        this.set({
            phase: 'armed', plan, step: 0, command: null, stopReason: null, releasedBy: null, seenLater: null, releasedAcrossGap: false, releasedAfterMs: null, releasedRungMs: null, releasedOverrideMs: null, follow: null,
            sent: { intake: null, exhaust: null },
            message: `計画をセットしました（${plan.steps.length} ステップ）。「次へ」でステップ 1 へ進みます。`,
        });
        return { ok: true, message: this.s.message };
    }

    /**
     * A follow plan (part load, design 0.13): held to the same limits as any plan, on EVERY changed
     * cell at every stage — the copy is those cells and the straight lines between them, so inside
     * the limits at the cells is inside them everywhere. And two things only this form needs: a car
     * that lets go of a hold quickly (the idle test), and the first road run passed before any stage
     * that changes an angle.
     */
    private armFollow(plan: CamPlan): Outcome {
        const spec = plan.follow;
        if (!spec || !spec.cells.length || plan.steps.some(st => st.intake !== null || st.exhaust !== null || !spec.offsets[st.stage ?? 0])) {
            return this.refuse('noFollow', 'この計画には、試験用マップ（変えるセルと、ステップごとの角度）がありません。');
        }
        if (!this.idlePassed) {
            return this.refuse('idleTestFirst', '走行のテストの前に、停車中のカム角の動作テストを済ませてください。');
        }
        if (!this.d.quickRelease?.()) {
            return this.refuse('releaseSlow', `アイドルでの確認で、指令を解除してからカムがマップの角度に戻るまでが ${(this.o.followReleaseMaxMs / 1000).toFixed(1)} 秒以内だった車だけが、走行の試験に進めます。`
                + 'この車では、まだ確かめていないか、それより長くかかりました。アクセルが動いたときに、カムが前の角度に残る時間が長すぎるためです。');
        }
        const changes = plan.steps.some(st => (st.stage ?? 0) > 0);
        if (changes && !this.d.followChecked?.()) {
            return this.refuse('followCheckFirst', 'カム角を変更する測定の前に、走行中の動作テストを一度済ませてください。カム角は変更せずに、アプリが車のマップの角度を指令し、カムが追従するかを確かめるだけの走行です。');
        }
        const window = this.checkFollow(plan, spec);
        if (window) return window;
        const v = this.latest?.vehicleSpeed;
        if (!has(v) || v > this.o.parkedMaxKmh) {
            return this.refuse('notParked', has(v) ? '計画は停車中にセットしてください。' : '車速が読めていません。接続して記録を始めてから、停車中にセットしてください。');
        }
        this.fPrev = null; this.fSteady = 0; this.fEngagement = 0; this.fRelease = null; this.fStats = { followed: 0, tracked: 0 }; this.fTick = null;
        this.set({
            phase: 'armed', plan, step: 0, command: null, stopReason: null, releasedBy: null, seenLater: null, releasedAcrossGap: false, releasedAfterMs: null, releasedRungMs: null,
            sent: { intake: null, exhaust: null },
            follow: { cam: spec.cam, engagements: 0, lastLetGo: null, letGoes: 0, worstReturnMs: null },
            message: `計画をセットしました（${plan.steps.length} ステップ、${spec.cells.length} か所）。「次へ」でステップ 1 へ進みます。`,
        });
        return { ok: true, message: this.s.message };
    }

    private checkFollow(plan: CamPlan, spec: FollowSpec): Outcome | null {
        const cam = spec.cam;
        const ja = cam === 'intake' ? '吸気' : '排気';
        const stages = Math.max(...plan.steps.map(st => st.stage ?? 0));
        for (const c of spec.cells) {
            const where = `${c.rpm.toLocaleString('en-US')} rpm・RO ${c.ro} の${ja}`;
            const map = this.d.mapTarget?.({ rpm: c.rpm, rawLoad: c.mapRo })?.[cam];
            if (!has(map)) {
                return this.refuse('noMap', '車のマップの角度が読めないので、計画の角度がマップから 15 度以内かを確かめられません。BIN を読み、記録を始めてからセットしてください。');
            }
            let prevA = map;
            let prevPct = { min: 0, max: 0 };
            for (let k = 1; k <= stages; k++) {
                const a = cellAngle(c, k);
                if (!isStorable(cam, a)) {
                    return this.refuse('notStorable', `${where} ${a}° は、マップに書き戻せる範囲の外です（吸気 0〜60、排気 0〜45 °KW）。`);
                }
                if (Math.abs(a - map) > this.o.windowDeg + WINDOW_EPS) {
                    return this.refuse('outsideWindow', `${where} ${a}° は、車のマップの角度（${map.toFixed(1)}°）から ${this.o.windowDeg} 度より離れています。`);
                }
                const e = c.expected[Math.min(k, c.expected.length - 1)] ?? null;
                const moved = Math.abs(a - map) > 0.75;
                if (!e && Math.abs(a - prevA) > this.o.maxStepDegNoSim + 0.5) {
                    return this.refuse('stepTooLarge', `${where}は、前のステップから ${Math.abs(a - prevA).toFixed(0)} 度動きます。シミュレーションの無いステップでは、一度に ${this.o.maxStepDegNoSim} 度までです。`);
                }
                if (e && moved) {
                    const change = Math.max(Math.abs(e.max - prevPct.max), Math.abs(e.min - prevPct.min));
                    if (change > this.o.maxStepPct) {
                        return this.refuse('stepTooLarge', `${where} ${a}° は、シミュレーションでは前のステップから空気量が ${change.toFixed(1)} % 変わります。一度に動かすのは ${this.o.maxStepPct} % までです。PC の計算に、間の角度のステップを出してもらってください。`);
                    }
                    if (e.max > this.o.maxTotalPct) {
                        return this.refuse('totalTooLarge', `${where} ${a}° は、シミュレーションではマップの角度より空気量が最大 ${e.max.toFixed(1)} % 増えます。表を変えずに試すのは +${this.o.maxTotalPct} % までです。`);
                    }
                }
                if (e) prevPct = e;
                prevA = a;
            }
        }
        return null;
    }

    /**
     * The limits a plan is held to before anything is sent (design §11.1, the owner's conditions
     * for opening the cam command to everyone, D6). Until 2026-12-21 the design said the app held
     * them and the code did not (independent review):
     *
     *   - every step of a driving plan names the point it is for, and its angle is within
     *     `windowDeg` of the angle the car's own map holds there (an idle plan: of the map's angle
     *     where the engine is now);
     *   - with a simulation, the simulated air changes by no more than `maxStepPct` from one step
     *     to the next and stands no more than `maxTotalPct` above the map's angles; without one, a
     *     cam moves by no more than `maxStepDegNoSim` a step;
     *   - a full-load step is armed only where the same cam has been compared at part load in
     *     the same band of engine speed (part load first, full load last).
     */
    private checkWindow(plan: CamPlan): Outcome | null {
        const ja = (cam: Cam) => (cam === 'intake' ? '吸気' : '排気');
        let prevPct = { min: 0, max: 0 };
        const prevDeg: Record<Cam, number | null> = { intake: null, exhaust: null };
        for (const st of plan.steps) {
            if (plan.kind === 'drive' && !st.at) {
                return this.refuse('noPoint', `ステップ ${st.n} に、試す回転数と RO がありません。走行の計画は、ステップごとに、試す回転数と RO を決めてください。`);
            }
            const map = st.at ? this.d.mapTarget?.({ rpm: st.at.rpm, rawLoad: st.at.ro }) ?? null : this.mapHere();
            if (!map) {
                return this.refuse('noMap', '車のマップの角度が読めないので、計画の角度がマップから 15 度以内かを確かめられません。BIN を読み、記録を始めてからセットしてください。');
            }
            let moved = false;
            for (const cam of CAMS) {
                const a = st[cam];
                if (a === null) continue;
                if (Math.abs(a - map[cam]) > this.o.windowDeg + WINDOW_EPS) {
                    return this.refuse('outsideWindow', `ステップ ${st.n} の${ja(cam)} ${a}° は、車のマップの角度（${map[cam].toFixed(1)}°）から ${this.o.windowDeg} 度より離れています。`);
                }
                const from = prevDeg[cam] ?? map[cam];
                if (Math.abs(a - map[cam]) > 0.75) moved = true;
                if (!st.expectedPct && Math.abs(a - from) > this.o.maxStepDegNoSim + 0.5) {
                    return this.refuse('stepTooLarge', `ステップ ${st.n} の${ja(cam)}は、前のステップから ${Math.abs(a - from).toFixed(0)} 度動きます。シミュレーションの無いステップでは、一度に ${this.o.maxStepDegNoSim} 度までです。`);
                }
                prevDeg[cam] = a;
            }
            if (st.expectedPct) {
                const e = st.expectedPct;
                // A step on the map's own angles is where a stop goes too, at once: going back to it
                // is not held to the step size. The next step is measured from its simulated value
                // (zero for the file's reference; not zero when the simulation was made on an
                // earlier table and the map has since been written to one of its test angles).
                if (moved) {
                    const change = Math.max(Math.abs(e.max - prevPct.max), Math.abs(e.min - prevPct.min));
                    if (change > this.o.maxStepPct) {
                        return this.refuse('stepTooLarge', `ステップ ${st.n} は、シミュレーションでは前のステップから空気量が ${change.toFixed(1)} % 変わります。一度に動かすのは ${this.o.maxStepPct} % までです。PC の計算に、間の角度のステップを出してもらってください。`);
                    }
                    if (e.max > this.o.maxTotalPct) {
                        return this.refuse('totalTooLarge', `ステップ ${st.n} は、シミュレーションではマップの角度より空気量が最大 ${e.max.toFixed(1)} % 増えます。表を変えずに試すのは +${this.o.maxTotalPct} % までです。`);
                    }
                }
                prevPct = e;
            }
            if (moved && st.at && st.at.ro >= this.o.fullLoadRo) {
                for (const cam of CAMS) {
                    const a = st[cam];
                    if (a === null || Math.abs(a - map[cam]) <= 0.75) continue;
                    if (!this.d.partLoadCompared?.(cam, st.at.rpm)) {
                        return this.refuse('partLoadFirst', `ステップ ${st.n} は全開のステップです。全開で試す前に、近い回転数（${st.at.rpm.toLocaleString('en-US')} rpm の前後 300 rpm）の部分負荷で、${ja(cam)}を動かして比べ終えてください。順番は部分負荷が先、全開が最後です。`);
                    }
                }
            }
        }
        return null;
    }

    // ── Stepping ─────────────────────────────────────────────────────────────────────────────────

    /** The gate at this moment, for step `st`. */
    gate(st: CamStep): Outcome {
        const s = this.latest;
        const now = this.d.now();
        if (!s) return this.refuse('noCams', 'サンプルがまだありません。', false);
        const cam = [...this.readings].reverse().find(r => has(r.evan1Ist) && has(r.avan1Ist) && has(r.evan1St) && has(r.avan1St));
        if (!cam) return this.refuse('noCams', '両方の実際のカム角が読めていません。VANOS の記録で始めてください。', false);
        if (now - cam.atMs > this.o.freshMs) return this.refuse('staleCams', 'カム角の読みが古くなっています。', false);
        if (!has(s.rawLoad) || s.rawLoad > st.moveMaxRo) {
            return this.refuse('loadTooHigh', `角度を動かすのは RO ${st.moveMaxRo} % 以下のときだけです。アクセルを戻してください。`, false);
        }
        return { ok: true, message: '条件が揃っています。' };
    }

    /**
     * Go to step `n`. Only the step after the current one; the voice and the screen both come here.
     * Resolves when the cams arrived, or the step was refused, or a stop happened on the way.
     */
    async next(n: number): Promise<Outcome> {
        const plan = this.s.plan;
        if (this.s.phase === 'stopped' || this.s.phase === 'stopping' || this.s.phase === 'mapFollow') {
            return this.refuse('stopped', '止めたあとです。続けるには計画をセットし直してください。', false);
        }
        if (!plan || this.s.phase === 'idle') return this.refuse('noPlan', 'セットした計画がありません。', false);
        if (this.s.phase === 'moving') return this.refuse('busy', `ステップ ${this.s.step} へ動いている途中です。`, false);
        if (this.s.phase === 'releasing') return this.refuse('busy', 'カムを DME の制御に戻している途中です。戻ったのを確かめてから、もう一度言ってください。', false);
        if (n !== this.s.step + 1) {
            return this.refuse('wrongStep', `いまはステップ ${this.s.step} です。次はステップ ${this.s.step + 1} で、ステップ ${n} ではありません。`, false);
        }
        const st = plan.steps[n - 1];
        if (!st) return this.refuse('planEnd', '計画の最後のステップまで来ています。', false);
        if (plan.kind === 'follow') return this.nextStage(n, st);
        const g = this.gate(st);
        if (!g.ok) return g;

        const epoch = this.epoch;
        this.set({ phase: 'moving', step: n, command: null, message: `ステップ ${n} へ動かしています…` });
        try {
            this.startKeepAlive();          // hold the session before anything is commanded
            const ramps = CAMS.map(cam => {
                const want = st[cam];
                if (want === null) return [] as number[];
                const from = this.s.sent[cam] ?? this.actual(cam) ?? want;
                return planRamp(from, want, this.o.rampStepDeg);
            });
            const len = Math.max(ramps[0].length, ramps[1].length, 1);
            for (let i = 0; i < len; i++) {
                for (const [k, cam] of CAMS.entries()) {
                    const want = st[cam];
                    if (want === null) continue;
                    const angle = ramps[k][i] ?? (i === 0 && ramps[k].length === 0 ? want : undefined);
                    if (angle === undefined) continue;
                    if (epoch !== this.epoch) return { ok: false, message: this.s.message };
                    const ack = await this.d.link.setVanosTarget(pinOf(cam), angle);
                    if (epoch !== this.epoch) return { ok: false, message: this.s.message };
                    if (!ack.accepted) {
                        await this.stop('refused', ack.message);
                        return { ok: false, message: this.s.message };
                    }
                    this.set({ sent: { ...this.s.sent, [cam]: angle } });
                }
                if (i < len - 1) await this.d.sleep(this.o.rampIntervalMs);
            }
            const command: AcceptedCommand = {
                seq: ++this.seq, intake: st.intake, exhaust: st.exhaust, acceptedAtMs: this.d.now(),
            };
            this.set({ command, message: `ステップ ${n} の角度を送りました。届くのを待っています…` });
            const deadline = command.acceptedAtMs + this.o.arrivalTimeoutMs;
            while (this.d.now() < deadline) {
                if (epoch !== this.epoch) return { ok: false, message: this.s.message };
                const v = judgeArrival(command, this.readings);
                if (v.ok) {
                    this.overrideDownRun = 0;
                    this.set({ phase: 'holding', message: this.arrivedWords(st) });
                    return { ok: true, message: this.s.message };
                }
                await this.d.sleep(100);
            }
            if (epoch === this.epoch) await this.stop('arrivalTimeout', this.arrivalWhy(judgeArrival(command, this.readings)));
            return { ok: false, message: this.s.message };
        } catch (e) {
            if (epoch === this.epoch) await this.stop('exception', e instanceof Error ? e.message : String(e));
            return { ok: false, message: this.s.message };
        }
    }

    // ── Following a copy (part load, design 0.13) ───────────────────────────────────────────────

    /** A follow plan's "next": the stage changes; what is sent follows from the samples. No gate on
     *  the opening — the cam is moved under load, a little per sample, which is what the owner
     *  allowed for this form (D14) — and nothing to wait for, so it answers at once. */
    private nextStage(n: number, st: CamStep): Outcome {
        // The app must be seeing both cams now, as for any step: a stage does not begin blind.
        const seen = [...this.readings].reverse().find(r => has(r.evan1Ist) && has(r.avan1Ist) && has(r.evan1St) && has(r.avan1St));
        const newest = this.readings.at(-1);
        if (!seen || !newest || seen !== newest) return this.refuse('noCams', '両方の実際のカム角が読めていません。VANOS の記録で始めてください。', false);
        if (this.d.now() - seen.atMs > this.o.freshMs) return this.refuse('staleCams', 'カム角の読みが古くなっています。', false);
        // The first gap after a stage change is the stage's own step, not "cannot be followed".
        this.fTrack = { caughtUp: false, samples: 0, allowed: catchUpAllowance(this.o.maxStepDegNoSim, this.o.follow) };
        const b = this.s.plan!.follow!.box;
        const range = `${Math.round(b.rpmMin).toLocaleString('en-US')}〜${Math.round(b.rpmMax).toLocaleString('en-US')} rpm`;
        this.set({
            step: n, phase: this.s.phase === 'armed' ? 'waiting' : this.s.phase,
            message: `ステップ ${n}${st.label ? `（${st.label}）` : ''}です。${range} の範囲をアクセル一定で通る間、アプリがカムを試験用マップの角度に追従させます。`,
        });
        return { ok: true, message: this.s.message };
    }

    /** One sample of a follow plan: decide (start, go on, let go), then send at most one command. */
    private followSample(r: CamReading & GateSample): void {
        const plan = this.s.plan!;
        const spec = plan.follow!;
        const st = plan.steps[this.s.step - 1];
        if (!st) return;
        const fo = this.o.follow;
        const cam = spec.cam;
        const stage = st.stage ?? 0;

        if (this.s.phase === 'releasing') { this.awaitRelease(); this.fPrev = null; this.fSteady = 0; return; }

        // The samples were away while the cam was held (the page stood still before the keep-alive's
        // tick could look): the DME may have let go meanwhile. Let go here too, and start afresh.
        if (this.s.phase === 'following' && this.fPrevAt !== null && r.atMs - this.fPrevAt > this.o.blindMs) {
            this.letGo('noSamples');
            this.fPrev = null; this.fSteady = 0;
            return;
        }
        const soll = cam === 'intake' ? r.evanSoll : r.avanSoll;
        const map = has(soll) ? soll : this.d.mapTarget?.(r)?.[cam];
        if (!has(r.rpm) || !has(r.rawLoad) || !has(map)) {
            // A sample that cannot say where the engine is: nothing is decided on it, and a stretch
            // of following does not go on blind.
            if (this.s.phase === 'following') this.letGo('outside');
            this.fPrev = null; this.fSteady = 0;
            return;
        }
        // The plan's grid is on its own RO (follow.ts `FollowSpec.named`): the logged opening is
        // read onto it before the grid is asked anything. The car's map is read with the logged one.
        const y = gridRo(spec, r.rpm, r.rawLoad);
        const offset = offsetAt(spec, stage, r.rpm, y);
        const copy = map + offset;
        // A standing car is not in the range, wherever its idle lies: the test is of driving, and
        // at idle the DME learns the cams' stops (checks.ts `standingAt` counts a drive the same way).
        const standing = has(r.vehicleSpeed) && r.vehicleSpeed <= this.o.parkedMaxKmh;
        const cur: FollowPoint = { rpm: r.rpm, ro: r.rawLoad, copy, inside: !standing && inBox(spec, r.rpm, y, fo) };
        const cell = cellAt(spec, r.rpm, y);
        const sentBefore = this.s.sent[cam];
        const istNow = cam === 'intake' ? r.evan1Ist : r.avan1Ist;
        /** The change the car measured: its cam minus what its own map asks for, same sample. */
        const delta = has(istNow) ? istNow - map : null;
        let following = false, tracking = false, counted = false;

        if (this.s.phase === 'following') {
            // The stop conditions, while something is commanded (as for any plan).
            const ref = this.d.ignitionRef?.(r) ?? null;
            let why = this.mapGapStands(stopCondition(r, this.s.sent, ref, this.o.limits), r);
            if ((!why || why === 'camGap') && this.s.command && this.fFirstAcceptMs !== null && r.atMs > this.fFirstAcceptMs) {
                const down = overrideDown(r, this.s.command);
                if (down === false) { this.fOverrideSeen = true; this.overrideDownRun = 0; }
                else if (down === true && this.fOverrideSeen) {
                    this.overrideDownRun++;
                    if (this.overrideDownRun >= this.o.overrideLostSamples || why === 'camGap') why = 'overrideLost';
                } else if (down === true && ++this.fNoOverride >= this.o.overrideWaitSamples) {
                    void this.stop('arrivalTimeout', this.arrivalWhy({ ok: false, run: 0, problem: 'notOverridden' }));
                    return;
                }
            }
            if (why) { void this.stop(why); return; }
            // A cam that does not come to the command (stuck, a bank that cannot be read, the other
            // cam away from its map): the rule of a held step, asked sample by sample. Nothing is
            // counted meanwhile (`tracking` below); after `arrivalTimeoutMs` without one good sample
            // it is a stop, said by what the last sample was short of.
            if (this.s.command && this.fFirstAcceptMs !== null && r.atMs > this.fFirstAcceptMs) {
                const short = camProblem(r, this.s.command);
                if (short === null) this.fLastHeldMs = r.atMs;
                else if (r.atMs - (this.fLastHeldMs ?? this.fFirstAcceptMs) > this.o.arrivalTimeoutMs) {
                    void this.stop('arrivalTimeout', this.arrivalWhy({ ok: false, run: 0, problem: short }));
                    return;
                }
            }
            if (sentBefore !== null) {
                this.fTrack.samples++;
                if (Math.abs(copy - sentBefore) <= fo.countDeg) this.fTrack.caughtUp = true;
                const drop = letGoReason(this.fPrev, cur, sentBefore, this.fTrack, fo);
                if (drop) this.letGo(drop);
                else {
                    following = true;
                    this.fStats.followed++;
                    if (Math.abs(copy - sentBefore) <= fo.countDeg) this.fStats.tracked++;
                    // Counted: the car says the cam is at the command, the command has reached the
                    // copy in this stretch, and the engine is in the cell's own place (follow.ts).
                    tracking = this.fTrack.caughtUp && !!this.s.command && camStateOf(r, this.s.command) === 'held';
                    counted = tracking && !!cell && delta !== null && inCellPlace(spec, cell, r.rpm, y, fo);
                    const next = nextCommand(cam, sentBefore, this.copyAhead(r, map, stage, copy), fo);
                    if (next !== sentBefore) void this.sendFollow(cam, next);
                }
            }
        } else {
            // Waiting: start once the driving has been steady inside the range, cams read.
            this.fSteady = steadyStep(this.fPrev, cur, fo) ? this.fSteady + 1 : 0;
            const cams = has(r.evan1Ist) && has(r.avan1Ist) && has(r.evan1St) && has(r.avan1St);
            if (this.fSteady >= fo.engageSamples && cams) {
                const ist = (cam === 'intake' ? r.evan1Ist : r.avan1Ist) as number;
                this.fTrack = { caughtUp: false, samples: 0, allowed: catchUpAllowance(copy - ist, fo) };
                this.fEngagement++;
                this.fOverrideSeen = false; this.fNoOverride = 0; this.overrideDownRun = 0; this.fFirstAcceptMs = null;
                this.fLastHeldMs = null;
                this.fSteady = 0;
                const f = this.s.follow!;
                this.set({ phase: 'following', follow: { ...f, engagements: f.engagements + 1 }, message: `ステップ ${st.n}：カムを試験用マップの角度に追従させています。` });
                this.startKeepAlive();          // hold the session before anything is commanded
                void this.sendFollow(cam, nextCommand(cam, ist, copy, fo), true);
            }
        }
        this.fPrev = cur; this.fPrevAt = r.atMs;
        this.fTick = { atMs: r.atMs, step: st.n, stage, cam, following, engagement: this.fEngagement, sent: sentBefore, copy, offset, delta, tracking, cell, counted };
    }

    /**
     * The copy where the engine will be `leadMs` after this sample, by the rate of the last two
     * samples (follow.ts: the command is always late, and a steady pass moves through the map). The
     * car's own target there is the sample's target moved by what the BIN's map says the way is.
     */
    private copyAhead(r: CamReading & GateSample, map: number, stage: number, copyNow: number): number {
        const spec = this.s.plan!.follow!;
        const fo = this.o.follow;
        const p = this.fPrev, at = this.fPrevAt;
        if (!p || at === null || !has(r.rpm) || !has(r.rawLoad)) return copyNow;
        const dt = r.atMs - at;
        if (dt <= 0 || dt > fo.maxGapMs) return copyNow;
        const k = fo.leadMs / dt;
        const rpm = r.rpm + (r.rpm - p.rpm) * k, ro = Math.max(0, r.rawLoad + (r.rawLoad - p.ro) * k);
        const here = this.d.mapTarget?.({ rpm: r.rpm, rawLoad: r.rawLoad })?.[spec.cam];
        const there = this.d.mapTarget?.({ rpm, rawLoad: ro })?.[spec.cam];
        if (!has(here) || !has(there)) return copyNow;
        return map + (there - here) + offsetAt(spec, stage, rpm, gridRo(spec, rpm, ro));
    }

    /** One command of a following stretch. One at a time: a sample that comes while the last
     *  command is still on the wire sends nothing. */
    private async sendFollow(cam: Cam, angle: number, first = false): Promise<void> {
        if (this.fSending) return;
        this.fSending = true;
        const epoch = this.epoch;
        const stretch = this.fEngagement;
        const from = this.d.now();
        try {
            const ack = await this.d.link.setVanosTarget(pinOf(cam), angle);
            if (epoch !== this.epoch) return;
            if (!ack.accepted) { await this.stop('refused', ack.message); return; }
            // Let go while it was on the wire: the hand-back was sent after it, so it does not stand.
            if (stretch !== this.fEngagement || this.s.phase !== 'following') return;
            const command: AcceptedCommand = {
                seq: ++this.seq, intake: cam === 'intake' ? angle : null, exhaust: cam === 'exhaust' ? angle : null, acceptedAtMs: this.d.now(),
            };
            if (this.fFirstAcceptMs === null) this.fFirstAcceptMs = command.acceptedAtMs;
            const patch = { sent: { ...this.s.sent, [cam]: angle }, command };
            if (first) this.set(patch); else this.quiet(patch);
        } catch (e) {
            if (epoch !== this.epoch) return;
            // No answer for as long as samples may be apart is a gap like theirs: the cam is handed back and
            // looked at, and `letGo` ends the run if nothing comes. An answer that was wrong is a stop.
            if (this.d.now() - from > this.o.follow.maxGapMs) { if (this.s.phase === 'following') this.letGo('noSamples'); }
            else await this.stop('exception', e instanceof Error ? e.message : String(e));
        } finally {
            this.fSending = false;
        }
    }

    /**
     * Stop following and hand the cam back to the DME — not a stop: the plan stays, and the next
     * steady stretch in the range is followed again. The way this car lets go quickly is the one
     * the idle test found (`quickRelease`).
     */
    private letGo(reason: LetGoReason): void {
        this.stopKeepAlive();
        const rel = { atMs: this.d.now(), reason };
        this.fRelease = rel;
        // Nothing is commanded any more, so a page that stands still again is waited for. No sample at all
        // in the time an arrival gets: nothing can be confirmed, and it is a stop.
        this.clearSilence();
        this.silenceHandle = this.d.setInterval(() => {
            if (this.fRelease !== rel) return this.clearSilence();
            if (this.latest && this.latest.atMs > rel.atMs) return;
            this.clearSilence();
            void this.stop('noSamples');
        }, this.o.arrivalTimeoutMs);
        const f = this.s.follow!;
        this.set({
            phase: 'releasing', command: null, follow: { ...f, lastLetGo: { reason, returnMs: null } },
            message: `${LET_GO_WORDS[reason]}。指令を解除して、カムを DME の制御に戻しています…`,
        });
        if (this.d.quickRelease?.() === 'diagnosticEnded' && this.d.link.endDiagnosticMode) {
            void this.d.link.endDiagnosticMode().catch(() => { /* the wait below decides */ });
        }
    }

    /**
     * `camGap` on a cam the plan leaves to the DME stands only once it has lasted `mapGapSamples`
     * samples: at a tip-in or a lift the map's target jumps and the cam chasing it is a sample
     * behind (workflow simulation, 2026-12-22: a full-load step stopped itself each time the
     * driver came back onto the pedal). On a commanded cam it stands at once.
     */
    private mapGapStands(why: StopReason | null, r: CamReading): StopReason | null {
        if (why !== 'camGap') { this.mapGapRun = 0; return why; }
        const limit = { ...STOP_LIMITS, ...this.o.limits }.camGapDeg;
        const own = (ist: number | undefined, cmd: number | null) => cmd !== null && has(ist) && Math.abs(ist - cmd) >= limit;
        if (own(r.evan1Ist, this.s.sent.intake) || own(r.avan1Ist, this.s.sent.exhaust)) return why;
        return ++this.mapGapRun >= this.o.mapGapSamples ? why : null;
    }

    /** After a let-go: the cam is back on the map (then wait for the next stretch), or it is a stop. */
    private awaitRelease(): void {
        const rel = this.fRelease;
        if (!rel) return;
        const v = judgeReturn(rel.atMs, this.readings);
        if (v.ok) {
            // How long the DME took to let go: to the first sample after the let-go in which neither
            // cam's override bit is up. Not to the first sample with the cam on the map's target: a
            // let-go comes when the foot moves, the map's target moves with it by tens of degrees,
            // and the cam chasing that target is the DME's own controller at work, not our hold
            // (workflow simulation, 2026-12-22: the two were counted as one and the first road run
            // failed or passed by which side of a sample the lift fell on).
            const after = this.readings.filter(x => x.atMs > rel.atMs);
            const free = after.find(overrideGone);
            const back = (free ?? after.slice(-2)[0])?.atMs ?? this.d.now();
            const f = this.s.follow!;
            this.fRelease = null;
            this.clearSilence();
            // Timed only when the samples were close enough together to say when it was: across a gap
            // the first sample after it says that the cam is back, not how long it took.
            const before = this.readings.filter(x => x.atMs < back).at(-1)?.atMs ?? rel.atMs;
            if (back - Math.max(before, rel.atMs) > this.o.follow.maxGapMs) {
                this.set({
                    phase: 'waiting', sent: { intake: null, exhaust: null }, follow: { ...f, lastLetGo: { reason: rel.reason, returnMs: null } },
                    message: `${LET_GO_WORDS[rel.reason]}。カムは DME のマップに戻っています。次にアクセル一定で範囲を通るのを待っています。`,
                });
                return;
            }
            const returnMs = Math.max(0, back - rel.atMs);
            const st = this.s.plan?.steps[this.s.step - 1];
            this.set({
                phase: 'waiting', sent: { intake: null, exhaust: null },
                follow: { ...f, lastLetGo: { reason: rel.reason, returnMs }, letGoes: f.letGoes + 1, worstReturnMs: Math.max(f.worstReturnMs ?? 0, returnMs) },
                message: `${LET_GO_WORDS[rel.reason]}。カムは DME のマップに戻りました（${(returnMs / 1000).toFixed(1)} 秒）。ステップ ${st?.n ?? this.s.step} のまま、次にアクセル一定で範囲を通るのを待っています。`,
            });
            return;
        }
        // The time samples were coming: a gap in them says nothing about the cam.
        const at = [rel.atMs, ...this.readings.filter(x => x.atMs > rel.atMs).map(x => x.atMs)];
        const seenMs = at.reduce((a, t, i) => (i > 0 && t - at[i - 1] <= this.o.follow.maxGapMs ? a + t - at[i - 1] : a), 0);
        if (seenMs > this.o.followReleaseWaitMs) {
            this.fRelease = null;
            this.clearSilence();
            void this.stop('notReleased');
        }
    }

    // ── The one way out ──────────────────────────────────────────────────────────────────────────

    /**
     * Stop. From anyone, at any time, as often as called. The keep-alive stops first; then the
     * ladder confirms the cams are back on the map (see the header).
     */
    async stop(reason: StopReason = 'operator', detail?: string): Promise<CamState> {
        if (this.s.phase === 'stopping') {
            // The ladder is waiting for samples. A lost link or an ended record means none will come:
            // tell the ladder, so it ends by saying it could not confirm, not by "following the map".
            if (reason === 'linkLost' || reason === 'recordEnded') this.stopInterrupt = reason;
            return this.state;
        }
        // Already stopped: keep the account of THAT stop. A second stop (the voice after a lost link,
        // the button after an automatic stop) used to find nothing commanded and replace it with
        // "nothing was commanded, the cams are on the map" — said of a stop that had not confirmed
        // anything (workflow simulation, verify:vanos-workflow 2.8).
        if (this.s.phase === 'stopped') return this.state;
        this.epoch++;
        this.stopKeepAlive();
        this.stopFollow();
        this.clearSilence();
        this.fRelease = null; this.fPrev = null; this.fSteady = 0;
        const commanded = this.s.sent.intake !== null || this.s.sent.exhaust !== null || this.s.command !== null;
        const why = `${STOP_WORDS[reason]}${detail ? `（${detail}）` : ''}`;
        if (!commanded) {
            this.set({
                phase: this.s.plan ? 'stopped' : 'idle', stopReason: reason, releasedBy: 'none', command: null,
                message: this.s.follow && this.s.follow.engagements > 0
                    ? `${why}。いまは指令を出していません。カムは DME のマップのままです。`
                    : `${why}。指令は出ていませんでした。カムは DME のマップのままです。`,
            });
            return this.state;
        }
        if (reason === 'recordEnded') {
            // The link is still up and the app's own idle keep-alive may hold the session open, so
            // the override would outlive the record. End the diagnostic mode now; with no samples
            // coming, that is all this side can do, and the words say so.
            let ended = false;
            if (this.d.link.endDiagnosticMode) {
                try { await this.d.link.endDiagnosticMode(); ended = true; } catch { /* said below */ }
            }
            this.late = { atMs: this.d.now(), why, ended: false };
            this.set({
                phase: 'stopped', stopReason: reason, command: null, releasedBy: null,
                sent: { intake: null, exhaust: null },
                message: `${why}。${ended ? '診断モードを終えて指令を解除しました' : '診断モードを終えられませんでした'}。`
                    + '記録が無いので、戻ったことは確かめていません。VANOS の記録をもう一度始めて、カムが DME のマップの角度にあることを見てください。',
            });
            return this.state;
        }
        if (reason === 'linkLost') {
            // Nothing can be sent or read. The DME drops the override itself once the session is
            // gone (b_diag falls); this side cannot confirm it, and says so instead of pretending.
            this.late = { atMs: this.d.now(), why, ended: false };
            this.set({
                phase: 'stopped', stopReason: reason, command: null, releasedBy: null,
                sent: { intake: null, exhaust: null },
                message: `${why}。通信が途絶えると DME は指令を解除しますが、ここからは戻ったことを確かめられません。`
                    + 'つなぎ直して、カムが DME のマップの角度にあることを見てください。',
            });
            return this.state;
        }
        this.stopInterrupt = null;
        this.set({ phase: 'stopping', stopReason: reason, command: null, message: `${why}。指令をやめ、マップに戻るのを確かめています…` });

        const stoppedAt = this.d.now();
        // A car whose idle test found that it lets go only when the diagnostic mode ends (the rung a
        // let-go of the follow form uses) is not made to wait three seconds on the first rung: a
        // stop for a lean mixture or a hot exhaust takes the quickest way this car is known to have.
        const quick = (this.d.releaseWith?.() ?? this.d.quickRelease?.()) === 'diagnosticEnded' && !!this.d.link.endDiagnosticMode;
        let v: CamVerdict = { ok: false, run: 0, problem: null };
        if (!quick) {
            // The parked test times the slowest case of this way. The DME counts from the last
            // telegram it got, and on the road a stop can come right after one (a command goes out
            // every sample while following), so one keep-alive is sent at the moment of stopping.
            // Without it the time measured depended on where in the keep-alive's two seconds the
            // stop happened to fall (found 2026-12-23).
            if (reason === 'testEnd') { try { await this.d.link.keepAlive(); } catch { /* the wait below still runs */ } }
            v = await this.waitReturn(stoppedAt);
            if (v.ok) return this.released('keepAliveStopped', why, stoppedAt, stoppedAt);
            if (this.stopInterrupt) return this.unconfirmed(why);
        }

        if (this.d.link.endDiagnosticMode) {
            // The parked test times this way: from a moment when samples are coming.
            if (reason === 'testEnd') await this.waitFlow();
            try { await this.d.link.endDiagnosticMode(); } catch { /* the next rung still runs */ }
            const endedAt = this.d.now();
            v = await this.waitReturn(endedAt);
            if (v.ok) return this.released('diagnosticEnded', why, stoppedAt, endedAt);
            if (this.stopInterrupt) return this.unconfirmed(why);
        }

        if (!this.readings.some(r => r.atMs > stoppedAt)) {
            // Not one sample since the stop: there is nothing to follow the map with (the map's
            // angle is read from the samples), and an angle from an old sample would be a new hold
            // at the wrong place. Both rungs were done; say what is not known.
            this.late = { atMs: this.d.now(), why, ended: false };
            this.set({
                phase: 'stopped', command: null, releasedBy: null, sent: { intake: null, exhaust: null },
                message: `${why}。キープアライブを止め、診断モードを終えました。サンプルが届かないので、カムがマップに戻ったことは確かめていません。`
                    + '記録が続いているかを見て、カムが DME のマップの角度にあることを確かめてください。',
            });
            return this.state;
        }
        this.startFollow();
        // What the samples after the stop showed: still held, let go but not back yet, or nothing.
        const seen = v.problem === 'stillOverridden' ? '指令が解除されませんでした'
            : v.problem === 'notAtMap' ? '指令は解除されましたが、実際のカム角がマップの角度に戻りきっていません'
                : '指令が解除されたかどうかを確かめられませんでした（カムの値が読めていません）';
        this.set({
            phase: 'mapFollow', releasedBy: null,
            message: `${why}。${seen}。カムが DME のマップと同じ角度になるよう、マップの角度を送り続けています。`
                + '完全に止めるには、停車してキーを OFF にしてください。',
        });
        return this.state;
    }

    /** The stop ladder was cut short by a lost link or an ended record: nothing was confirmed. */
    private unconfirmed(why: string): CamState {
        const cut = this.stopInterrupt === 'linkLost' ? STOP_WORDS.linkLost : STOP_WORDS.recordEnded;
        this.stopInterrupt = null;
        this.late = { atMs: this.d.now(), why, ended: false };
        this.set({
            phase: 'stopped', command: null, releasedBy: null, sent: { intake: null, exhaust: null },
            message: `${why}。戻るのを確かめている途中で、${cut}。通信が途絶えると DME は指令を解除しますが、戻ったことは確かめられていません。`
                + 'つなぎ直して記録を始め、カムが DME のマップの角度にあることを見てください。',
        });
        return this.state;
    }

    /**
     * Samples have come again after a stop nothing could confirm (the link is back, a new record
     * runs): they say what the car did, and the screen and the assistant can then say "back on the
     * map" of a stop that had only been "stopped" (asked by the screens, 2026-12-23). Judged like
     * every return, on two samples in a row. A car that still shows the override then is not left
     * so: the diagnostic mode is ended once, and the account says it.
     */
    private lookLater() {
        const u = this.late;
        if (!u) return;
        const late = this.readings.filter(r => r.atMs > u.atMs);
        if (judgeReturn(u.atMs, this.readings).ok) {
            this.late = null;
            this.set({
                seenLater: u.ended ? 'heldThenBack' : 'back',
                message: u.ended
                    ? `${u.why}。そのあとも DME がカム角の指令を続けていたので、診断モードを終えました。カムは DME のマップの角度に戻りました。`
                    : `${u.why}。そのあと届いたサンプルで、指令が解除され、カムが DME のマップの角度に戻っていることを確かめました。`,
            });
            return;
        }
        const held = late.slice(-2);
        if (u.ended || held.length < 2 || !held.every(r => has(r.evan1St) && has(r.avan1St) && !overrideGone(r))) return;
        u.ended = true;
        const epoch = this.epoch;
        void this.endSession().then(done => {
            if (epoch !== this.epoch || this.late !== u) return;
            this.set({
                seenLater: 'held',
                message: `${u.why}。そのあと届いたサンプルでは、DME がまだカム角の指令を続けていました。`
                    + (done ? '診断モードを終えて、指令を解除しています。' : '診断モードを終えられませんでした。停車して、キーを OFF にしてください。'),
            });
        });
    }

    /**
     * Ends the diagnostic mode while this side commands nothing: for a car that still shows an
     * override it was not given by a running plan (the pulled-cable check found the DME had not let
     * go by itself). False when the link cannot, or a plan is running — that goes through `stop`.
     */
    async endSession(): Promise<boolean> {
        if (this.s.command || this.s.keepAliveOn || !this.d.link.endDiagnosticMode) return false;
        try { await this.d.link.endDiagnosticMode(); return true; } catch { return false; }
    }

    /** Drop everything, e.g. on unmount. Stops timers without waiting. */
    dispose(): void {
        this.epoch++;
        this.stopKeepAlive();
        this.stopFollow();
        this.clearSilence();
    }

    // ── Internals ────────────────────────────────────────────────────────────────────────────────

    private released(rung: ReleaseRung, why: string, stoppedAt: number, rungAt: number): CamState {
        // The return is judged on two samples in a row; the first of them is when it happened.
        const back = this.readings.filter(r => r.atMs > rungAt).slice(-2)[0]?.atMs ?? this.d.now();
        const after = Math.max(0, back - stoppedAt);
        // When the DME dropped the command: the first sample after the rung with no override bit.
        const gone = this.readings.find(r => r.atMs > rungAt && overrideGone(r))?.atMs ?? back;
        const around = [...this.readings.filter(r => r.atMs <= rungAt).slice(-2), ...this.readings.filter(r => r.atMs > rungAt && r.atMs <= back)];
        const gap = around.some((r, i) => i > 0 && r.atMs - around[i - 1].atMs > this.o.follow.maxGapMs);
        this.set({
            phase: 'stopped', releasedBy: rung, releasedAcrossGap: gap, releasedAfterMs: after, releasedRungMs: Math.max(0, back - rungAt),
            releasedOverrideMs: Math.max(0, Math.min(gone, back) - rungAt), sent: { intake: null, exhaust: null },
            message: `${why}。カムは DME のマップに戻りました（${rung === 'keepAliveStopped' ? 'キープアライブを止めて' : '診断モードを終えて'}、`
                + `${(after / 1000).toFixed(1)} 秒で確かめました）。`,
        });
        return this.state;
    }

    private async waitReturn(since: number): Promise<CamVerdict> {
        const deadline = since + this.o.releaseWaitMs;
        let v = judgeReturn(since, this.readings);
        while (!v.ok && !this.stopInterrupt && this.d.now() < deadline) {
            await this.d.sleep(100);
            v = judgeReturn(since, this.readings);
        }
        return v;
    }

    private startKeepAlive() {
        if (this.keepAliveHandle !== null) return;
        // Best effort by contract: never awaited, nothing branches on it — a heartbeat.
        this.keepAliveHandle = this.d.setInterval(() => {
            void this.d.link.keepAlive().catch(() => false);
            // Nobody is watching the stop conditions when the samples stop: do not go on holding blind.
            const blind = (this.s.phase === 'holding' || this.s.phase === 'following') && this.latest !== null && this.d.now() - this.latest.atMs > this.o.blindMs;
            // A follow plan lets go and waits, as at a lift: a page that stood still for two seconds (the
            // owner's head unit, 2026-12-31) is not the end of the run. `letGo` ends it if none come.
            if (blind && this.s.phase === 'following') this.letGo('noSamples');
            else if (blind) void this.stop('noSamples');
        }, this.o.keepAliveMs);
        this.set({ keepAliveOn: true });
    }

    private stopKeepAlive() {
        if (this.keepAliveHandle !== null) this.d.clearInterval(this.keepAliveHandle);
        this.keepAliveHandle = null;
        if (this.s.keepAliveOn) this.set({ keepAliveOn: false });
    }

    private clearSilence() {
        if (this.silenceHandle !== null) this.d.clearInterval(this.silenceHandle);
        this.silenceHandle = null;
    }

    private startFollow() {
        if (this.followHandle !== null) return;
        const send = async () => {
            const s = this.latest;
            // The map's angle where the engine is NOW: an old sample says where it was.
            const t = s && this.d.now() - s.atMs <= this.o.blindMs ? this.d.mapTarget?.(s) : null;
            if (!t) return;
            for (const cam of CAMS) {
                const want = Math.round(t[cam]);
                if (!isStorable(cam, want)) continue;
                const from = this.s.sent[cam] ?? this.actual(cam) ?? want;
                const step = planRamp(from, want, this.o.rampStepDeg)[0];
                if (step === undefined) continue;
                try {
                    const ack = await this.d.link.setVanosTarget(pinOf(cam), step);
                    if (ack.accepted) this.set({ sent: { ...this.s.sent, [cam]: step } });
                } catch { /* keep trying; the key is the stop */ }
            }
        };
        this.followHandle = this.d.setInterval(() => { void send(); }, this.o.mapFollowMs);
        // The session has to stay open for the followed angle to be held at all.
        this.startKeepAlive();
    }

    private stopFollow() {
        if (this.followHandle !== null) this.d.clearInterval(this.followHandle);
        this.followHandle = null;
    }

    private actual(cam: Cam): number | null {
        const r = [...this.readings].reverse().find(x => has(cam === 'intake' ? x.evan1Ist : x.avan1Ist));
        if (!r) return null;
        return Math.round((cam === 'intake' ? r.evan1Ist : r.avan1Ist) as number);
    }

    private arrivedWords(st: CamStep): string {
        const part = (cam: Cam) => (st[cam] === null ? `${cam === 'intake' ? '吸気' : '排気'}はマップのまま` : `${cam === 'intake' ? '吸気' : '排気'} ${st[cam]}°`);
        return `ステップ ${st.n} に届きました（${part('intake')}、${part('exhaust')}）。${st.label ?? ''}`.trim();
    }

    private arrivalWhy(v: CamVerdict): string {
        switch (v.problem) {
            case 'missing': return '片方のカムが読めていませんでした';
            case 'notLatched': return 'VANOS の準備（EVAN1_ST bit 3）が立っていませんでした';
            case 'notOverridden': return 'DME が指令の角度に切り替えていませんでした（状態の bit 2 が立たない）';
            case 'notTracking': return '実際のカム角が指令の角度に届きませんでした';
            case 'otherMoving': return 'マップのままのカムが目標から離れていました';
            default: return '指令のあとのサンプルが来ませんでした';
        }
    }

    private refuse(refusal: Refusal, message: string, show = true): Outcome {
        if (show) this.set({ message });
        return { ok: false, refusal, message };
    }
}
