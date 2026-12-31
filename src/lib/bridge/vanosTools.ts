/**
 * The VANOS work, as the owner's assistant hears it — the tab's half of `mapping_vanos_…`
 * (Motion design §6, M3).
 *
 * Read off what the VANOS tab already computes, through the same functions the tab uses, so the
 * assistant and the screen say the same numbers:
 *
 *   coverage   step 0: the runs counted in three tiers, why samples are not model-usable, the checks
 *              this driving can give, the ones it cannot, and the proposals (baseline.ts, checks.ts)
 *   summary    step 3: the one line and the grade per cell (score.ts), from what the cam test
 *              measured — part load by the separate visits to each cell while the app followed the
 *              copy (passResult.ts), full load by accelerations — with the rule for what may be
 *              written (writeGate.ts)
 *   runs       the runs, and leaving one out / putting it back by the driver's words — a mark, never
 *              a deletion, and only with `confirmed: true` after it was read back (excluded.ts)
 *   prepare    the next test made ready and its confirmation put on the screen, with the words to
 *              read out; the app makes the plan and its angles (useVanosFlow). Not a start
 *   start      the test on the confirmation is started, only with `confirmed: true` after the
 *              driver's yes, and only while parked (owner, 2026-12-23: 「音声で確認できるようにして。
 *              運転中にボタン押す回数増えるのは危ない。」). The screen's START does the same thing
 *   undo       the last acceleration of a measurement taken back, or put back — a mark, not a
 *              deletion ("いまのは前が詰まった。なしにして")
 *   next       step n of the plan that was started, when the driver says "next" — no
 *              read-back (no extra talk while driving); the controller refuses a wrong number, a
 *              moving cam, a stopped plan and a gate that does not hold (camController.ts). In a
 *              part-load plan a step is a stage of the copy: nothing is aimed at or held, the app
 *              follows while the pedal is steady inside the range and lets go when it is not
 *   stop       the cams back to the map, at once, from anyone, at any time
 *
 * NOT choosing an angle (the plan's angles are the simulation file's, the car's own map, or the
 * parked test's 5°), and NOT writing a table: a write is a person's press on the screen. There is
 * no method here that could reach either.
 */
import { APP_CONFIG } from '@/config/constants';
import type { MapAxes } from '@/lib/vanos/drivenRegion';
import { buildBaseline, tierRun, MODEL_GATE_UNCHECKED, type BaselineRun, type VanosRunInput } from '@/lib/vanos/baseline';
import { NO_FILL, todaysChecks, type ChecksSource } from '@/lib/vanos/checks';
import type { VanosEstimate } from '@/lib/vanos/estimate';
import { markExcluded, readExcluded } from '@/lib/vanos/excluded';
import { BETWEEN_WORDS, scoreSteps, summaryLine, VERDICT_WORDS } from '@/lib/vanos/score';
import { PULL_WORDS, type StepRatio } from '@/lib/vanos/stepResult';
import type { CheckPoint } from '@/lib/vanos/change';
import { checkLine, readCheckPoints } from '@/lib/vanos/checkAt';
import type { CamState, Outcome } from '@/lib/vanos/camController';
import type { VanosMap } from '@/lib/vanos/vanosMaps';
import { egtNotice } from '@/lib/vanos/baseline';
import { STOP_LIMITS } from '@/lib/vanos/camCommand';
import type { TodaysChecks } from '@/lib/vanos/checks';
import type { AfterWrite } from '@/lib/vanos/afterWrite';
import type { FlowStep } from '@/lib/vanos/flowStep';
import { mismatchWords } from '@/lib/vanos/match';
import type { IdleRecord, UndoneStretch } from '@/hooks/useCamTest';
import type { CamChoice, FlowKind, FlowLive, Prepared } from '@/hooks/useVanosFlow';
import type { VanosChangeBridge } from './writePrep';

/** The page's useVanosFlow, as the bridge reaches it: what is next, and the two moves that start it. */
export type VanosFlowBridge = FlowLive;

const AXES: MapAxes = { rpm: APP_CONFIG.MSS54HP.AXIS_RPM, ro: APP_CONFIG.MSS54HP.AXIS_LOAD };

