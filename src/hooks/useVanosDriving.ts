'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { APP_CONFIG } from '@/config/constants';
import type { MapAxes } from '@/lib/vanos/drivenRegion';
import { buildBaseline, tierRun, type Baseline, type BaselineRun, type VanosRunInput } from '@/lib/vanos/baseline';
import { NO_FILL, todaysChecks, type TodaysChecks } from '@/lib/vanos/checks';
import { EXCLUDED_EVENT, readExcluded } from '@/lib/vanos/excluded';
import type { VanosEstimate } from '@/lib/vanos/estimate';
import type { VanosMap } from '@/lib/vanos/vanosMaps';

/**
 * What the recorded driving gives the VANOS test: the session's runs, counted, and the cells they
 * reach. No screen of its own — FIELD TEST draws it, and the plan is made from it.
 *
 * The test range is the driving recorded BEFORE the test (design §3.4), so the run in the workspace
 * counts too: the driver stops the first log and the cells are there, with no SAVE in between. While
 * that log records, it is counted again every few seconds, so the map fills as the car is driven.
 */

const AXES: MapAxes = { rpm: APP_CONFIG.MSS54HP.AXIS_RPM, ro: APP_CONFIG.MSS54HP.AXIS_LOAD };

/** How often a running log is counted again. A half-hour log is some 7,000 samples, filtered whole. */
const LIVE_EVERY_MS = 4000;

interface Args {
    /** A VANOS tab is on screen: nothing is read or counted otherwise. */
    active: boolean;
    sessionId: string | null;
    /** The session's stored runs. */
    loadRuns: (() => Promise<VanosRunInput[]>) | null;
    /** The run in the workspace that is not stored yet, or the one recording; null when there is none. */
    loadLive: () => VanosRunInput | null;
    /** Changes when the stored runs or the workspace's run do. */
    revision: string;
    /** A log with no cam command is recording: count it as it grows. */
    live: boolean;
    estimate: Pick<VanosEstimate, 'fill'> | null;
    maps: { intake: VanosMap; exhaust: VanosMap } | null;
    onToday: (today: TodaysChecks | null) => void;
}

export interface VanosDriving {
    baseline: Baseline | null;
    today: TodaysChecks | null;
    /** The runs have been read once: "no driving" is a fact, not a page still loading. */
    ready: boolean;
}

function toRun(input: VanosRunInput, marks: Record<number, string>): BaselineRun {
    return {
        run: input.run,
        samples: tierRun(input.raw, input.usable, input.loadOf),
        ...(marks[input.run] !== undefined ? { excluded: marks[input.run] } : {}),
    };
}

export function useVanosDriving({ active, sessionId, loadRuns, loadLive, revision, live, estimate, maps, onToday }: Args): VanosDriving {
    const [stored, setStored] = useState<{ of: string | null; runs: BaselineRun[] } | null>(null);
    const [current, setCurrent] = useState<BaselineRun | null>(null);
    // The page makes a new one per render; the timer below must not restart with it.
    const loadLiveRef = useRef(loadLive);
    useEffect(() => { loadLiveRef.current = loadLive; });

    const readCurrent = useCallback(() => {
        const input = loadLiveRef.current();
        setCurrent(input && input.raw.length ? toRun(input, {}) : null);
    }, []);

    const recount = useCallback(async () => {
        if (!loadRuns) { setStored({ of: sessionId, runs: [] }); return; }
        const inputs = await loadRuns();
        const marks = readExcluded(sessionId);
        setStored({ of: sessionId, runs: inputs.map(r => toRun(r, marks)) });
    }, [loadRuns, sessionId]);

    useEffect(() => {
        if (!active) return;
        // After this commit, once, however many of these changed in it.
        const h = setTimeout(() => { void recount(); readCurrent(); }, 0);
        return () => clearTimeout(h);
    }, [active, recount, readCurrent, revision]);

    // A run left out or put back by the assistant (mapping_vanos_runs) shows at once.
    useEffect(() => {
        if (!active) return;
        const on = () => void recount();
        window.addEventListener(EXCLUDED_EVENT, on);
        return () => window.removeEventListener(EXCLUDED_EVENT, on);
    }, [active, recount]);

    useEffect(() => {
        if (!active || !live) return;
        const h = setInterval(readCurrent, LIVE_EVERY_MS);
        return () => clearInterval(h);
    }, [active, live, readCurrent]);

    const mine = stored?.of === sessionId ? stored.runs : null;
    const baseline = useMemo(() => {
        const runs = [...(mine ?? []), ...(current && !mine?.some(r => r.run === current.run) ? [current] : [])];
        return runs.length ? buildBaseline(runs, AXES) : null;
    }, [mine, current]);
    // Without a simulation the driving is still read (design D8): the cells are the map's own
    // points where the car was driven (`today.driven`).
    const today = useMemo(
        () => (baseline ? todaysChecks(estimate ?? NO_FILL, baseline, AXES, { maps }) : null),
        [baseline, estimate, maps]);
    useEffect(() => { onToday(today); }, [onToday, today]);

    return { baseline, today, ready: mine !== null };
}
