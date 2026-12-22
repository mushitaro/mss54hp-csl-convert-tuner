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
 *   next       step n of the plan a PERSON armed on the screen, when the driver says "next" — no
 *              read-back (no extra talk while driving); the controller refuses a wrong number, a
 *              moving cam, a stopped plan and a gate that does not hold (camController.ts). In a
 *              part-load plan a step is a stage of the copy: nothing is aimed at or held, the app
 *              follows while the pedal is steady inside the range and lets go when it is not
 *   stop       the cams back to the map, at once, from anyone, at any time
 *
 * NOT arming a plan, choosing an angle, writing a table or resetting adaptations: those stay a
 * person's on the screen (design D1). There is no method here that could reach them.
 */
import { APP_CONFIG } from '@/config/constants';
import type { MapAxes } from '@/lib/vanos/drivenRegion';
import { buildBaseline, tierRun, MODEL_GATE_UNCHECKED, type BaselineRun, type VanosRunInput } from '@/lib/vanos/baseline';
import { todaysChecks } from '@/lib/vanos/checks';
import type { VanosEstimate } from '@/lib/vanos/estimate';
import { markExcluded, readExcluded } from '@/lib/vanos/excluded';
import { BETWEEN_WORDS, scoreSteps, summaryLine, VERDICT_WORDS } from '@/lib/vanos/score';
import { PULL_WORDS, type StepRatio } from '@/lib/vanos/stepResult';
import type { CheckPoint } from '@/lib/vanos/change';
import { checkLine, readCheckPoints } from '@/lib/vanos/checkAt';
import type { CamState, Outcome } from '@/lib/vanos/camController';
import type { VanosMap } from '@/lib/vanos/vanosMaps';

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
    checkCells(): Pick<VanosEstimate, 'fill'> | null;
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
const backOnTheMap = (st: CamState) => (st.phase === 'stopped' && st.releasedBy !== null)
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
        } : null,
        result: cam ? summaryLine(scoreSteps(v.gradeCells(), cam.stepResults())) : null,
        ...afterWriteOf(v),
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

const CHECK_WHY = 'Points half-way from each VANOS cell the last write changed to its neighbouring breakpoints: the cam moves part of the way there and the fuel is a straight line between breakpoints, which the air need not follow. The cell was measured; these were not. They are read from ordinary driving that passes through them (nobody can hold an opening on the road, and nobody is asked to); tuner_vanos_coverage then gives the lambda integrator there, against its value before the write when that session drove it. Say what it read and by how much it moved; do not say it is fixed.';

export async function vanosCoverage(v: VanosBridge, opts: { maxRows?: number } = {}): Promise<Record<string, unknown>> {
    const { runs, baseline } = await baselineOf(v);
    const est = v.checkCells();
    const max = Math.max(1, Math.min(60, opts.maxRows ?? 12));
    const today = est ? todaysChecks(est, baseline, AXES, { maps: v.maps?.() ?? null }) : null;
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
        } : { checks: 'No simulation file is loaded on the VANOS tab, so there is nothing to check against yet.' }),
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