/**
 * What the page hands the bridge while the open session is in the VANOS mode.
 *
 * The simulation is handed over as the VANOS tabs read it (useVanosTabs `fill` and `testFill`), not
 * as a file: version 1's cells when one is loaded, else version 2's read as them. Until 2026-12-21
 * this was `loadedV1(...)` alone, so with the version 2 file every simulation now is, the assistant
 * said "no simulation file is loaded" while the screen listed today's checks and graded the steps
 * (workflow simulation, verify:vanos-workflow 1.6 and 5.6).
 */
export interface VanosBridge {
    /** Which simulation the tabs read; null when none is loaded on this car image. */
    simulation(): { version: number; made: string } | null;
    /** The cells BASELINE's check list reads (useVanosTabs `fill`). */
    checkCells(): ChecksSource | null;
    /** The cells RESULT grades the held steps against (useVanosTabs `testFill`). */
    gradeCells(): Pick<VanosEstimate, 'fill'> | null;
    sessionId(): string | null;
    /** The session's stored runs; null when no session is open. */
    loadRuns: (() => Promise<VanosRunInput[]>) | null;
    /** The car's two VANOS maps (useCamTest `maps`), which today's part-load checks replay the
     *  recorded drive against; absent, only the opening's steadiness is asked (checks.ts). */
    maps?(): { intake: VanosMap; exhaust: VanosMap } | null;
    /** The points the last VANOS write asked to drive to (useVanosChange `checkAfterWrite`, D12). */
    checkAfterWrite?(): { at: string; points: CheckPoint[] } | null;
    /** What that write did to the air, as DIFFERENCE shows it (useVanosDifference `written`). */
    afterWrite?(): AfterWrite | null;
    /** Hands step 0's list of today's checks to the tabs, as the FIELD TEST screen does when it is
     *  open (useVanosTabs `setToday`): the voice can then go on without that screen being shown. */
    setToday?(today: TodaysChecks | null): void;
    /** What is next and the two moves that start it (useVanosFlow); absent in a build without it. */
    flow?(): VanosFlowBridge | null;
    /** CHANGE (useVanosChange), for making the write data ready by voice (bridge/writePrep.ts). */
    change?(): VanosChangeBridge | null;
    /** Step 1's controller as the page holds it; null when the build has no cam command. */
    cam(): {
        state(): CamState;
        stepResults(): StepRatio[];
        /** A running part-load plan: passes counted at its current stage (useCamTest `followProgress`). */
        followProgress?(): { step: number; need: number; places: { rpm: number; ro: number; visits: number }[]; enough: number } | null;
        next(n: number): Promise<Outcome>;
        stop(): Promise<CamState>;
    } | null;
}

const r1 = (v: number) => Math.round(v * 10) / 10;

/** Confirmed back on the map: stopped by a rung that was seen to work, or with nothing commanded
 *  (a plan not started, or no plan at all: the cams were never taken off the map). */
const backOnTheMap = (st: CamState) => (st.phase === 'stopped' && (st.releasedBy !== null || st.seenLater === 'back' || st.seenLater === 'heldThenBack'))
    || ((st.phase === 'idle' || st.phase === 'armed') && st.command === null && st.sent.intake === null && st.sent.exhaust === null);

async function baselineOf(v: VanosBridge) {
    if (!v.loadRuns) throw new Error('No session is open. Its runs are what step 0 counts.');
    const marks = readExcluded(v.sessionId());
    const inputs = await v.loadRuns();
    const runs: BaselineRun[] = inputs.map(r => ({
        run: r.run,
        samples: tierRun(r.raw, r.usable, r.loadOf),
        ...(marks[r.run] !== undefined ? { excluded: marks[r.run] } : {}),
    }));
    return { runs, baseline: buildBaseline(runs, AXES) };
}

