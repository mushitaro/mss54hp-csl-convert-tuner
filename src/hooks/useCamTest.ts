'use client';

/**
 * The cam test's controller, owned by the PAGE rather than the VANOS tab (Motion M5).
 *
 * The tab can be left while the cams are held; a controller that lived in the tab would be torn
 * down with it, its keep-alive with it, and with nobody left reading samples its stop could not
 * confirm anything. So the page makes one, feeds it every live sample and every lost link, and the
 * tab only shows it and asks it things.
 *
 * Also kept here, because they are facts about the car rather than the screen:
 *   - the reference ignition for a cell, learned from samples taken while the cams were on the map
 *     (the stop condition "ignition 4° or more under the reference" needs one). It belongs to the
 *     three tables it was learned on, and starts again when they change;
 *   - whether the first idle test passed, and what it found (localStorage, per browser and per car:
 *     `carKey`, the first session of the open session's chain).
 *
 * What a sample counts as — at the step, on the map, or neither — is read off the CAR in that
 * sample (`camStateOf`: the override bits and the actual angles), and each sample is tagged with
 * the three tables the car held (independent review, 2026-12-21: a DME that had let go still gave
 * "held" samples, and map-side samples from before a write were compared with steps after it).
 * The image is the car's (the car image), not the session's BASE.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { LiveMeasurement } from '@/lib/dme-link/types';
import { CamTestController, type CamLink, type CamState, type GateSample } from '@/lib/vanos/camController';
import { camStateOf, type Cam } from '@/lib/vanos/camCommand';
import { readVanosMap, vanosMapTarget, type VanosMap } from '@/lib/vanos/vanosMaps';
import { tablesFingerprint } from '@/lib/vanos/change';
import { mapRoOf, stepRatios, STEP_RESULT_DEFAULTS, type StepRatio, type StepSample, type StepWindow } from '@/lib/vanos/stepResult';
import { passResults, referenceVisits, stepVisits, PASS_RESULT_DEFAULTS, type PassSample } from '@/lib/vanos/passResult';
import { cellAngle } from '@/lib/vanos/follow';
import { onKeptArrived } from '@/lib/own-devices/kept';
import { CAM_CONTROLLER_DEFAULTS } from '@/lib/vanos/camController';

const IGNITION_KEYS = ['ignitionAngle1', 'ignitionAngle2', 'ignitionAngle3', 'ignitionAngle4', 'ignitionAngle5', 'ignitionAngle6'] as const;
/** Per car: { [carKey]: IdleRecord }. Version 2 held one hand-confirmed record (① – ④ ticked on
 *  the screen); it was never made on a car and is dropped. */
const IDLE_TEST_KEY = 'tuner.vanos.idleTest.v3';
/**
 * Per car: { [carKey]: { results, followed } } — the part-load results that have a value, and the
 * angles of each cell a test has been run at (with or without a value), kept when a plan stops and
 * when a record ends. Until 2026-12-26 both lived only as long as the page: the cells a drive gives
 * (design D8) are searched 5 degrees a measurement, one ordinary drive holds about one measurement,
 * and each new page started the search again at the first step.
 */
const PASS_RESULTS_KEY = 'tuner.vanos.passResults.v1';
const samePass = (a: StepRatio, b: StepRatio) => !!a.pass && !!b.pass && a.pass.cam === b.pass.cam && (a.table ?? null) === (b.table ?? null)
    && a.rpm === b.rpm && a.ro === b.ro && Math.abs((a[a.pass.cam] ?? NaN) - (b[b.pass.cam] ?? NaN)) < 0.06;
interface Followed { table: string | null; cam: Cam; rpm: number; ro: number; mapRo: number; angle: number; step: number }
interface KeptPasses { results: StepRatio[]; followed: Followed[] }
const followedKey = (f: Followed) => `${f.table}|${f.cam}|${f.rpm}|${f.ro}|${Math.round(f.angle * 10) / 10}`;
function readKept(carKey: string): KeptPasses {
    try {
        const all = JSON.parse(localStorage.getItem(PASS_RESULTS_KEY) ?? '{}') as Record<string, Partial<KeptPasses>>;
        const mine = all[carKey];
        return {
            results: Array.isArray(mine?.results) ? mine.results.filter(r => !!r.pass && typeof r.ratio === 'number') : [],
            followed: Array.isArray(mine?.followed) ? mine.followed.filter(f => typeof f.rpm === 'number' && typeof f.angle === 'number') : [],
        };
    } catch { return { results: [], followed: [] }; }
}
/** Per car: { [carKey]: FollowCheckRecord } — the first road run (design 0.13 §3.5). */
const FOLLOW_CHECK_KEY = 'tuner.vanos.followCheck.v1';
/** Earlier records: one for the whole browser (until 2026-12-21), then the hand-confirmed one. */
const IDLE_TEST_OLD_KEYS = ['tuner.vanos.idleTest', 'tuner.vanos.idleTest.v2'];

/**
 * One try of the parked test (design §3.5 "最初の一回"): the app moved the intake cam 5°, saw it
 * arrive, let go, and timed the return. Kept by the app when the try ends; nobody ticks anything.
 */
