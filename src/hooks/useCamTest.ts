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
import { stepRatios, STEP_RESULT_DEFAULTS, type StepRatio, type StepSample, type StepWindow } from '@/lib/vanos/stepResult';
import { passResults, stepVisits, PASS_RESULT_DEFAULTS, type PassSample } from '@/lib/vanos/passResult';
import { cellAngle } from '@/lib/vanos/follow';
import { CAM_CONTROLLER_DEFAULTS } from '@/lib/vanos/camController';

const IGNITION_KEYS = ['ignitionAngle1', 'ignitionAngle2', 'ignitionAngle3', 'ignitionAngle4', 'ignitionAngle5', 'ignitionAngle6'] as const;
/** Per car: { [carKey]: IdleTestRecord }. */
const IDLE_TEST_KEY = 'tuner.vanos.idleTest.v2';
/** Per car: { [carKey]: FollowCheckRecord } — the first road run (design 0.13 §3.5). */
const FOLLOW_CHECK_KEY = 'tuner.vanos.followCheck.v1';
/** The one record kept for the whole browser until 2026-12-21: not tied to a car, so dropped. */
const IDLE_TEST_LEGACY_KEY = 'tuner.vanos.idleTest';

/** What the first idle test found (design §3.5 ① – ④). */
export interface IdleTestRecord {
    at: string;
    /** ① the command was accepted and the cam moved to it. */
    moved: boolean;
    /** ② seconds from the stop to the confirmed return. */
    returnSeconds: number | null;
    /** ③ which rung brought it back while the record kept polling. */
    releasedBy: CamState['releasedBy'];
    /** ④ pulling the cable / closing the tab let go of the cams (seen from another device). */
    unplugReleases: boolean;
    /** ②' seconds from the rung that worked (③) to the confirmed return: how quickly this car lets
     *  go of a hold. The follow form needs it within 1.5 s (design 0.13 §3.5); a record without it
     *  (made before 2026-12-22) has not measured it. */
    rungSeconds?: number | null;
}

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
 * The first road run of the follow form ("カム追従の確認", design 0.13 §3.5): the app follows the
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
    /** The samples taken while following a copy (passResult.ts reads the part-load results off
     *  them), the plan they belong to, and when the last one came (the record's period). */
    private followSamples: PassSample[] = [];
    private planSeq = 0;
    private followPeriods: number[] = [];
    private lastFollowAt: number | null = null;
    private followCheckListeners = new Set<(r: FollowCheckRecord) => void>();
    private listeners = new Set<(s: CamState) => void>();
    private idleMovedListeners = new Set<() => void>();
    private idleReturnListeners = new Set<(r: IdleReturn) => void>();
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
            followChecked: () => this.followOk,
            onChange: next => {
                if (next.plan !== prev?.plan) { this.planSeq++; this.followPeriods = []; this.lastFollowAt = null; }
                if (prev && next.phase === 'stopped' && prev.phase !== 'stopped') this.endFollowCheck(next);
                // The record carries the transitions as marks, so a run says on its own samples which
                // step was sent, when it arrived and how it stopped.
                if (this.mark && prev) this.markTransition(prev, next, this.mark);
                if (prev) this.trackSteps(prev, next);
                if (next.plan?.kind === 'idle' && next.phase === 'holding') this.idleMovedListeners.forEach(f => f());
                if (next.plan?.kind === 'idle' && next.phase === 'stopped' && prev?.phase !== 'stopped'
                    && (next.releasedBy === 'keepAliveStopped' || next.releasedBy === 'diagnosticEnded')) {
                    const r: IdleReturn = { releasedBy: next.releasedBy, releasedAfterMs: next.releasedAfterMs, releasedRungMs: next.releasedRungMs };
                    this.idleReturnListeners.forEach(f => f(r));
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

    subscribe(f: (s: CamState) => void, moved: () => void, returned: (r: IdleReturn) => void, followChecked: (r: FollowCheckRecord) => void): () => void {
        this.listeners.add(f);
        this.idleMovedListeners.add(moved);
        this.idleReturnListeners.add(returned);
        this.followCheckListeners.add(followChecked);
        return () => { this.listeners.delete(f); this.idleMovedListeners.delete(moved); this.idleReturnListeners.delete(returned); this.followCheckListeners.delete(followChecked); };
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
            const now = performance.now();
            if (this.lastFollowAt !== null && now - this.lastFollowAt < 3000) this.followPeriods.push(now - this.lastFollowAt);
            this.lastFollowAt = now;
            if (stft.length && typeof s.rpm === 'number' && typeof s.rawLoad === 'number') {
                const late = typeof s.stftAtS === 'number' && typeof s.time === 'number' ? Math.max(0, (s.time - s.stftAtS) * 1000) : 0;
                this.followSamples.push({
                    atMs: now - late, rpm: s.rpm, ro: s.rawLoad, stft: stft.reduce((a, b) => a + b, 0) / stft.length, banks: stft, table: this.table,
                    cam: tick.cam, stretch: `${this.planSeq}:${tick.engagement}`, step: tick.step, stage: tick.stage, tracking: tick.tracking, delta: tick.delta,
                    cell: tick.counted && tick.cell ? { rpm: tick.cell.rpm, ro: tick.cell.ro, angle: cellAngle(tick.cell, tick.stage), car: tick.cell.car } : null,
                });
                if (this.followSamples.length > 20000) this.followSamples.splice(0, this.followSamples.length - 20000);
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
            && Math.abs(r[cam]! - vanosMapTarget(map, r.rpm, r.ro)) > 0.75);
    }
    /** Held and pulled steps (stepResult.ts), then the part-load results read by visits (passResult.ts). */
    results(): StepRatio[] {
        return [...this.stepsDone, ...stepRatios(this.stepSamples, this.stepWindows, performance.now()), ...passResults(this.followSamples)];
    }
    /** The samples taken while following, for a screen that shows the visits so far. */
    passSamples(): readonly PassSample[] { return this.followSamples; }
    /**
     * While a part-load plan runs: how many separate times each of its places has been passed at the
     * stage it is on, and how many places have the three a result needs. What the screen and the
     * assistant tell the driver between passes (nobody is told an opening to hold).
     */
    followProgress(): FollowProgress | null {
        const st = this.controller.state;
        const spec = st.plan?.kind === 'follow' ? st.plan.follow : undefined;
        if (!spec || st.step < 1) return null;
        const seen = stepVisits(this.followSamples, `${this.planSeq}:`, st.step);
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

/**
 * ② and ③ of the idle test: the last stop of an idle plan that was confirmed back on the map, and
 * by which rung. Kept apart from the controller's state because ④ (pulling the cable) is a stop too,
 * one that cannot confirm anything: read off the state, it wiped ② and ③ and the record could not be
 * saved without doing ① – ③ again (workflow simulation, verify:vanos-workflow 2.9).
 */
export interface IdleReturn { releasedBy: 'keepAliveStopped' | 'diagnosticEnded'; releasedAfterMs: number | null; releasedRungMs: number | null }

/** The rung by which this car lets go of a hold within the time the follow form needs; null when
 *  the idle test has not measured it, or it took longer. */
export function quickReleaseOf(rec: IdleTestRecord | null): 'keepAliveStopped' | 'diagnosticEnded' | null {
    if (!rec || !passed(rec) || typeof rec.rungSeconds !== 'number') return null;
    if (rec.rungSeconds * 1000 > CAM_CONTROLLER_DEFAULTS.followReleaseMaxMs) return null;
    return rec.releasedBy === 'keepAliveStopped' || rec.releasedBy === 'diagnosticEnded' ? rec.releasedBy : null;
}

const passed = (rec: IdleTestRecord) => rec.moved && !!rec.releasedBy && rec.releasedBy !== 'none' && rec.unplugReleases;

function loadPerCar<T>(key: string): Record<string, T> {
    try {
        const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
        const v = raw ? JSON.parse(raw) : null;
        return v && typeof v === 'object' ? (v as Record<string, T>) : {};
    } catch { return {}; }
}
const loadIdleTests = () => loadPerCar<IdleTestRecord>(IDLE_TEST_KEY);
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

    const [state, setState] = useState<CamState>(() => ctl.state);
    /** ① of the idle test: an idle plan's step arrived at least once since this page opened. */
    const [idleMoved, setIdleMoved] = useState(false);
    const [idleReturn, setIdleReturn] = useState<IdleReturn | null>(null);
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
    useEffect(() => host.subscribe(setState, () => setIdleMoved(true), setIdleReturn, keepFollowCheck), [host, keepFollowCheck]);

    const [idleTests, setIdleTests] = useState<Record<string, IdleTestRecord>>(loadIdleTests);
    useEffect(() => {
        try { localStorage.removeItem(IDLE_TEST_LEGACY_KEY); } catch { /* private mode */ }
    }, []);
    const idleTest = carKey ? idleTests[carKey] ?? null : null;
    // The pass is this car's: opening another car's session takes it away until that car is tested.
    useEffect(() => { ctl.setIdleTestPassed(!!idleTest && passed(idleTest)); }, [ctl, idleTest]);
    const quickRelease = quickReleaseOf(idleTest);
    const followCheck = carKey ? followChecks[carKey] ?? null : null;
    useEffect(() => { host.setCar(quickRelease, !!followCheck?.passed); }, [host, quickRelease, followCheck]);

    // The page going away (the app closed, a reload) stops the timers; the DME drops the override
    // itself once the session is gone.
    useEffect(() => () => { ctl.dispose(); }, [ctl]);

    const onSample = useCallback((s: LiveMeasurement) => { host.sample(s); }, [host]);

    /** The record's poll loop ended: `failure` null when someone stopped it, a message when the link did. */
    const onRecordEnd = useCallback((failure: string | null) => {
        if (failure) ctl.onLinkLost(); else ctl.onRecordEnded();
    }, [ctl]);

    /** The link dropped in the middle of a record (it may come back): whatever was held is let go
     *  by the DME, and the controller must not go on believing it holds an angle. */
    const onLinkLost = useCallback(() => { ctl.onLinkLost(); }, [ctl]);

    const saveIdleTest = useCallback((rec: IdleTestRecord) => {
        if (!carKey) return;
        setIdleTests(prev => {
            const next = { ...prev, [carKey]: rec };
            try { localStorage.setItem(IDLE_TEST_KEY, JSON.stringify(next)); } catch { /* private mode */ }
            return next;
        });
    }, [carKey]);

    const latest = useCallback(() => host.latest, [host]);
    const stepResults = useCallback(() => host.results(), [host]);
    const passSamples = useCallback(() => host.passSamples(), [host]);
    const followProgress = useCallback(() => host.followProgress(), [host]);
    const partLoadCompared = useCallback((cam: Cam, rpm: number) => host.partLoadCompared(cam, rpm), [host]);
    const mapSideAt = useCallback((t: string, rpm: number, ro: number) => host.mapSideAt(t, rpm, ro), [host]);

    return {
        controller: ctl, state, latest, stepResults, passSamples, followProgress, partLoadCompared, mapSideAt, maps, idleMoved, idleReturn, idleTest,
        idlePassed: !!idleTest && passed(idleTest), quickRelease, followCheck, followChecked: !!followCheck?.passed,
        hasCar: !!carKey, saveIdleTest, onSample, onRecordEnd, onLinkLost,
    };
}

export type CamTest = ReturnType<typeof useCamTest>;