/** The status line the tab adds to tuner_status while the VANOS mode is open. */
export function vanosStatus(v: VanosBridge): Record<string, unknown> {
    const cam = v.cam();
    const st = cam?.state();
    const prog = cam?.followProgress?.() ?? null;
    return {
        simulation: v.simulation(),
        camTest: st ? {
            phase: st.phase,
            plan: st.plan ? {
                kind: st.plan.kind, steps: st.plan.steps.length,
                ...(st.plan.follow ? { range: st.plan.follow.box, cells: st.plan.follow.cells.length, cam: st.plan.follow.cam } : {}),
            } : null,
            step: st.step,
            ...(st.follow ? {
                // Part load: 'waiting' = armed and nothing commanded, 'following' = the app is sending
                // the test map's angle, 'releasing' = it ended the command and is watching the cam go back to the map.
                follow: {
                    timesFollowed: st.follow.engagements,
                    ...(st.follow.lastLetGo ? { lastLetGo: st.follow.lastLetGo.reason, backOnTheMapAfterS: st.follow.lastLetGo.returnMs === null ? null : r1(st.follow.lastLetGo.returnMs / 1000) } : {}),
                    // Passes counted at the stage the plan is on: a place needs `passesNeeded` separate
                    // passes before the stage is done. Say how many places have them and which are
                    // short; never an opening or an engine speed to hold.
                    ...(prog ? {
                        passesNeeded: prog.need, placesDone: prog.enough, places: prog.places.length,
                        stillShort: prog.places.filter(x => x.visits < prog.need).slice(0, 8).map(x => ({ rpm: x.rpm, ro: x.ro, passes: x.visits })),
                    } : {}),
                },
            } : {}),
            sentDegKw: st.sent,
            message: st.message,
            ...(st.stopReason ? { stoppedBecause: st.stopReason } : {}),
            ...(st.phase === 'stopped' ? { backOnTheMap: backOnTheMap(st) } : {}),
            ...(st.releasedBy ? { releasedBy: st.releasedBy, releasedAfterS: st.releasedAfterMs === null ? null : r1(st.releasedAfterMs / 1000) } : {}),
            // A stop nothing confirmed at the time, and what the samples that came later showed.
            ...(st.seenLater ? { seenAfterReconnect: st.seenLater } : {}),
        } : null,
        result: cam ? summaryLine(scoreSteps(v.gradeCells(), cam.stepResults())) : null,
        ...flowOf(v),
        ...afterWriteOf(v),
        ...airAfterWriteOf(v),
    };
}

/** What each step asks of the assistant when the driver says "let's start tuning" (owner,
 *  2026-12-23: the assistant leads, the driver says yes). */
const STEP_DO: Record<FlowStep, string> = {
    bin: 'No BIN yet: connect (tuner_connect); reading the BIN is on the screen.',
    mismatch: 'The simulation is not this car\'s. Say what differs (flow.mismatch.words). No test can be started.',
    patch: 'A patch the next step needs is not in the car (the parked test needs only PATCH and TANK VENT). Read flow.patches.words aloud (it names what is in and what is missing) and ask once whether to turn the missing ones on and show WRITE. After a yes, call tuner_prepare_write with confirmed: true for each missing one: what "patch" for PATCH, TANK VENT or DS2 VMAX (one switch turns on what is missing of them), what "wot_th" for WOT TH. A person presses WRITE. After the write: key off, 10 s, key on, tuner_connect.',
    record: 'Say flow.patches.words once (which patches are in, and which will be written before the road test). No driving recorded yet: propose recording an ordinary drive (tuner_start_log), then tuner_vanos_coverage.',
    idleTest: 'Say flow.patches.words if you have not yet. Propose the parked test: tuner_vanos_prepare, read `readOut` and `ask` aloud, wait for a yes, then tuner_vanos_start with confirmed: true.',
    idleRetry: 'The parked test was slow once. tuner_vanos_prepare makes the second try (the other way of letting go); read it out and wait for a yes.',
    releaseSlow: 'Slow both ways: no road test on this car. Offer to save and to note what to look at at the desk.',
    unplugCheck: 'One more check while parked: tuner_vanos_prepare, read it out, wait for a yes, tuner_vanos_start. Then the driver pulls the cable, waits 5 s, puts it back and says so; call tuner_connect.',
    unplugFailed: 'The DME kept holding the cam after the cable was pulled: no road test on this car. Say so; offer to save and to note it for the desk.',
    followCheck: 'Propose the driving test (no angle is changed): tuner_vanos_prepare, read it out, wait for a yes, tuner_vanos_start with confirmed: true.',
    measure: 'Propose the measurement: tuner_vanos_prepare, read it out, wait for a yes, tuner_vanos_start with confirmed: true. While driving, "next" is tuner_vanos_next. When prepared.cellsFrom is "driving", the cells are points of the car\'s own map where it was driven and the simulation has no value: the app changes the angle 5 degrees at a time and goes one step further, in the next measurement, only where the car measured more air.',
    nothingToday: 'The recorded driving gave no cell to measure (no steady pass through any point): propose recording more of the usual road.',
};

