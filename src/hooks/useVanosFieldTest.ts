'use client';

import { useEffect, useMemo, useState } from 'react';
import type { CamTest, FollowProgress } from '@/hooks/useCamTest';
import type { VanosTabs } from '@/hooks/useVanosTabs';
import type { VanosDriving } from '@/hooks/useVanosDriving';
import type { VanosFlow } from '@/hooks/useVanosFlow';
import { CamTrace } from '@/components/vanos/camTrace';
import { cellsOf, type CamChoice } from '@/components/vanos/fieldTestCells';
import { changedCells, versionBefore } from '@/components/vanos/differenceCells';
import { fieldTestScreen, isMeasure, type FieldTestScreen } from '@/components/vanos/fieldTestScreen';
import type { TestCell } from '@/lib/vanos/estimateV2';
import type { SessionEstimate } from '@/lib/vanos/notebookEstimate';

/**
 * One moment of the VANOS test, for the three panes that show it: MAIN's screen, GRAPH's figure and
 * the word on the hub's ring. Held by the page, like the tabs' own state, so they cannot disagree.
 */
interface Args {
    active: boolean;
    tabs: VanosTabs;
    estimates: readonly SessionEstimate[];
    camTest: CamTest;
    driving: VanosDriving;
    flow: VanosFlow;
    recording: boolean;
    connected: boolean;
    unsaved: boolean;
}

export interface FieldTestView {
    screen: FieldTestScreen;
    flow: VanosFlow;
    driving: VanosDriving;
    recording: boolean;
    trace: CamTrace;
    progress: FollowProgress | null;
    /** Intake, exhaust or full load: which cells the map shows and START measures. */
    choice: CamChoice;
    setChoice: (c: CamChoice) => void;
    /** Full load opens for a cam once its part load has been measured (design §3.5). */
    fullOpen: boolean;
    /** The PC sent a new version and nothing has been measured with it yet: what it changed. */
    fresh: { version: number; cells: TestCell[] } | null;
}

/** The trace takes a sample once, however often it looks; a VANOS sample comes every 0.4 s. */
const TRACE_MS = 150;
const PROGRESS_MS = 500;

/** The versions a measurement has been started with on this device: those are no longer news. */
const measuredKey = (sha256: string) => `tuner.vanos.measured.${sha256}`;
const readMeasured = (sha256: string) => { try { return localStorage.getItem(measuredKey(sha256)) !== null; } catch { return false; } };

export function useVanosFieldTest({ active, tabs, estimates, camTest, driving, flow, recording, connected, unsaved }: Args): FieldTestView {
    const [trace] = useState(() => new CamTrace());
    const [progress, setProgress] = useState<FollowProgress | null>(null);
    const [choice, setChoice] = useState<CamChoice>('intake');
    const { controller, latest, maps, followProgress, state } = camTest;

    useEffect(() => { if (recording) trace.clear(); }, [recording, trace]);
    // The trace runs for the whole of a log, whichever tab is up: coming back to it mid-drive, the
    // last minute is there.
    useEffect(() => {
        if (!recording) return;
        const h = setInterval(() => trace.read(latest(), controller.state, maps, performance.now()), TRACE_MS);
        return () => clearInterval(h);
    }, [recording, trace, latest, controller, maps]);
    useEffect(() => {
        if (!active) return;
        const read = () => setProgress(prev => {
            const next = followProgress();
            return JSON.stringify(next) === JSON.stringify(prev) ? prev : next;
        });
        read();
        if (!recording) return;
        const h = setInterval(read, PROGRESS_MS);
        return () => clearInterval(h);
    }, [active, recording, followProgress, state.phase]);

    const sim = tabs.sim;
    const [measuredWith, setMeasuredWith] = useState<string | null>(null);
    const measuring = recording && isMeasure(state.plan);
    useEffect(() => {
        if (!measuring || !sim) return;
        try { localStorage.setItem(measuredKey(sim.sha256), new Date().toISOString()); } catch { /* said again next time */ }
        const h = setTimeout(() => setMeasuredWith(sim.sha256), 0);
        return () => clearTimeout(h);
    }, [measuring, sim]);
    const fresh = useMemo(() => {
        const was = versionBefore(estimates, sim);
        if (!active || !sim || !was || measuredWith === sim.sha256 || readMeasured(sim.sha256)) return null;
        const cells = changedCells(sim.estimate, was);
        return cells.length ? { version: sim.version, cells } : null;
    }, [active, estimates, sim, measuredWith]);

    const enough = !!progress && progress.places.length > 0 && progress.enough === progress.places.length;
    const screen = fieldTestScreen({ step: flow.step, starting: flow.running !== null, unplug: flow.unplug, recording, connected, unsaved, cam: state, enough });
    const fullOpen = useMemo(
        () => cellsOf(tabs.order, 'full').some(o => o.today.offered && tabs.compared.some(c => c.cam === o.cell.cam && c.meanPct !== null && c.ro < 85 && Math.abs(c.rpm - o.cell.rpm) <= 300)),
        [tabs.order, tabs.compared]);
    return { screen, flow, driving, recording, trace, progress, choice: choice === 'full' && !fullOpen ? 'intake' : choice, setChoice, fullOpen, fresh };
}
