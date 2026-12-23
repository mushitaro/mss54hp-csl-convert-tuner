'use client';

import { useCallback, useMemo, useState } from 'react';
import type { VanosChange } from '@/hooks/useVanosChange';
import type { VanosTabs } from '@/hooks/useVanosTabs';
import { onMapOf, type CamChoice } from '@/components/vanos/fieldTestCells';
import { afterWrite, compareVersions, type AfterWrite, type ChangeChoice, type Versions } from '@/components/vanos/differenceCells';
import { inPlanOrder, writeCells, type WriteCell } from '@/components/vanos/writeStandIn';
import type { VEMap } from '@/lib/types';
import { tablesFingerprint, withTables } from '@/lib/vanos/change';
import { forCarImage, type SessionEstimate } from '@/lib/vanos/notebookEstimate';

/**
 * One state for the three panes that show DIFFERENCE: MAIN's result, GRAPH's figure and the ring's
 * WRITE. Held by the page, like FIELD TEST's (useVanosFieldTest), so they cannot disagree.
 */
export type DifferenceScreen = 'bin' | 'simulation' | 'nothing' | 'cells' | 'plan' | 'after' | 'versions';

interface Args {
    tabs: VanosTabs;
    change: VanosChange;
    estimates: readonly SessionEstimate[];
    carSha256: string | null;
    binary: ArrayBuffer | null;
    /** The ALPHA-N table corrected from this session's drive, and the cells the drive gave a value. */
    corrected: VEMap | null;
    accepted: boolean[][] | null;
    /** Two panes side by side: the versions are compared at the desk, not in the car. */
    wide: boolean;
}

export interface DifferenceView {
    screen: DifferenceScreen;
    cells: WriteCell[];
    /** Cells that can be written, both cams. */
    writable: number;
    choice: CamChoice;
    setChoice: (c: CamChoice) => void;
    /** The cell whose angles are open, on the map of `choice`. */
    open: WriteCell | null;
    setOpen: (c: WriteCell | null) => void;
    /** What the write would change, by table. */
    planChoice: ChangeChoice;
    setPlanChoice: (c: ChangeChoice) => void;
    showPlan: (on: boolean) => void;
    /** When this car's VANOS tables were last written, while it still holds that write. */
    writtenAt: string | null;
    after: AfterWrite | null;
    versions: Versions | null;
    /** From the versions to the cells, and back. */
    showCells: (on: boolean) => void;
    /** Puts every writable cell into the write and arms it. The plan is there on the next render. */
    prepare: () => void;
}

export function useVanosDifference({ tabs, change, estimates, carSha256, binary, corrected, accepted, wide }: Args): DifferenceView {
    const est = tabs.sim?.estimate ?? null;
    const { held, stepsVsSim, testFill } = tabs;
    const { gateOf, addFromStep, removeRow, rows, cancelRestore, setArmed, axesOf, plan, history } = change;
    const [picked, setChoice] = useState<CamChoice | null>(null);
    const [openAt, setOpenAt] = useState<{ cam: string; rpm: number; ro: number } | null>(null);
    const [planChoice, setPlanChoice] = useState<ChangeChoice>('intake');
    const [planOn, setPlanOn] = useState(false);
    const [cellsOn, showCells] = useState(false);

    // `held` is polled and only changes with its content, so it is what these are computed from.
    const vsSim = useMemo(() => (held ? stepsVsSim() : []), [stepsVsSim, held]);
    const sim = useMemo(() => (testFill ? { fill: testFill, steps: vsSim } : null), [testFill, vsSim]);
    const cells = useMemo(() => (est ? writeCells(est, held, s => gateOf(s, held, sim)) : []), [est, held, gateOf, sim]);
    const go = useMemo(() => cells.filter(c => c.why === null), [cells]);
    const choice: CamChoice = picked ?? (go[0] ?? cells[0])?.cam ?? 'intake';

    const previous = useMemo(() => {
        const v2 = forCarImage(estimates, carSha256).flatMap(e => (e.kind === 'v2' ? [e.estimate] : []));
        return v2[0] === est ? v2[1] ?? null : null;
    }, [estimates, carSha256, est]);
    const versions = useMemo(() => (est && previous ? compareVersions(est, previous, vsSim) : null), [est, previous, vsSim]);

    // Only while the car holds what the last write put there: once ALPHA-N is corrected, it is done.
    const written = useMemo(() => {
        const last = history.at(-1);
        return binary && last?.after === tablesFingerprint(new Uint8Array(binary)) ? last : null;
    }, [binary, history]);
    const after = useMemo(() => {
        if (!est || !binary || !written || !corrected) return null;
        const now = new Uint8Array(binary);
        const before = withTables(now, written);
        return before ? afterWrite(est, before, now, corrected, accepted) : null;
    }, [est, binary, written, corrected, accepted]);

    const prepare = useCallback(() => {
        cancelRestore();
        for (const r of rows) removeRow(r.id);
        for (const c of inPlanOrder(go, axesOf)) addFromStep(c.step, held, sim);
        setArmed(true);
    }, [cancelRestore, rows, removeRow, go, axesOf, addFromStep, held, sim, setArmed]);

    const screen: DifferenceScreen = !binary ? 'bin'
        : planOn && plan ? 'plan'
            : after && !cells.length ? 'after'
                : !est ? 'simulation'
                    : versions && wide && !cellsOn ? 'versions'
                        : cells.length ? 'cells' : 'nothing';
    const open = openAt ? cells.find(c => onMapOf(choice, c) && c.cam === openAt.cam && c.rpm === openAt.rpm && c.ro === openAt.ro) ?? null : null;

    return {
        screen, cells, writable: go.length, choice, setChoice, open,
        setOpen: c => setOpenAt(c && { cam: c.cam, rpm: c.rpm, ro: c.ro }),
        planChoice, setPlanChoice, showPlan: setPlanOn, writtenAt: written?.at ?? null, after, versions, showCells, prepare,
    };
}
