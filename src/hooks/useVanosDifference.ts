'use client';

import { useCallback, useMemo, useState } from 'react';
import type { VanosChange } from '@/hooks/useVanosChange';
import type { VanosTabs } from '@/hooks/useVanosTabs';
import { onMapOf, type CamChoice } from '@/components/vanos/fieldTestCells';
import { afterView, compareVersions, resultCells, simChange, versionBefore, type AfterView, type ChangeChoice, type ResultCell, type Versions } from '@/components/vanos/differenceCells';
import type { VEMap } from '@/lib/types';
import { afterWriteResult, type AfterWrite } from '@/lib/vanos/afterWrite';
import type { Cam } from '@/lib/vanos/camCommand';
import { tablesFingerprint, withTables, type VanosRow } from '@/lib/vanos/change';
import type { SessionEstimate } from '@/lib/vanos/notebookEstimate';
import { camsToWrite } from '@/lib/vanos/writePick';

/**
 * One state for the three panes that show DIFFERENCE: MAIN's result, GRAPH's figure and the ring's
 * WRITE. Held by the page, like FIELD TEST's (useVanosFieldTest), so they cannot disagree.
 */
export type DifferenceScreen = 'bin' | 'nothing' | 'written' | 'fewData' | 'cells' | 'plan' | 'after' | 'versions';

interface Args {
    tabs: VanosTabs;
    change: VanosChange;
    estimates: readonly SessionEstimate[];
    binary: ArrayBuffer | null;
    /** The ALPHA-N table corrected from this session's drive, and the cells the drive gave a value. */
    corrected: VEMap | null;
    accepted: boolean[][] | null;
    /** This session holds a drive, saved or not. */
    driven: boolean;
    /** Two panes side by side: the versions are compared at the desk, not in the car. */
    wide: boolean;
}

export interface DifferenceView {
    screen: DifferenceScreen;
    cells: ResultCell[];
    /** Cells of the map that is up that can be written. The two cams are not written together: each
     *  was measured with the other on the car's own map. */
    writable: number;
    choice: CamChoice;
    setChoice: (c: CamChoice) => void;
    /** The cell whose angles are open, on the map of `choice`. */
    open: ResultCell | null;
    setOpen: (c: ResultCell | null) => void;
    /** What the write would change, by table. */
    planChoice: ChangeChoice;
    setPlanChoice: (c: ChangeChoice) => void;
    showPlan: (on: boolean) => void;
    /** When this car's VANOS tables were last written, while it still holds that write. */
    writtenAt: string | null;
    after: AfterView | null;
    /** The same, cell by cell, with the ones the drive did not reach: what the assistant reads. */
    written: AfterWrite | null;
    versions: Versions | null;
    /** From the versions to the cells, and back. */
    showCells: (on: boolean) => void;
    /** Puts the writable cells of the map that is up into the write and arms it. The plan is there on
     *  the next render. */
    prepare: () => void;
    /** What of the measurement a write carries: its cells, the ones of its cam that stay out, and the
     *  other cam where that has something to write too. */
    inWrite: (rows: readonly VanosRow[]) => { measured: number; left: number; later: Cam | null };
}

export function useVanosDifference({ tabs, change, estimates, binary, corrected, accepted, driven, wide }: Args): DifferenceView {
    // What the cells are read on: the simulation's cells and the driven ones (useVanosTabs `test`).
    const est = tabs.test;
    const simEst = tabs.sim?.estimate ?? null;
    const { held, stepsVsSim, testFill } = tabs;
    const { gateOf, writeCells, takeWriteCells, setArmed, plan, history } = change;
    const [picked, setChoice] = useState<CamChoice | null>(null);
    const [openAt, setOpenAt] = useState<{ cam: string; rpm: number; ro: number } | null>(null);
    const [planChoice, setPlanChoice] = useState<ChangeChoice>('intake');
    const [planOn, setPlanOn] = useState(false);
    const [cellsOn, showCells] = useState(false);

    // `held` is polled and only changes with its content, so it is what these are computed from.
    const vsSim = useMemo(() => (held ? stepsVsSim() : []), [stepsVsSim, held]);
    const sim = useMemo(() => (testFill ? { fill: testFill, steps: vsSim } : null), [testFill, vsSim]);
    // The list the write is made from and the assistant reads; `cells` is how the map shows it.
    const list = useMemo(() => writeCells(held, sim), [writeCells, held, sim]);
    const cells = useMemo(() => (est ? resultCells(est, held, list, s => gateOf(s, held, sim)) : []), [est, held, list, gateOf, sim]);
    const choice: CamChoice = picked ?? camsToWrite(list)[0] ?? cells[0]?.cam ?? 'intake';
    const writable = list.filter(c => c.ok && c.cam === choice).length;

    const previous = useMemo(() => versionBefore(estimates, tabs.sim), [estimates, tabs.sim]);
    const versions = useMemo(() => (simEst && previous && est ? compareVersions(simEst, previous, vsSim, est.roFactor) : null), [simEst, previous, vsSim, est]);

    // Only while the car holds what the last write put there: once ALPHA-N is corrected, it is done.
    const written = useMemo(() => {
        const last = history.at(-1);
        return binary && last?.after === tablesFingerprint(new Uint8Array(binary)) ? last : null;
    }, [binary, history]);
    const result = useMemo(() => {
        if (!est || !binary || !written) return null;
        const now = new Uint8Array(binary);
        const before = withTables(now, written);
        return before && afterWriteResult(before, now,
            corrected && accepted && { grid: corrected.data, measured: (r, c) => !!accepted[r]?.[c] },
            (cam, rpm, ro, from, to) => simChange(est, cam, rpm, ro, from, to));
    }, [est, binary, written, corrected, accepted]);
    const after = useMemo(() => (est && result ? afterView(est, result) : null), [est, result]);

    const prepare = useCallback(() => {
        if (choice !== 'full' && takeWriteCells(list, choice)) setArmed(true);
    }, [takeWriteCells, list, choice, setArmed]);
    const inWrite = useCallback((rows: readonly VanosRow[]) => {
        const cam = rows[0]?.cam;
        return {
            measured: rows.length, left: cells.filter(c => c.cam === cam && c.why !== null).length,
            later: camsToWrite(list).find(c => cam && c !== cam) ?? null,
        };
    }, [cells, list]);

    // What was measured before the write stays in memory as long as the page does. It is about the map
    // the write replaced, so it gives way to what the write did, unless a cell of it can still be written.
    const past = !!written && !list.some(c => c.ok) && !held.some(r => r.table === written.after);
    const screen: DifferenceScreen = !binary ? 'bin'
        : planOn && plan ? 'plan'
            : after && (past || !cells.length) ? 'after'
                : !est ? 'nothing'
                    : versions && wide && !cellsOn ? 'versions'
                        : cells.length && !past ? 'cells' : written ? (driven ? 'fewData' : 'written') : 'nothing';
    const open = openAt ? cells.find(c => onMapOf(choice, c) && c.cam === openAt.cam && c.rpm === openAt.rpm && c.ro === openAt.ro) ?? null : null;

    return {
        screen, cells, writable, choice, setChoice, open,
        setOpen: c => setOpenAt(c && { cam: c.cam, rpm: c.rpm, ro: c.ro }),
        planChoice, setPlanChoice, showPlan: setPlanOn, writtenAt: written?.at ?? null, after, written: result, versions, showCells, prepare, inWrite,
    };
}