function idleBrief(rec: IdleRecord | null) {
    if (!rec) return null;
    return {
        tries: rec.tries.map(t => ({
            way: t.way, releasedBy: t.releasedBy, backAfterS: t.rungS === null ? null : r1(t.rungS),
            dmeReleasedAfterS: t.dmeReleaseS === null ? null : r1(t.dmeReleaseS), camMovedBackInS: t.camMoveS === null ? null : r1(t.camMoveS),
        })),
        ...(rec.unplug ? { cablePulled: { dmeLetGo: rec.unplug.released } } : {}),
    };
}

const preparedBrief = (p: Prepared) => ({
    what: p.kind, cam: p.cam, ...(p.cells ? { cells: p.cells } : {}), ...(p.stages.length ? { changesDeg: p.stages } : {}), ...(p.fullLoad ? { fullLoad: true } : {}),
    ...(p.kind === 'idleTest' ? { letsGoBy: p.way } : {}), ...(p.from ? { cellsFrom: p.from } : {}),
    readOut: p.says, ask: p.ask,
});

function flowOf(v: VanosBridge): Record<string, unknown> {
    const f = v.flow?.() ?? null;
    if (!f) return {};
    const step = f.step();
    const m = f.mismatch();
    const p = f.prepared();
    const undone = f.undone();
    const last = f.last();
    const patches = f.patches();
    return {
        flow: {
            step, do: STEP_DO[step], facts: f.facts(),
            // Which patches the car carries. Say `words` once at the start of the VANOS work, also
            // when nothing is missing (owner, 2026-12-26: the patch state was never said). `beforeRoad`:
            // not needed yet, and written once before the road test.
            ...(patches ? { patches } : {}),
            ...(m ? {
                // Same / different / not known only: the VIN itself never leaves the tab.
                mismatch: { matches: m.matches, vin: m.vin === null ? 'not known' : m.vin ? 'same' : 'different', vanosCells: m.vanos.length, veCells: m.ve.length, axes: m.axes, veComparable: m.veKnown, ...(m.matches ? {} : { words: mismatchWords(m) }) },
            } : {}),
            parkedTest: idleBrief(f.idle()),
            ...(p ? { prepared: preparedBrief(p) } : {}),
            ...(f.running() ? { running: f.running(), ...(f.unplug() ? { cableCheck: f.unplug() } : {}) } : {}),
            // What the last test ended with, in the words to say (the pulled-cable check ends by
            // itself, after tuner_connect: this is where its result is read).
            ...(last ? { last: { ok: last.ok, said: last.message } } : {}),
            ...(undone ? { lastTakenBack: undone } : {}),
        },
    };
}

/** Where the drive after the last write should go (D12); what λ read there is in tuner_vanos_coverage. */
function afterWriteOf(v: VanosBridge): Record<string, unknown> {
    const w = v.checkAfterWrite?.() ?? null;
    if (!w) return {};
    return {
        checkAfterWrite: {
            writtenAt: w.at,
            why: CHECK_WHY,
            points: w.points.map(p => ({ rpm: p.rpm, ro: p.ro, share: p.share, ...(p.before !== undefined ? { lambdaBefore: p.before } : {}) })),
        },
    };
}

/** The air after the last write, the numbers DIFFERENCE shows. Absent without a write on this car. */
function airAfterWriteOf(v: VanosBridge): Record<string, unknown> {
    const w = v.afterWrite?.() ?? null;
    if (!w?.cells.length) return {};
    const read = w.cells.filter(c => c.airPct !== null);
    return {
        airAfterWrite: {
            cellsWritten: w.cells.length, cellsRead: read.length,
            ...(w.meanAirPct === null ? {} : { meanPct: r1(w.meanAirPct), simulationMeanPct: r1(w.meanSimPct!), overCells: w.compared }),
            cells: read.slice(0, 12).map(c => ({ cam: c.cam, rpm: c.rpm, ro: r1(c.ro), pct: r1(c.airPct!), ...(c.simPct === null ? {} : { simulationPct: r1(c.simPct) }) })),
        },
    };
}

const CHECK_WHY = 'Points half-way from each VANOS cell the last write changed to its neighbouring breakpoints: the cam moves part of the way there and the fuel is a straight line between breakpoints, which the air need not follow. The cell was measured; these were not. They are read from ordinary driving that passes through them (nobody can hold an opening on the road, and nobody is asked to); tuner_vanos_coverage then gives the lambda integrator there, against its value before the write when that session drove it. Say what it read and by how much it moved; do not say it is fixed.';

