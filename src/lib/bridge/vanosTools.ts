/**
 * The VANOS work, as the owner's assistant hears it — the tab's half of `mapping_vanos_…`
 * (Motion design §6, M3).
 *
 * Read off what the VANOS tab already computes, through the same functions the tab uses, so the
 * assistant and the screen say the same numbers:
 *
 *   coverage   step 0: the runs counted in three tiers, why samples are not model-usable, the checks
 *              this driving can give, the ones it cannot, and the proposals (baseline.ts, checks.ts)
 *   summary    step 3: the one line and the grade per cell (score.ts), from step 1's held steps
 *   runs       the runs, and leaving one out / putting it back by the driver's words — a mark, never
 *              a deletion, and only with `confirmed: true` after it was read back (excluded.ts)
 *   next       step n of the plan a PERSON armed on the screen, when the driver says "next" — no
 *              read-back (no extra talk while driving); the controller refuses a wrong number, a
 *              moving cam, a stopped plan and a gate that does not hold (camController.ts)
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
import { scoreSteps, summaryLine, VERDICT_WORDS } from '@/lib/vanos/score';
import type { StepRatio } from '@/lib/vanos/stepResult';
import type { CamState, Outcome } from '@/lib/vanos/camController';

const AXES: MapAxes = { rpm: APP_CONFIG.MSS54HP.AXIS_RPM, ro: APP_CONFIG.MSS54HP.AXIS_LOAD };

/** What the page hands the bridge while the open session is in the VANOS mode. */
export interface VanosBridge {
    estimate(): VanosEstimate | null;
    sessionId(): string | null;
    /** The session's stored runs; null when no session is open. */
    loadRuns: (() => Promise<VanosRunInput[]>) | null;
    /** Step 1's controller as the page holds it; null when the build has no cam command. */
    cam(): {
        state(): CamState;
        stepResults(): StepRatio[];
        next(n: number): Promise<Outcome>;
        stop(): Promise<CamState>;
    } | null;
}

const r1 = (v: number) => Math.round(v * 10) / 10;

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
    const est = v.estimate();
    return {
        estimate: est ? { version: est.identity.version, made: est.identity.made } : null,
        camTest: st ? {
            phase: st.phase,
            plan: st.plan ? { kind: st.plan.kind, steps: st.plan.steps.length } : null,
            step: st.step,
            sentDegKw: st.sent,
            message: st.message,
            ...(st.stopReason ? { stoppedBecause: st.stopReason } : {}),
            ...(st.releasedBy ? { releasedBy: st.releasedBy, releasedAfterS: st.releasedAfterMs === null ? null : r1(st.releasedAfterMs / 1000) } : {}),
        } : null,
        result: cam ? summaryLine(scoreSteps(est, cam.stepResults())) : null,
    };
}

export async function vanosCoverage(v: VanosBridge, opts: { maxRows?: number } = {}): Promise<Record<string, unknown>> {
    const { baseline } = await baselineOf(v);
    const est = v.estimate();
    const max = Math.max(1, Math.min(60, opts.maxRows ?? 12));
    const today = est ? todaysChecks(est, baseline, AXES) : null;
    const cell = (c: { rpm: number; ro: number; c2: number | null; d2: number | null; measureOnly: boolean }) =>
        ({ rpm: c.rpm, ro: c.ro, estimatePct: { C2: c.c2, D2: c.d2 }, ...(c.measureOnly ? { measureOnly: true } : {}) });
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
            })),
            possibleCount: today.possible.length,
            notPossible: today.notPossible.slice(0, max).map(n => ({ ...cell(n.cell), reason: n.reason, ...(n.gear !== undefined ? { gear: n.gear, rpmPerS: n.rpmPerS } : {}) })),
            notPossibleCount: today.notPossible.length,
            proposals: today.proposals.slice(0, max).map(p => ({ ...cell(p.cell), gear: p.gear, expectedRpmPerS: p.expectedRpmPerS })),
            wanted: today.wanted,
        } : { checks: 'No simulation file is loaded on the VANOS tab, so there is nothing to check against yet.' }),
    };
}

export function vanosSummary(v: VanosBridge): Record<string, unknown> {
    const cam = v.cam();
    if (!cam) throw new Error('This build has no cam test.');
    const rows = scoreSteps(v.estimate(), cam.stepResults());
    const unmeasured = cam.stepResults().filter(s => s.ratio === null);
    return {
        line: summaryLine(rows),
        rule: 'e = car − simulation (points); T = 2 × the spread of the car\'s runs. First that holds: too few runs, cannot tell (T > half the simulation), reversed, size differs (|e| > T), matched.',
        banks: 'not compared: a step\'s ratio is the mean of both lambda integrators',
        cells: rows.map(r => ({
            rpm: r.rpm, ro: r.ro, intakeDegKw: r.intake, exhaustDegKw: r.exhaust,
            carPct: r.runs.length ? r1(r.runs.reduce((a, b) => a + b, 0) / r.runs.length) : null,
            runs: r.runs.length,
            ...(r.split ? { split: 'C2 and D2 disagree on the direction: measure, do not write' } : {}),
            ...(r.missing ? { noEstimate: r.missing } : {}),
            grades: r.models.map(m => ({
                model: m.name, estimatePct: m.estimatePct,
                verdict: m.grade.verdict, words: VERDICT_WORDS[m.grade.verdict],
                e: m.grade.e === null ? null : r1(m.grade.e), t: m.grade.t === null ? null : r1(m.grade.t),
            })),
        })),
        ...(unmeasured.length ? { stepsWithoutRatio: unmeasured.map(s => ({ step: s.n, why: s.missing })) } : {}),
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
    if (out === null) return { sent: true, step, said: `段 ${step} へ動かしています。届いたら画面とステータスに出ます。` };
    return { sent: out.ok, step, said: out.message, ...(out.refusal ? { refused: out.refusal } : {}) };
}

export async function vanosStop(v: VanosBridge): Promise<Record<string, unknown>> {
    const cam = v.cam();
    if (!cam) throw new Error('This build has no cam test.');
    const st = await cam.stop();
    return {
        phase: st.phase,
        // "Stopped" and "back on the map" are two things: only `stopped` means the DME's target
        // matched the map twice in a row (design §11.1).
        backOnTheMap: st.phase === 'stopped',
        said: st.message,
        ...(st.releasedBy ? { releasedBy: st.releasedBy } : {}),
    };
}
