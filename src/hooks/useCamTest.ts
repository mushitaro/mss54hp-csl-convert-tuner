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
 *   - the reference ignition for a cell, learned from samples taken while nothing was commanded
 *     (the stop condition "ignition 4° or more under the reference" needs one);
 *   - whether the first idle test passed, and what it found (localStorage, per browser).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { LiveMeasurement } from '@/lib/dme-link/types';
import { CamTestController, type CamLink, type CamState, type GateSample } from '@/lib/vanos/camController';
import { readVanosMap, vanosMapTarget, type VanosMap } from '@/lib/vanos/vanosMaps';
import { tablesFingerprint } from '@/lib/vanos/change';
import { stepRatios, type StepRatio, type StepSample, type StepWindow } from '@/lib/vanos/stepResult';

const IGNITION_KEYS = ['ignitionAngle1', 'ignitionAngle2', 'ignitionAngle3', 'ignitionAngle4', 'ignitionAngle5', 'ignitionAngle6'] as const;
const IDLE_TEST_KEY = 'tuner.vanos.idleTest';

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
            onChange: next => {
                // The record carries the transitions as marks, so a run says on its own samples which
                // step was sent, when it arrived and how it stopped.
                if (this.mark && prev) this.markTransition(prev, next, this.mark);
                if (prev) this.trackSteps(prev, next);
                if (next.plan?.kind === 'idle' && next.phase === 'holding') this.idleMovedListeners.forEach(f => f());
                if (next.plan?.kind === 'idle' && next.phase === 'stopped' && prev?.phase !== 'stopped'
                    && (next.releasedBy === 'keepAliveStopped' || next.releasedBy === 'diagnosticEnded')) {
                    const r: IdleReturn = { releasedBy: next.releasedBy, releasedAfterMs: next.releasedAfterMs };
                    this.idleReturnListeners.forEach(f => f(r));
                }
                prev = next;
                this.listeners.forEach(f => f(next));
            },
        });
    }

    setMaps(maps: VanosMaps) { this.maps = maps; }
    /** The three tables of the image the maps come from: each step is tagged with them. */
    setTable(fp: string | null) { this.table = fp; }
    setMark(mark: ((text: string) => void) | undefined) { this.mark = mark; }

    subscribe(f: (s: CamState) => void, moved: () => void, returned: (r: IdleReturn) => void): () => void {
        this.listeners.add(f);
        this.idleMovedListeners.add(moved);
        this.idleReturnListeners.add(returned);
        return () => { this.listeners.delete(f); this.idleMovedListeners.delete(moved); this.idleReturnListeners.delete(returned); };
    }

    sample(s: LiveMeasurement) {
        const st = this.controller.state;
        const free = st.sent.intake === null && st.sent.exhaust === null && st.phase !== 'mapFollow';
        const ig = meanIgnition(s);
        if (free && ig !== null && typeof s.rpm === 'number' && typeof s.rawLoad === 'number') {
            const k = cellKey(s.rpm, s.rawLoad);
            const r = this.ignition.get(k) ?? [0, 0];
            this.ignition.set(k, [r[0] + ig, r[1] + 1]);
        }
        this.controller.onSample({ ...s, ignition: ig ?? undefined });
        this.latest = s;
        const stft = [s.stft1, s.stft2].filter((v): v is number => typeof v === 'number');
        if (stft.length && typeof s.rpm === 'number' && typeof s.rawLoad === 'number') {
            this.stepSamples.push({ atMs: performance.now(), rpm: s.rpm, ro: s.rawLoad, stft: stft.reduce((a, b) => a + b, 0) / stft.length, banks: stft, free });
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
    results(): StepRatio[] {
        return [...this.stepsDone, ...stepRatios(this.stepSamples, this.stepWindows, performance.now())];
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
export interface IdleReturn { releasedBy: 'keepAliveStopped' | 'diagnosticEnded'; releasedAfterMs: number | null }

const passed = (rec: IdleTestRecord) => rec.moved && !!rec.releasedBy && rec.releasedBy !== 'none' && rec.unplugReleases;

export function useCamTest(camLink: CamLink, binary: ArrayBuffer | null, onMark?: (text: string) => void) {
    const [host] = useState(() => new CamTestHost(camLink));
    const ctl = host.controller;
    const maps = useMemo<VanosMaps>(() => {
        if (!binary) return null;
        const img = new Uint8Array(binary);
        const intake = readVanosMap(img, 'intake');
        const exhaust = readVanosMap(img, 'exhaust');
        return intake && exhaust ? { intake, exhaust } : null;
    }, [binary]);
    useEffect(() => { host.setMaps(maps); }, [host, maps]);
    const table = useMemo(() => (binary ? tablesFingerprint(new Uint8Array(binary)) : null), [binary]);
    useEffect(() => { host.setTable(table); }, [host, table]);
    useEffect(() => { host.setMark(onMark); }, [host, onMark]);

    const [state, setState] = useState<CamState>(() => ctl.state);
    /** ① of the idle test: an idle plan's step arrived at least once since this page opened. */
    const [idleMoved, setIdleMoved] = useState(false);
    const [idleReturn, setIdleReturn] = useState<IdleReturn | null>(null);
    useEffect(() => host.subscribe(setState, () => setIdleMoved(true), setIdleReturn), [host]);

    const [idleTest, setIdleTest] = useState<IdleTestRecord | null>(() => {
        try {
            const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(IDLE_TEST_KEY);
            return raw ? (JSON.parse(raw) as IdleTestRecord) : null;
        } catch { return null; }
    });
    useEffect(() => { if (idleTest && passed(idleTest)) ctl.markIdleTestPassed(); }, [ctl, idleTest]);

    // The page going away (the app closed, a reload) stops the timers; the DME drops the override
    // itself once the session is gone.
    useEffect(() => () => { ctl.dispose(); }, [ctl]);

    const onSample = useCallback((s: LiveMeasurement) => { host.sample(s); }, [host]);

    /** The record's poll loop ended: `failure` null when someone stopped it, a message when the link did. */
    const onRecordEnd = useCallback((failure: string | null) => {
        if (failure) ctl.onLinkLost(); else ctl.onRecordEnded();
    }, [ctl]);

    const saveIdleTest = useCallback((rec: IdleTestRecord) => {
        setIdleTest(rec);
        try { localStorage.setItem(IDLE_TEST_KEY, JSON.stringify(rec)); } catch { /* private mode */ }
    }, []);

    const latest = useCallback(() => host.latest, [host]);
    const stepResults = useCallback(() => host.results(), [host]);

    return { controller: ctl, state, latest, stepResults, maps, idleMoved, idleReturn, idleTest, saveIdleTest, onSample, onRecordEnd };
}

export type CamTest = ReturnType<typeof useCamTest>;