/** The coverage in one sentence to say: what can be measured, and where the cells come from. */
function coverageWords(hasSim: boolean, possible: number, notPossible: number, drivenIn: number, drivenEx: number, calmIn = 0, calmEx = 0): string {
    const calm = calmIn || calmEx ? `走行データのあるセルのうち、吸気 ${calmIn}・排気 ${calmEx} は、シミュレーションでカムを動かしても空気量が変わらないセルなので、測定しません。` : '';
    const driven = (drivenIn || drivenEx ? `シミュレーションの無い所で、走行データのあるセルは、吸気 ${drivenIn}・排気 ${drivenEx} です。カム角を 5° ずつ変えて測定します。` : '') + calm;
    if (!hasSim) return driven || 'この車のシミュレーションはまだありません。走行データのあるセルも、まだありません。いつもの道を走って記録します。';
    const sim = possible ? `シミュレーションのあるセルのうち、今回の走行データで測定できるのは ${possible} セルです。`
        : notPossible ? `今回の走行データは、シミュレーションを計算した範囲の外です（シミュレーションのある ${notPossible} セルは、どれも測定できません）。` : '';
    return `${sim}${driven}` || '測定できるセルは、まだありません。いつもの道を走って記録します。';
}

export async function vanosCoverage(v: VanosBridge, opts: { maxRows?: number } = {}): Promise<Record<string, unknown>> {
    const { runs, baseline } = await baselineOf(v);
    const est = v.checkCells();
    const max = Math.max(1, Math.min(60, opts.maxRows ?? 12));
    // A car with no simulation has its driving read too: its cells are the driven ones (design D8).
    const today = baseline.included.length ? todaysChecks(est ?? NO_FILL, baseline, AXES, { maps: v.maps?.() ?? null }) : null;
    // The driven cells today's driving can measure; the ones a simulation's cell beside them blocks
    // today are counted apart (they stay on the screen).
    const driven = (today?.driven ?? []).filter(d => !d.notSteady && !d.noChange);
    const blocked = (today?.driven ?? []).filter(d => d.notSteady);
    // Driven, and computed by the simulation as a place where this cam changes no air: on the
    // screen, never measured (the owner, 2026-12-26).
    const calm = (today?.driven ?? []).filter(d => d.noChange);
    // The same list the FIELD TEST screen hands up: a test can then be prepared by voice.
    v.setToday?.(today);
    const egt = egtNotice(baseline.exhaustTemp, STOP_LIMITS.egtMaxC);
    const cell = (c: { rpm: number; ro: number; c2: number | null; d2: number | null; measureOnly: boolean }) =>
        ({ rpm: c.rpm, ro: c.ro, simulationPct: { C2: c.c2, D2: c.d2 }, ...(c.measureOnly ? { measureOnly: true } : {}) });
    const w = v.checkAfterWrite?.() ?? null;
    const readings = w ? readCheckPoints(w.points, runs.filter(r => r.excluded === undefined).flatMap(r => r.samples)) : null;   // as checkSamples
    return {
        summary: `${baseline.included.length} run(s) in: ${baseline.passed} samples passed, ${baseline.veUsable} VE-usable, ${baseline.model} model-usable.`,
        runsIn: baseline.included,
        runsLeftOut: baseline.excluded,
        notModelUsableBecause: Object.fromEntries(Object.entries(baseline.reasons).filter(([, n]) => n > 0)),
        notChecked: [...MODEL_GATE_UNCHECKED],
        samplePeriodS: baseline.samplePeriodS,
        // The fixed stop limit against what this driving already reads, before any angle is changed.
        exhaustTemp: { highestC: egt.maxC === null ? null : Math.round(egt.maxC), stopsAtC: egt.limitC, near: egt.near, words: egt.words },
        ...(today ? {
            possible: today.possible.slice(0, max).map(p => ({
                ...cell(p.cell), form: p.form, perSetting: p.perSetting, total: p.total,
                ...(p.gear !== undefined ? { gear: p.gear, rpmPerS: p.rpmPerS } : {}),
                ...(p.visitsSeen !== undefined ? { visitsInThisRecord: p.visitsSeen } : {}),
            })),
            possibleCount: today.possible.length,
            notPossible: today.notPossible.slice(0, max).map(n => ({ ...cell(n.cell), reason: n.reason, ...(n.gear !== undefined ? { gear: n.gear, rpmPerS: n.rpmPerS } : {}) })),
            notPossibleCount: today.notPossible.length,
            proposals: today.proposals.slice(0, max).map(p => ({ ...cell(p.cell), gear: p.gear, expectedRpmPerS: p.expectedRpmPerS })),
            wanted: today.wanted,
            // Where the car was driven and the simulation has no cell: points of the cam's own map,
            // measured 5 degrees at a time (the simulation gives no value there).
            drivenWithoutSimulation: driven.slice(0, max).map(d => ({ cam: d.cam, rpm: d.rpm, ro: d.ro, visitsInThisRecord: d.visitsSeen })),
            drivenWithoutSimulationCount: { intake: driven.filter(d => d.cam === 'intake').length, exhaust: driven.filter(d => d.cam === 'exhaust').length },
            // Driven steadily, and not measurable today: a simulation's cell beside it stays at the
            // car's angle in the plan, and the cam cannot follow from one to the other.
            ...(blocked.length ? { drivenNotMeasurableTodayCount: { intake: blocked.filter(d => d.cam === 'intake').length, exhaust: blocked.filter(d => d.cam === 'exhaust').length } } : {}),
            ...(calm.length ? { drivenNoAirChangeCount: { intake: calm.filter(d => d.cam === 'intake').length, exhaust: calm.filter(d => d.cam === 'exhaust').length } } : {}),
            words: coverageWords(!!est, today.possible.length, today.notPossible.length, driven.filter(d => d.cam === 'intake').length, driven.filter(d => d.cam === 'exhaust').length,
                calm.filter(d => d.cam === 'intake').length, calm.filter(d => d.cam === 'exhaust').length),
        } : { checks: 'No driving is recorded in this session yet.' }),
        ...(w && readings ? {
            checkAfterWrite: {
                writtenAt: w.at,
                why: CHECK_WHY,
                points: readings.map(r => ({ rpm: r.rpm, ro: r.ro, share: r.share, samples: r.n, lambda: r.lambda, ...(r.before !== undefined ? { lambdaBefore: r.before } : {}), words: { ja: checkLine(r, true), en: checkLine(r, false) } })),
            },
        } : {}),
    };
}