export interface IdleTry {
    at: string;
    /** How this try let go first: by stopping the keep-alive, or (the second try) by ending the
     *  diagnostic mode at once. */
    way: 'keepAliveStopped' | 'diagnosticEnded';
    /** What brought the cams back; null when the return was not confirmed. */
    releasedBy: CamState['releasedBy'];
    /** From the stop to the confirmed return, s. */
    totalS: number | null;
    /** From the way that worked to the confirmed return, s: what the 1.5 s is asked of. */
    rungS: number | null;
    /** Of `rungS`: until the DME dropped the command, and from there until the cam was back. */
    dmeReleaseS: number | null;
    camMoveS: number | null;
}

/** What the parked test has found about one car. */
export interface IdleRecord {
    tries: IdleTry[];
    /** The cable pulled while the cam was held: whether the DME had let go when the app looked
     *  again, and how long after the pull that was. Asked only of a car that lets go by ending the
     *  diagnostic mode (see `needsUnplugCheck`). */
    unplug: { at: string; released: boolean; seconds: number | null } | null;
}

export type IdleState = 'todo' | 'passed' | 'slowOnce' | 'slowTwice';

/** The way a try let go within the time the follow form needs (1.5 s); null when it took longer. */
function quickOfTry(t: IdleTry | undefined): 'keepAliveStopped' | 'diagnosticEnded' | null {
    if (!t || t.rungS === null || t.rungS * 1000 > CAM_CONTROLLER_DEFAULTS.followReleaseMaxMs) return null;
    return t.releasedBy === 'keepAliveStopped' || t.releasedBy === 'diagnosticEnded' ? t.releasedBy : null;
}

/** How this car lets go of a hold quickly: the last try's way, when it was within 1.5 s. */
export function quickReleaseOf(rec: IdleRecord | null): 'keepAliveStopped' | 'diagnosticEnded' | null {
    return quickOfTry(rec?.tries[rec.tries.length - 1]);
}

/**
 * Where the parked test stands (owner, 2026-12-23: 「こうなった場合次はどうするのですか？」): not done;
 * passed; slow once — the next try lets go the other way; slow twice — no road test on this car
 * until the cause is found (a new series may be started after that).
 */
export function idleStateOf(rec: IdleRecord | null): IdleState {
    const n = rec?.tries.length ?? 0;
    if (!rec || n === 0) return 'todo';
    return quickReleaseOf(rec) ? 'passed' : n === 1 ? 'slowOnce' : 'slowTwice';
}

/**
 * Whether the cable has to be pulled once on this car before a road test (design §3.5 ④).
 *
 * A car that lets go when the keep-alive stops — with the record still polling — lets go the same
 * way when the cable falls out: the DME then gets neither (an inference from the same mechanism,
 * not a separate measurement). A car that lets go only when the diagnostic mode is ended has not
 * shown what it does when nothing ends it, so there the pull is measured.
 */
export function needsUnplugCheck(rec: IdleRecord | null): boolean {
    return quickReleaseOf(rec) === 'diagnosticEnded' && !rec?.unplug;
}
/** The cable was pulled and the DME still held the cam when the app looked again: no road test. */
export function unplugFailed(rec: IdleRecord | null): boolean {
    return quickReleaseOf(rec) === 'diagnosticEnded' && rec?.unplug?.released === false;
}

/** The parked test passed and nothing else is owed before a command goes out on the road. */
export const idlePassedFor = (rec: IdleRecord | null) => idleStateOf(rec) === 'passed' && !needsUnplugCheck(rec) && !unplugFailed(rec);

/** A running part-load plan's count of passes at its current stage (`followProgress`). */
export interface FollowProgress {
    step: number;
    /** Visits a place needs at a stage. */
    need: number;
    places: { rpm: number; ro: number; visits: number }[];
    /** How many of the places have `need` visits at this stage. */
    enough: number;
}

/**
 * The first road run of the follow form ("走行中の動作テスト", design §3.5): the app follows the
 * car's own map through the range, no angle changed, and what it measured. It passes with three
 * stretches of following or more, every let-go back on the map within 1.5 s, and no stop condition
 * met. Until it has passed on this car, a plan with a changed stage cannot be armed.
 */
export interface FollowCheckRecord {
    at: string;
    engagements: number;
    letGoes: number;
    /** The slowest return after a let-go, s. */
    worstReturnSeconds: number | null;
    /** Of the samples while following: the share with the command within 2 degrees of the copy. */
    trackedShare: number | null;
    /** The record's period while a command went out with every sample, s (median). */
    periodSeconds: number | null;
    passed: boolean;
    /** Why it did not pass, in the screen's words; null when it did. */
    why: string | null;
}