export function vanosSummary(v: VanosBridge): Record<string, unknown> {
    const cam = v.cam();
    if (!cam) throw new Error('This build has no cam test.');
    const rows = scoreSteps(v.gradeCells(), cam.stepResults());
    const unmeasured = cam.stepResults().filter(s => s.ratio === null);
    const pulls = cam.stepResults().filter(s => s.pull);
    return {
        line: summaryLine(rows),
        rule: 'e = the car\'s change in air minus the simulation\'s, in points. The margin t is twice the spread of the car\'s runs at the same place, and never under 1 point. The first that holds: too few runs (fewer than 2); cannot tell (twice the spread, before the 1-point floor, is more than half the simulation\'s change); reversed; size differs (|e| > t); matched. A car between C2 and D2 is "between the two models (inside the range)", as FIELD TEST says.',
        partLoad: 'A part-load result belongs to one cell of the test and is read by visits: each separate time the car came through the cell while the app kept the cam on the test map (試験用マップ) is one run, and it needs three at the angle and three at the car\'s own map. Nobody holds a point: say how many visits a cell still needs, never "hold it there". In Japanese say カムの追従, 試験用マップ, ステップ and 通過回数; do not translate the English words one by one.',
        banks: 'A result\'s ratio is the mean of both lambda integrators, and each bank\'s own ratio is kept with it. A result may go into a write only when both banks moved the same way in every run (the CHANGE panel says which results may). A full-load acceleration is read bank by bank and keeps what holds for both.',
        write: 'A result goes into a write only on the screen, by a person, and only when: the same angles were compared at the same place in 2 runs or more and the runs agree; both banks moved the same way; and, where there is a simulation, the car matched it, was larger in the same direction, or lies between the two models. A value read from a full-load acceleration is not written.',
        cells: rows.map(r => ({
            rpm: r.rpm, ro: r.ro, intakeDegKw: r.intake, exhaustDegKw: r.exhaust,
            carPct: r.runs.length ? r1(r.runs.reduce((a, b) => a + b, 0) / r.runs.length) : null,
            runs: r.runs.length,
            ...(r.split ? { split: 'C2 and D2 disagree on the direction: measure, do not write' } : {}),
            ...(r.between ? { between: BETWEEN_WORDS } : {}),
            ...(r.missing ? { noSimulation: r.missing } : {}),
            grades: r.models.map(m => ({
                model: m.name, simulationPct: m.estimatePct,
                verdict: m.grade.verdict, words: VERDICT_WORDS[m.grade.verdict],
                e: m.grade.e === null ? null : r1(m.grade.e), t: m.grade.t === null ? null : r1(m.grade.t),
            })),
        })),
        ...(unmeasured.length ? { stepsWithoutRatio: unmeasured.map(s => ({ step: s.n, why: s.missing })) } : {}),
        ...(pulls.length ? {
            fullLoadPulls: pulls.map(s => ({
                step: s.n, rpm: s.rpm,
                valuePct: s.ratio === null ? null : r1((s.ratio - 1) * 100),
                atLeastPct: s.pull!.loPct, atMostPct: s.pull!.hiPct,
                ...(s.pull!.direction ? { words: PULL_WORDS[s.pull!.direction] } : {}),
            })),
        } : {}),
        fullLoad: 'A full-load step driven as accelerations on the road is read as a range: each pair of lambda-integrator samples says the needed correction is above the integrator, below it, or was crossed. Say the range, not only the middle: "plus 5, somewhere between 3.5 and 6.5". With one side only, say "at least" or "at most", and that a higher gear from a lower rpm (5th from about 2,200 rpm), driven twice on the map\'s angles and twice at the step, closes it. A value read this way is compared with the simulation and is not written. Measuring happens on the road only.',
    };
}

export async function vanosRuns(v: VanosBridge, args: { exclude?: number; restore?: number; reason?: string; confirmed?: boolean }): Promise<Record<string, unknown>> {
    const { runs, baseline } = await baselineOf(v);
    const list = () => runs.map(r => ({
        run: r.run,
        samples: r.samples.length,
        ...(r.excluded !== undefined ? { leftOut: r.excluded } : {}),
    }));
    const target = args.exclude ?? args.restore;
    if (target === undefined) return { runs: list(), counted: baseline.included.length };
    const run = runs.find(r => r.run === target);
    if (!run) throw new Error(`No run ${target} in this session (it holds ${runs.map(r => r.run).join(', ') || 'none'}).`);
    const leaving = args.exclude !== undefined;
    const reason = (args.reason ?? '').trim().slice(0, 200);
    if (leaving && !reason) throw new Error('Say why, in the driver\'s words: it is kept with the mark.');
    if (leaving && run.excluded !== undefined) return { changed: false, said: `Run ${target} is already left out (${run.excluded}).` };
    if (!leaving && run.excluded === undefined) return { changed: false, said: `Run ${target} is already counted.` };
    const readBack = leaving
        ? `Leave run ${target} (${run.samples.length} samples) out of the counts, because "${reason}". The run itself stays.`
        : `Put run ${target} back into the counts.`;
    if (args.confirmed !== true) return { changed: false, readBack, next: 'Read this back; on the driver\'s yes, call again with confirmed: true.' };
    if (!markExcluded(v.sessionId(), target, leaving ? reason : null)) throw new Error('This device would not keep the mark.');
    return { changed: true, said: readBack };
}

/** How long `next` waits for the controller's answer before saying the cams are on their way. */
const NEXT_ANSWER_MS = 400;

export async function vanosNext(v: VanosBridge, step: number): Promise<Record<string, unknown>> {
    const cam = v.cam();
    if (!cam) throw new Error('This build has no cam test.');
    const pending = cam.next(step);
    // A refusal comes back at once; an accepted step resolves only when the cams arrive, which is
    // the screen's to show — say it was sent and let status carry the arrival.
    const out = await Promise.race([pending, new Promise<null>(r => setTimeout(() => r(null), NEXT_ANSWER_MS))]);
    if (out === null) return { sent: true, step, said: `ステップ ${step} へ動かしています。届いたら画面とステータスに出ます。` };
    // A part-load plan answers at once: the stage is set, and the app follows by itself from there.
    return { sent: out.ok, step, said: out.message, ...(out.refusal ? { refused: out.refusal } : {}) };
}