function meanIgnition(s: LiveMeasurement): number | null {
    const v = IGNITION_KEYS.map(k => (s as unknown as Record<string, number | undefined>)[k]).filter((x): x is number => typeof x === 'number');
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

const cellKey = (rpm: number, ro: number) => `${Math.round(rpm / 250)}:${Math.round(ro / 5)}`;

type VanosMaps = { intake: VanosMap; exhaust: VanosMap } | null;

/**
 * Everything the controller's callbacks read, in a plain object made once per page. Not React refs:
 * the controller calls into it from timers and samples, never during a render.
 */
class CamTestHost {
    private maps: VanosMaps = null;
    private table: string | null = null;
    private mark: ((text: string) => void) | undefined;
    /** cell → [sum, n] of mean ignition while nothing was commanded. */
    readonly ignition = new Map<string, [number, number]>();
    /** The last sample. Not React state: setting page state on every sample would re-render the
     *  whole page four times a second (see useLiveRun). The tab reads it on its own timer. */
    latest: LiveMeasurement | null = null;
    /** How this car lets go of a hold quickly (the idle test), and whether its first road run passed. */
    private quick: 'keepAliveStopped' | 'diagnosticEnded' | null = null;
    private followOk = false;
    /** The parked test in hand (useVanosFlow sets it before the plan is armed): how this try lets go
     *  first, or 'unplug' — the cable is about to be pulled, and that stop is not a try. */
    private idleRun: IdleTry['way'] | 'unplug' | null = null;
    private idleArrived = false;
    /** The try that ended last on this page (the flow reads it the moment the stop returns, before
     *  the kept record has re-rendered). */
    lastTry: IdleTry | null = null;
    private idleTryListeners = new Set<(t: IdleTry) => void>();
    /** Stretches of following the driver took back ("いまのは前が詰まった。なしにして"): their samples
     *  stay, marked, and no result is read from them until they are put back. */
    private undoneStretches: string[] = [];
    private undoneListeners = new Set<() => void>();
    /** The samples taken while following a copy (passResult.ts reads the part-load results off
     *  them), the plan they belong to, and when the last one came (the record's period). */
    private followSamples: PassSample[] = [];
    /** The part-load results of earlier pages on this car (PASS_RESULTS_KEY), and of samples that
     *  have left the buffer. A result this page measures takes the place of the kept one. */
    private kept: StepRatio[] = [];
    private carKey: string | null = null;
    private planSeq = 0;
    private followPeriods: number[] = [];
    private lastFollowAt: number | null = null;
    private followCheckListeners = new Set<(r: FollowCheckRecord) => void>();
    private listeners = new Set<(s: CamState) => void>();
    readonly controller: CamTestController;
    /** What step 1 measured (lib/vanos/stepResult): the samples with their λ integrators (~25 min
     *  at four samples a second), and when each step was held. Kept across plans: RESULT grades a
     *  cell on two runs or more, and FIELD TEST compares every cell, so arming the next cell's plan
     *  must not take the last one's steps away (it did until 2026-12-21: verify:vanos-workflow 5.0).
     *  A finished step whose samples are about to leave the buffer is computed once and kept. */
    private stepSamples: StepSample[] = [];
    private stepWindows: StepWindow[] = [];
    private stepsDone: StepRatio[] = [];

    constructor(link: CamLink) {
        let prev: CamState | null = null;
        this.controller = new CamTestController({
            link,
            now: () => performance.now(),
            sleep: ms => new Promise(r => setTimeout(r, ms)),
            setInterval: (fn, ms) => setInterval(fn, ms),
            clearInterval: h => clearInterval(h as ReturnType<typeof setInterval>),
            mapTarget: (smp: GateSample) => {
                const m = this.maps;
                if (!m || typeof smp.rpm !== 'number' || typeof smp.rawLoad !== 'number') return null;
                return { intake: vanosMapTarget(m.intake, smp.rpm, smp.rawLoad), exhaust: vanosMapTarget(m.exhaust, smp.rpm, smp.rawLoad) };
            },
            ignitionRef: (smp: GateSample) => {
                if (typeof smp.rpm !== 'number' || typeof smp.rawLoad !== 'number') return null;
                const r = this.ignition.get(cellKey(smp.rpm, smp.rawLoad));
                return r && r[1] >= 3 ? r[0] / r[1] : null;
            },
            // A full-load step is armed only where the same cam has a part-load result near it on the
            // tables the car holds now (design §3.5).
            partLoadCompared: (cam: Cam, rpm: number) => this.partLoadCompared(cam, rpm),
            quickRelease: () => this.quick,
            releaseWith: () => (this.idleRun === 'unplug' ? null : this.idleRun),
            followChecked: () => this.followOk,
            onChange: next => {
                if (next.plan !== prev?.plan) { this.planSeq++; this.followPeriods = []; this.lastFollowAt = null; }
                if (prev && next.phase === 'stopped' && prev.phase !== 'stopped') this.endFollowCheck(next);
                // The record carries the transitions as marks, so a run says on its own samples which
                // step was sent, when it arrived and how it stopped.
                if (this.mark && prev) this.markTransition(prev, next, this.mark);
                if (prev) this.trackSteps(prev, next);
                if (next.plan?.kind === 'idle' && next.phase === 'holding') this.idleArrived = true;
                // A try of the parked test ended: the cam had arrived, and the stop ladder is done
                // (back on the map, or left following the map because nothing let go).
                const ended = next.phase === 'stopped' || next.phase === 'mapFollow';
                if (next.plan?.kind === 'idle' && ended && prev && prev.phase !== next.phase && this.idleArrived && this.idleRun && this.idleRun !== 'unplug') {
                    const s1 = (ms: number | null) => (ms === null ? null : ms / 1000);
                    const back = next.phase === 'stopped' && next.releasedBy !== null && next.releasedBy !== 'none';
                    const t: IdleTry = {
                        at: new Date().toISOString(), way: this.idleRun, releasedBy: back ? next.releasedBy : null,
                        totalS: back ? s1(next.releasedAfterMs) : null, rungS: back ? s1(next.releasedRungMs) : null,
                        dmeReleaseS: back ? s1(next.releasedOverrideMs) : null,
                        camMoveS: back && next.releasedRungMs !== null && next.releasedOverrideMs !== null ? (next.releasedRungMs - next.releasedOverrideMs) / 1000 : null,
                    };
                    this.idleRun = null;
                    // Timed across a gap in the samples, it is not a try of the car (useVanosFlow does it again).
                    if (back && (next.releasedAcrossGap || next.stopReason === 'noSamples' || next.stopReason === 'overrideLost')) { prev = next; this.listeners.forEach(f => f(next)); return; }
                    this.lastTry = t;
                    this.idleTryListeners.forEach(f => f(t));
                }
                prev = next;
                this.listeners.forEach(f => f(next));
            },
        });
    }

    setMaps(maps: VanosMaps) { this.maps = maps; }
    /** What the open session's car has shown: how it lets go quickly, and its first road run. */
    setCar(quick: 'keepAliveStopped' | 'diagnosticEnded' | null, followOk: boolean) { this.quick = quick; this.followOk = followOk; }
    /** The three tables of the image the maps come from: each step is tagged with them. */
    setTable(fp: string | null) {
        // The reference ignition was learned on the old map's cam angles: it is not this map's.
        if (fp !== this.table) this.ignition.clear();
        this.table = fp;
    }

    /** The mean λ integrator on the map's own angles at a point, on one table (earlier.ts MapSideAt). */
    mapSideAt(table: string, rpm: number, ro: number): number | null {
        const o = STEP_RESULT_DEFAULTS;
        const avg = (v: number[]) => (v.length >= o.minSamples ? v.reduce((a, b) => a + b, 0) / v.length : null);
        // The follow form: the place's own samples of the reference stages (the car's map, followed).
        // They are the samples a part-load result's ratio is taken against, so carried over a write
        // (earlier.ts) that side's noise drops out instead of being added a second time.
        const place = avg(this.followSamples.filter(s => s.table === table && s.stage === 0 && s.tracking && s.cell && s.cell.rpm === rpm && s.cell.ro === ro).map(s => s.stft));
        if (place !== null) return place;
        return avg(this.stepSamples.filter(s => s.free && s.table === table && Math.abs(s.rpm - rpm) <= o.rpmBand
            && (ro >= o.fullLoadRo ? s.ro >= o.fullLoadRo : Math.abs(s.ro - ro) <= o.roBand)).map(s => s.stft));
    }
    setMark(mark: ((text: string) => void) | undefined) { this.mark = mark; }

    subscribe(f: (s: CamState) => void, idleTry: (t: IdleTry) => void, followChecked: (r: FollowCheckRecord) => void, undone: () => void): () => void {
        this.listeners.add(f);
        this.idleTryListeners.add(idleTry);
        this.followCheckListeners.add(followChecked);
        this.undoneListeners.add(undone);
        return () => { this.listeners.delete(f); this.idleTryListeners.delete(idleTry); this.followCheckListeners.delete(followChecked); this.undoneListeners.delete(undone); };
    }

    /** The parked test is about to arm its plan: how this one lets go first ('unplug': the cable
     *  will be pulled). Null when the flow gives it up before a plan was armed. */
    beginIdle(run: IdleTry['way'] | 'unplug' | null) { this.idleRun = run; this.idleArrived = false; this.lastTry = null; }

    /** The car this page is on: its kept part-load results are read once. */
    setCarKey(carKey: string | null) {
        if (carKey === this.carKey) return;
        this.carKey = carKey;
        const was = carKey ? readKept(carKey) : { results: [], followed: [] };
        this.kept = was.results;
        for (const f of was.followed) if (!this.followed.has(followedKey(f))) this.followed.set(followedKey(f), f);
    }
    /** Another device's results for this car have arrived in the browser. */
    rereadKept() {
        const carKey = this.carKey;
        this.carKey = null;
        this.setCarKey(carKey);
    }
    /** This page's part-load results that have a value, over the kept ones they replace. */
    private withKept(passes: readonly StepRatio[]): StepRatio[] {
        const mine = passes.filter(p => p.ratio !== null);
        return [...this.kept.filter(k => !mine.some(p => samePass(p, k))), ...mine];
    }
    /** Writes the results that have a value to the car's record (a plan stopped, a record ended, a
     *  stretch was taken back or put back). Rebuilt from the kept ones and this page's samples each
     *  time, so taking a stretch back takes its result back too. */
    keepResults() {
        if (!this.carKey) return;
        try {
            const all = JSON.parse(localStorage.getItem(PASS_RESULTS_KEY) ?? '{}') as Record<string, KeptPasses>;
            all[this.carKey] = { results: this.withKept(this.passes()), followed: [...this.followed.values()] };
            localStorage.setItem(PASS_RESULTS_KEY, JSON.stringify(all));
        } catch { /* private mode: the results stay for this page only */ }
    }
    /** The part-load results of this page's samples. Read on a timer by three screens and by every
     *  status the assistant asks for, over up to 20,000 samples: computed once per new sample. */
    private passCache: { n: number; last: PassSample | undefined; undone: string; out: StepRatio[] } | null = null;
    private passes(): StepRatio[] {
        const n = this.followSamples.length, last = this.followSamples[n - 1], undone = this.undoneStretches.join('|');
        const c = this.passCache;
        if (c && c.n === n && c.last === last && c.undone === undone) return c.out;
        const out = passResults(this.counted());
        this.passCache = { n, last, undone, out };
        return out;
    }
    /** The samples results are read from: all but the stretches taken back. */
    private counted(): PassSample[] {
        return this.undoneStretches.length ? this.followSamples.filter(s => !this.undoneStretches.includes(s.stretch)) : this.followSamples;
    }
    /**
     * Takes back the last stretch of following that is still counted — the acceleration the driver
     * says was spoiled. A mark, not a deletion: `restoreLast` puts it back. Null when there is none.
     */
    undoLast(): UndoneStretch | null {
        const last = [...this.followSamples].reverse().find(s => !this.undoneStretches.includes(s.stretch));
        if (!last) return null;
        this.undoneStretches.push(last.stretch);
        this.undoneListeners.forEach(f => f());
        return this.undone();
    }
    /** Puts back the stretch taken back last. Null when none is taken back. */
    restoreLast(): UndoneStretch | null {
        const was = this.undone();
        if (!was) return null;
        this.undoneStretches.pop();
        this.undoneListeners.forEach(f => f());
        return was;
    }
    /** The stretch taken back last, as the screen and the assistant say it; null when none is. */
    undone(): UndoneStretch | null {
        const key = this.undoneStretches[this.undoneStretches.length - 1];
        const of = key ? this.followSamples.filter(s => s.stretch === key) : [];
        if (!of.length) return null;
        const rpm = of.map(s => s.rpm), ro = of.map(s => s.ro);
        const cells = new Map<string, { rpm: number; ro: number }>();
        for (const s of of) if (s.cell) cells.set(`${s.cell.rpm}:${s.cell.ro}`, { rpm: s.cell.rpm, ro: s.cell.ro });
        return {
            step: of[0].step, cam: of[0].cam, samples: of.length,
            rpm: [Math.min(...rpm), Math.max(...rpm)], ro: [Math.min(...ro), Math.max(...ro)], cells: [...cells.values()],
        };
    }

    /** A plan that only follows the car's own map has ended: what the first road run measured. */
    private endFollowCheck(st: CamState) {
        const plan = st.plan, f = st.follow;
        if (!plan || plan.kind !== 'follow' || !f || plan.steps.some(x => (x.stage ?? 0) > 0)) return;
        const o = CAM_CONTROLLER_DEFAULTS;
        const stats = this.controller.followStats;
        const p = [...this.followPeriods].sort((a, b) => a - b);
        const worst = f.worstReturnMs;
        const safetyStop = st.stopReason !== 'operator' && st.stopReason !== 'recordEnded';
        const why = safetyStop ? `止める条件に当たりました（${st.message}）`
            : f.engagements < 3 ? `追従を始めたのが ${f.engagements} 回です。3 回以上で確かめます`
                : f.letGoes < 3 ? `指令を解除して、カムがマップの角度に戻ったのを確かめられたのが ${f.letGoes} 回です。3 回以上で確かめます`
                    : worst !== null && worst > o.followReleaseMaxMs ? `指令を解除してから戻るまでに ${(worst / 1000).toFixed(1)} 秒かかった回がありました（${(o.followReleaseMaxMs / 1000).toFixed(1)} 秒以内であること）`
                        : null;
        const rec: FollowCheckRecord = {
            at: new Date().toISOString(), engagements: f.engagements, letGoes: f.letGoes,
            worstReturnSeconds: worst === null ? null : worst / 1000,
            trackedShare: stats.followed ? stats.tracked / stats.followed : null,
            periodSeconds: p.length ? p[Math.floor(p.length / 2)] / 1000 : null,
            passed: why === null, why,
        };
        this.followCheckListeners.forEach(fn => fn(rec));
    }

    sample(s: LiveMeasurement) {
        const st = this.controller.state;
        // What the car says the cams are doing in this sample. Asked of the car, not of what this
        // side sent: only a sample the car confirms is "at the step" or "on the map".
        const nothingSent = st.sent.intake === null && st.sent.exhaust === null;
        const state = st.phase === 'holding' && st.command
            ? (camStateOf(s, st.command) === 'held' ? 'held' : null)
            : nothingSent && !['mapFollow', 'stopping', 'moving', 'following', 'releasing'].includes(st.phase)
                ? (camStateOf(s, { intake: null, exhaust: null }) === 'free' ? 'free' : null)
                : null;
        const free = state === 'free';
        const ig = meanIgnition(s);
        if (free && ig !== null && typeof s.rpm === 'number' && typeof s.rawLoad === 'number') {
            const k = cellKey(s.rpm, s.rawLoad);
            const r = this.ignition.get(k) ?? [0, 0];
            this.ignition.set(k, [r[0] + ig, r[1] + 1]);
        }
        this.controller.onSample({ ...s, ignition: ig ?? undefined });
        this.latest = s;
        const stft = [s.stft1, s.stft2].filter((v): v is number => typeof v === 'number');
        // A sample taken while the app was following a copy: kept with what the controller made of
        // it (which stretch, which stage, whether the cam was at the copy, which cell it counts for).
        const tick = this.controller.followTick;
        if (tick?.following) {
            this.noteFollowed(tick.cam, tick.stage, tick.step);
            const now = performance.now();
            if (this.lastFollowAt !== null && now - this.lastFollowAt < 3000) this.followPeriods.push(now - this.lastFollowAt);
            this.lastFollowAt = now;
            if (stft.length && typeof s.rpm === 'number' && typeof s.rawLoad === 'number') {
                const late = typeof s.stftAtS === 'number' && typeof s.time === 'number' ? Math.max(0, (s.time - s.stftAtS) * 1000) : 0;
                this.followSamples.push({
                    atMs: now - late, rpm: s.rpm, ro: s.rawLoad, stft: stft.reduce((a, b) => a + b, 0) / stft.length, banks: stft, table: this.table,
                    cam: tick.cam, stretch: `${this.planSeq}:${tick.engagement}`, step: tick.step, stage: tick.stage, tracking: tick.tracking, delta: tick.delta,
                    cell: tick.counted && tick.cell ? { rpm: tick.cell.rpm, ro: tick.cell.ro, mapRo: tick.cell.mapRo, angle: cellAngle(tick.cell, tick.stage), car: tick.cell.car } : null,
                });
                if (this.followSamples.length > 20000) {
                    // What the oldest samples gave is kept as a result before they leave.
                    this.kept = this.withKept(this.passes());
                    this.followSamples.splice(0, this.followSamples.length - 20000);
                }
            }
        } else this.lastFollowAt = null;
        if (state && stft.length && typeof s.rpm === 'number' && typeof s.rawLoad === 'number') {
            // When the integrator was READ, not when the sample was handed over: the trim is one of
            // the first things a poll reads and the sample arrives up to 0.4 s later, which is as
            // long as the sensor's own delay (LiveMeasurement.stftAtS; pullRange.ts reads timing).
            const now = performance.now();
            const late = typeof s.stftAtS === 'number' && typeof s.time === 'number' ? Math.max(0, (s.time - s.stftAtS) * 1000) : 0;
            this.stepSamples.push({ atMs: now - late, rpm: s.rpm, ro: s.rawLoad, stft: stft.reduce((a, b) => a + b, 0) / stft.length, banks: stft, free, table: this.table });
            if (this.stepSamples.length > 6000) {
                const cut = this.stepSamples[this.stepSamples.length - 6000].atMs;
                const leaving = this.stepWindows.filter(w => w.leftAtMs !== null && w.arrivedAtMs < cut);
                if (leaving.length) {
                    this.stepsDone.push(...stepRatios(this.stepSamples, leaving, performance.now()));
                    this.stepWindows = this.stepWindows.filter(w => !leaving.includes(w));
                }
                this.stepSamples.splice(0, this.stepSamples.length - 6000);
            }
        }
    }

    /** Step 1's result so far, computed on demand (the screen polls it). */
    /** Whether this cam has a part-load result near this rpm on the tables the car holds now, at
     *  an angle other than the map's own: what a full-load step needs before it is armed (design
     *  §3.5, "part load first, full load last"). */
    partLoadCompared(cam: Cam, rpm: number): boolean {
        const map = this.maps?.[cam];
        if (!map) return false;
        return this.results().some(r =>
            r.ratio !== null && !r.pull && r.table === this.table && r.ro !== null && r.ro < STEP_RESULT_DEFAULTS.fullLoadRo
            && r.rpm !== null && Math.abs(r.rpm - rpm) <= 300 && r[cam] !== null
            && Math.abs(r[cam]! - vanosMapTarget(map, r.rpm, mapRoOf(r) ?? r.ro)) > 0.75);
    }
    /**
     * Every (cell, changed angle) the app has followed a test map at, by the tables the car held:
     * a place a stage was driven for and never counted at has no sample to make a result of, and
     * would be missing from the results without a word (found 2026-12-23, when a simulated drive
     * left one angle of one place with no counted sample: the table showed the place's other angle
     * and nothing for this one).
     */
    private followed = new Map<string, Followed>();
    private followedAt = '';
    private noteFollowed(cam: Cam, stage: number, step: number) {
        const at = `${this.planSeq}:${stage}:${this.table}`;
        if (at === this.followedAt) return;
        this.followedAt = at;
        for (const c of this.controller.state.plan?.follow?.cells ?? []) {
            const angle = cellAngle(c, stage);
            if (Math.abs(angle - c.car) <= PASS_RESULT_DEFAULTS.angleDeg) continue;
            const f: Followed = { table: this.table, cam, rpm: c.rpm, ro: c.ro, mapRo: c.mapRo, angle, step };
            if (!this.followed.has(followedKey(f))) this.followed.set(followedKey(f), f);
        }
    }
    /** Held and pulled steps (stepResult.ts), then the part-load results read by visits (passResult.ts),
     *  then a row for each followed angle of a place that no sample was counted for. */
    results(): StepRatio[] {
        const samples = this.counted();
        const passes = this.passes();
        const none: StepRatio[] = [];
        if (this.followed.size) {
            const need = PASS_RESULT_DEFAULTS.minVisits;
            const refs = referenceVisits(samples);
            for (const f of this.followed.values()) {
                if ([...passes, ...this.kept].some(r => r.pass?.cam === f.cam && (r.table ?? null) === f.table && r.rpm === f.rpm && r.ro === f.ro && Math.abs((r[f.cam] ?? NaN) - f.angle) < 0.06)) continue;
                const base = refs.find(r => r.cam === f.cam && r.table === f.table && r.rpm === f.rpm && r.ro === f.ro)?.visits ?? 0;
                const where = `${Math.round(f.rpm).toLocaleString('en-US')} rpm・RO ${f.ro}`;
                none.push({
                    n: f.step, intake: f.cam === 'intake' ? f.angle : null, exhaust: f.cam === 'exhaust' ? f.angle : null,
                    rpm: f.rpm, ro: f.ro, heldN: 0, baseN: 0, ratio: null,
                    missing: base < need
                        ? `${where} を、車のマップの角度のまま（基準のステップ）で通ったのが ${base} 回です。${need} 回そろうと比べられます`
                        : `${where} を、この角度で通ったのが 0 回です。${need} 回そろうと比べられます`,
                    ...(f.table ? { table: f.table } : {}),
                    pass: { cam: f.cam, cell: { rpm: f.rpm, ro: f.ro, mapRo: f.mapRo }, visits: [], baseVisits: base },
                });
            }
        }
        // Kept results first: a row of this page for the same cell and angle that has no value yet
        // (too few visits so far) stands after the kept one, and does not hide it.
        const earlier = this.kept.filter(k => !passes.some(p => p.ratio !== null && samePass(p, k)));
        return [...this.stepsDone, ...stepRatios(this.stepSamples, this.stepWindows, performance.now()), ...earlier, ...passes, ...none];
    }
    /** The samples taken while following, for a screen that shows the visits so far. */
    passSamples(): readonly PassSample[] { return this.counted(); }
    /**
     * While a part-load plan runs: how many separate times each of its places has been passed at the
     * stage it is on, and how many places have the three a result needs. What the screen and the
     * assistant tell the driver between passes (nobody is told an opening to hold).
     */
    followProgress(): FollowProgress | null {
        const st = this.controller.state;
        const spec = st.plan?.kind === 'follow' ? st.plan.follow : undefined;
        if (!spec || st.step < 1) return null;
        const seen = stepVisits(this.counted(), `${this.planSeq}:`, st.step);
        const need = PASS_RESULT_DEFAULTS.minVisits;
        const places = spec.cells.map(c => ({
            rpm: c.rpm, ro: c.ro,
            visits: seen.find(v => Math.abs(v.rpm - c.rpm) < 1 && Math.abs(v.ro - c.ro) < 0.01)?.visits ?? 0,
        }));
        return { step: st.step, need, places, enough: places.filter(x => x.visits >= need).length };
    }

    private trackSteps(prev: CamState, next: CamState) {
        const t = performance.now();
        const open = this.stepWindows[this.stepWindows.length - 1];
        // Left: a new command went out, or the stop began.
        if (open && open.leftAtMs === null && (next.command !== prev.command || next.phase === 'stopping' || next.phase === 'stopped')) {
            open.leftAtMs = t;
        }
        if (next.phase === 'holding' && prev.phase !== 'holding') {
            this.stepWindows.push({
                n: next.step, intake: next.sent.intake, exhaust: next.sent.exhaust, arrivedAtMs: t, leftAtMs: null,
                at: next.plan?.steps[next.step - 1]?.at ?? null,
                table: this.table,
            });
        }
    }

    private markTransition(prev: CamState, next: CamState, mark: (text: string) => void) {
        if (next.command && next.command !== prev.command) {
            mark(`VANOS step ${next.step} sent: intake ${next.command.intake ?? 'map'} exhaust ${next.command.exhaust ?? 'map'} degKW`);
        }
        if (next.phase === 'holding' && prev.phase !== 'holding') mark(`VANOS step ${next.step} arrived`);
        if (next.phase !== prev.phase && (next.phase === 'stopped' || next.phase === 'mapFollow')) {
            const back = next.phase === 'stopped'
                ? `back on the map${next.releasedBy ? ` by ${next.releasedBy}` : ''}${next.releasedAfterMs !== null ? ` in ${(next.releasedAfterMs / 1000).toFixed(1)} s` : ''}`
                : 'override did not drop; following the map';
            mark(`VANOS stop (${next.stopReason}): ${back}`);
        }
    }
}

/** A stretch of following taken back: where it was, so it can be read back to the driver. */
export interface UndoneStretch {
    step: number;
    cam: Cam;
    samples: number;
    rpm: [number, number];
    ro: [number, number];
    /** The plan's cells the stretch counted for. */
    cells: { rpm: number; ro: number }[];
}

function loadPerCar<T>(key: string): Record<string, T> {
    try {
        const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
        const v = raw ? JSON.parse(raw) : null;
        return v && typeof v === 'object' ? (v as Record<string, T>) : {};
    } catch { return {}; }
}
const loadIdleTests = () => loadPerCar<IdleRecord>(IDLE_TEST_KEY);
const NO_IDLE: IdleRecord = { tries: [], unplug: null };
const loadFollowChecks = () => loadPerCar<FollowCheckRecord>(FOLLOW_CHECK_KEY);

/**
 * `image` is the image the car holds (the car image; the BASE in a session never written): the maps
 * the cams follow and the three tables each sample and step is tagged with. `carKey` names the car
 * (the first session of the open session's chain); the idle test is kept under it.
 */
export function useCamTest(camLink: CamLink, image: ArrayBuffer | null, onMark?: (text: string) => void, carKey: string | null = null) {
    const [host] = useState(() => new CamTestHost(camLink));
    const ctl = host.controller;
    const maps = useMemo<VanosMaps>(() => {
        if (!image) return null;
        const img = new Uint8Array(image);
        const intake = readVanosMap(img, 'intake');
        const exhaust = readVanosMap(img, 'exhaust');
        return intake && exhaust ? { intake, exhaust } : null;
    }, [image]);
    useEffect(() => { host.setMaps(maps); }, [host, maps]);
    const table = useMemo(() => (image ? tablesFingerprint(new Uint8Array(image)) : null), [image]);
    useEffect(() => { host.setTable(table); }, [host, table]);
    useEffect(() => { host.setMark(onMark); }, [host, onMark]);
    useEffect(() => { host.setCarKey(carKey); }, [host, carKey]);

    const [state, setState] = useState<CamState>(() => ctl.state);
    const [followChecks, setFollowChecks] = useState<Record<string, FollowCheckRecord>>(loadFollowChecks);
    // The first road run's record is kept for the car as soon as the run ends. A pass is not
    // taken away by a later run that fell short (a short second drive is not a worse car).
    const keepFollowCheck = useCallback((rec: FollowCheckRecord) => {
        if (!carKey) return;
        setFollowChecks(prev => {
            if (prev[carKey]?.passed && !rec.passed) return prev;
            const next = { ...prev, [carKey]: rec };
            try { localStorage.setItem(FOLLOW_CHECK_KEY, JSON.stringify(next)); } catch { /* private mode */ }
            return next;
        });
    }, [carKey]);

    const [idleTests, setIdleTests] = useState<Record<string, IdleRecord>>(loadIdleTests);
    useEffect(() => {
        try { for (const k of IDLE_TEST_OLD_KEYS) localStorage.removeItem(k); } catch { /* private mode */ }
    }, []);
    useEffect(() => onKeptArrived(() => {
        setIdleTests(loadIdleTests());
        setFollowChecks(loadFollowChecks());
        host.rereadKept();
    }), [host]);
    /** Changes what is kept about this car's parked test. */
    const keepIdle = useCallback((change: (rec: IdleRecord) => IdleRecord) => {
        if (!carKey) return;
        setIdleTests(prev => {
            const next = { ...prev, [carKey]: change(prev[carKey] ?? NO_IDLE) };
            try { localStorage.setItem(IDLE_TEST_KEY, JSON.stringify(next)); } catch { /* private mode */ }
            return next;
        });
    }, [carKey]);
    // A try is kept the moment it ends. After two slow tries the next one starts a new series (the
    // owner looked for the cause and tests again).
    const keepIdleTry = useCallback((t: IdleTry) => {
        keepIdle(rec => ({ ...rec, tries: idleStateOf(rec) === 'slowOnce' ? [...rec.tries, t] : [t], ...(idleStateOf(rec) === 'slowOnce' ? {} : { unplug: null }) }));
    }, [keepIdle]);
    const [undone, setUndone] = useState<UndoneStretch | null>(null);
    useEffect(() => host.subscribe(setState, keepIdleTry, keepFollowCheck, () => setUndone(host.undone())), [host, keepIdleTry, keepFollowCheck]);

    const idle = carKey ? idleTests[carKey] ?? null : null;
    const idlePassed = idlePassedFor(idle);
    // The pass is this car's: opening another car's session takes it away until that car is tested.
    useEffect(() => { ctl.setIdleTestPassed(idlePassed); }, [ctl, idlePassed]);
    const quickRelease = quickReleaseOf(idle);
    const followCheck = carKey ? followChecks[carKey] ?? null : null;
    // A road command needs the whole parked test, the pulled cable included where it is owed.
    useEffect(() => { host.setCar(idlePassed ? quickRelease : null, !!followCheck?.passed); }, [host, idlePassed, quickRelease, followCheck]);

    // The page going away (the app closed, a reload) stops the timers; the DME drops the override
    // itself once the session is gone.
    useEffect(() => () => { ctl.dispose(); }, [ctl]);

    const onSample = useCallback((s: LiveMeasurement) => { host.sample(s); }, [host]);

    /** The record's poll loop ended: `failure` null when someone stopped it, a message when the link did. */
    const onRecordEnd = useCallback((failure: string | null) => {
        if (failure) ctl.onLinkLost(); else ctl.onRecordEnded();
        host.keepResults();
    }, [ctl, host]);

    /** The link dropped in the middle of a record (it may come back): whatever was held is let go
     *  by the DME, and the controller must not go on believing it holds an angle. */
    const onLinkLost = useCallback(() => { ctl.onLinkLost(); }, [ctl]);

    const beginIdle = useCallback((run: IdleTry['way'] | 'unplug' | null) => { host.beginIdle(run); }, [host]);
    const lastIdleTry = useCallback(() => host.lastTry, [host]);
    const undoLast = useCallback(() => { const u = host.undoLast(); host.keepResults(); return u; }, [host]);
    const restoreLast = useCallback(() => { const u = host.restoreLast(); host.keepResults(); return u; }, [host]);
    // A plan stopped: what it measured is kept for the next page on this car.
    useEffect(() => { if (state.phase === 'stopped') host.keepResults(); }, [host, state.phase, state.stopReason]);

    const latest = useCallback(() => host.latest, [host]);
    const stepResults = useCallback(() => host.results(), [host]);
    const passSamples = useCallback(() => host.passSamples(), [host]);
    const followProgress = useCallback(() => host.followProgress(), [host]);
    const partLoadCompared = useCallback((cam: Cam, rpm: number) => host.partLoadCompared(cam, rpm), [host]);
    const mapSideAt = useCallback((t: string, rpm: number, ro: number) => host.mapSideAt(t, rpm, ro), [host]);

    return {
        controller: ctl, state, latest, stepResults, passSamples, followProgress, partLoadCompared, mapSideAt, maps,
        idle, idleState: idleStateOf(idle), idlePassed, needsUnplugCheck: needsUnplugCheck(idle), unplugFailed: unplugFailed(idle), quickRelease, beginIdle, lastIdleTry, keepIdle,
        followCheck, followChecked: !!followCheck?.passed, undone, undoLast, restoreLast,
        hasCar: !!carKey, onSample, onRecordEnd, onLinkLost,
    };
}

export type CamTest = ReturnType<typeof useCamTest>;