export async function vanosStop(v: VanosBridge): Promise<Record<string, unknown>> {
    const cam = v.cam();
    if (!cam) throw new Error('This build has no cam test.');
    const st = await cam.stop();
    return {
        phase: st.phase,
        // "Stopped" and "back on the map" are two things (design §11.1): back only when a rung was
        // seen to work (the bits down and the cams at the map's target twice in a row), or when
        // nothing had been commanded. A stop after a lost link or an ended record is `stopped` with
        // no rung: not confirmed, and not said to be (verify:vanos-workflow 2.8).
        backOnTheMap: backOnTheMap(st),
        said: st.message,
        ...(st.releasedBy ? { releasedBy: st.releasedBy } : {}),
    };
}

const KINDS: Record<string, FlowKind> = { parked_test: 'idleTest', cable_check: 'unplugCheck', driving_test: 'followCheck', measure: 'measure' };

function flowBridge(v: VanosBridge): VanosFlowBridge {
    const f = v.flow?.() ?? null;
    if (!f) throw new Error('This build cannot start a VANOS test by voice.');
    return f;
}

/**
 * Makes the next test ready and puts its confirmation on the screen. Nothing is sent to the car.
 * `what` names a test; without it, the one the flow is at. The answer carries the words to read out.
 */
export async function vanosPrepare(v: VanosBridge, args: { what?: string; cam?: string }): Promise<Record<string, unknown>> {
    const f = flowBridge(v);
    const kind = args.what && args.what !== 'next' ? KINDS[args.what] : undefined;
    if (args.what && args.what !== 'next' && !kind) throw new Error(`what is one of: next, ${Object.keys(KINDS).join(', ')}.`);
    if (args.cam !== undefined && args.cam !== 'intake' && args.cam !== 'exhaust' && args.cam !== 'full') throw new Error('cam is intake, exhaust or full (the next full-load cell).');
    // The recorded driving, read the way the screen reads it, when no screen has yet.
    if (!f.facts().hasDriving && v.loadRuns) {
        const { baseline } = await baselineOf(v);
        if (baseline.included.length) v.setToday?.(todaysChecks(v.checkCells() ?? NO_FILL, baseline, AXES, { maps: v.maps?.() ?? null }));
        await new Promise(r => setTimeout(r, 0));
    }
    const out = f.prepare(kind, args.cam as CamChoice | undefined);
    const p = out.prepared ?? null;
    if (!out.ok || !p) return { prepared: false, step: f.step(), said: out.message, ...(out.detail ? { why: out.detail } : {}) };
    return {
        prepared: true, ...preparedBrief(p),
        next: 'Read `readOut` and `ask` aloud as they are. On a clear yes call tuner_vanos_start with confirmed: true; on anything else, do not.',
    };
}

/** Starts the test on the confirmation. Only after the driver's yes (`confirmed: true`). */
export async function vanosStart(v: VanosBridge, args: { confirmed?: boolean; cancel?: boolean }): Promise<Record<string, unknown>> {
    const f = flowBridge(v);
    if (args.cancel === true) return { started: false, said: f.cancel().message };
    const p = f.prepared();
    if (!p) return { started: false, said: '準備したテストがありません。', next: 'Call tuner_vanos_prepare first and read it out.' };
    if (args.confirmed !== true) return { started: false, ...preparedBrief(p), next: 'Not started. Read it out; on the driver\'s yes, call again with confirmed: true.' };
    const out = await f.start();
    // A parked test that was carried out and did not pass was still started: `passed` says which.
    const parked = p.kind === 'idleTest';
    return {
        started: parked ? out.ran === true : out.ok, ...(parked && out.ran ? { passed: out.ok } : {}),
        what: p.kind, said: out.message, ...(out.detail ? { why: out.detail } : {}), step: f.step(),
    };
}

/** Takes back the last acceleration of the measurement, or puts it back. A mark; nothing is deleted. */
export function vanosUndo(v: VanosBridge, args: { restore?: boolean }): Record<string, unknown> {
    const f = flowBridge(v);
    const where = (u: UndoneStretch) => ({ step: u.step, cam: u.cam, samples: u.samples, rpm: u.rpm.map(Math.round), ro: u.ro.map(r1), cells: u.cells });
    if (args.restore === true) {
        const back = f.restoreLast();
        return back ? { changed: true, said: '取り消した測定を、元に戻しました。', restored: where(back) } : { changed: false, said: '取り消した測定はありません。' };
    }
    const u = f.undoLast();
    return u ? { changed: true, said: '取り消しました。', takenBack: where(u), next: 'To put it back: tuner_vanos_undo with restore: true.' }
        : { changed: false, said: '取り消せる測定がありません。' };
}
