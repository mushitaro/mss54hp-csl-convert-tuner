'use client';

/**
 * Step 2 of the VANOS work, CHANGE (Motion design §3.6): the cells to write and whether they are on
 * the next write. Owned by the page, because the write path reads it — the tab only edits it.
 *
 * When the session's simulation puts a map on other breakpoints, the page offers them here and the
 * plan is on them by default: the cells are found on the new axes, and the write rebuilds the table
 * on them, axes and values together (owner, 2026-12-18). Taking them off returns to the car's axes.
 *
 * One plan, one manifest row (VANOS): the two VANOS maps and kf_rf_soll are armed and disarmed
 * together, so a person cannot send cams without the fuel that goes with them.
 *
 * The restore targets live here too: "before the test" (the three tables as the car held them
 * before the first VANOS write) and "one before" (as it held them before the latest), kept in
 * localStorage per browser. "CSL 0401 reference" is TUNER's own RESTORE VE, which does not hold the
 * VANOS maps; the panel says so.
 */
import { useCallback, useMemo, useState } from 'react';
import type { StepRatio } from '@/lib/vanos/stepResult';
import { onTable } from '@/lib/vanos/earlier';
import {
    axesFor, nearestVanosCell, planChange, restorePlan, rowsToInput, snapshotTables, tablesFingerprint, withTables,
    type AxisInput, type ChangePlan, type CheckPoint, type TablesSnapshot, type VanosAxes, type VanosRow,
} from '@/lib/vanos/change';
import type { CamName } from '@/lib/vanos/vanosMaps';

export type { VanosRow };

/** Breakpoints a simulation puts the maps on, offered to the plan (owner, 2026-12-18: axes are written). */
export interface OfferedAxes { axes: AxisInput[]; label: string }

const BEFORE_KEY = 'tuner.vanos.beforeTest';
const HISTORY_KEY = 'tuner.vanos.history';
const HISTORY_MAX = 5;

export type RestoreTarget = 'beforeTest' | 'previous';

function load<T>(key: string, fallback: T): T {
    try {
        const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
        return raw ? (JSON.parse(raw) as T) : fallback;
    } catch { return fallback; }
}
function save(key: string, value: unknown) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
}

export function useVanosChange(source: ArrayBuffer | null) {
    const [rows, setRows] = useState<VanosRow[]>([]);
    const [armed, setArmedState] = useState(false);
    // The simulation's breakpoints, and whether the plan is on them. A row's cell is a row and column
    // of the axes it was added on, so changing the axes empties the plan rather than re-labelling it.
    const [offered, setOffered] = useState<OfferedAxes | null>(null);
    const [onOffered, setOnOffered] = useState(true);
    const active = useMemo<AxisInput[]>(() => (offered && onOffered ? offered.axes : []), [offered, onOffered]);
    const offerAxes = useCallback((o: OfferedAxes | null) => {
        setOffered(prev => {
            if (JSON.stringify(prev) === JSON.stringify(o)) return prev;
            setRows([]);
            setArmedState(false);
            return o;
        });
    }, []);
    const setOfferedAxesOn = useCallback((on: boolean) => {
        setOnOffered(on);
        setRows([]);
        setArmedState(false);
    }, []);
    /** The axes the plan's cells are on: the image's, or the simulation's when the plan uses them. */
    const axesOf = useCallback((cam: CamName): VanosAxes | null =>
        (source ? axesFor(new Uint8Array(source), cam, active) : null), [source, active]);
    const [restore, setRestore] = useState<{ target: RestoreTarget; plan: ChangePlan } | null>(null);
    const [beforeTest, setBeforeTest] = useState<TablesSnapshot | null>(() => load(BEFORE_KEY, null));
    const [history, setHistory] = useState<TablesSnapshot[]>(() => load(HISTORY_KEY, []));

    const plan = useMemo<ChangePlan | null>(() => {
        if (restore) return restore.plan;
        if (!source || rows.length === 0) return null;
        const img = new Uint8Array(source);
        const { input, refused } = rowsToInput(img, rows, active);
        const p = planChange(img, input);
        return { ...p, refused: [...refused, ...p.refused] };
    }, [source, rows, restore, active]);

    /** Armed only with a plan that refuses nothing and changes something. */
    const armable = !!plan && plan.refused.length === 0 && plan.cells.length > 0;
    const setArmed = useCallback((on: boolean) => setArmedState(on), []);
    const isArmed = armed && armable;

    const addFromStep = useCallback((step: StepRatio) => {
        if (!source || step.rpm === null || step.ro === null) return;
        const img = new Uint8Array(source);
        // A ratio is against the table it was measured on; on another one it would be applied twice.
        if (step.table && step.table !== tablesFingerprint(img)) return;
        const add: VanosRow[] = [];
        for (const cam of ['intake', 'exhaust'] as const) {
            const deg = cam === 'intake' ? step.intake : step.exhaust;
            if (deg === null) continue;
            const cell = nearestVanosCell(img, cam, step.rpm, step.ro, axesFor(img, cam, active));
            add.push({
                id: `${cam}:${cell.row}:${cell.col}`, cam, row: cell.row, col: cell.col, degKw: deg,
                ratio: step.ratio, why: `カム角を比べた段 ${step.n}（${Math.round(step.rpm)} rpm、RO ${step.ro.toFixed(1)} %）`,
            });
        }
        setRestore(null);
        setArmedState(false);
        setRows(prev => [...prev.filter(r => !add.some(a => a.id === r.id)), ...add]);
    }, [source, active]);

    const updateRow = useCallback((id: string, patch: Partial<Pick<VanosRow, 'degKw' | 'ratio' | 'why'>>) => {
        setArmedState(false);
        setRows(prev => prev.map(r => (r.id === id ? { ...r, ...patch } : r)));
    }, []);
    const removeRow = useCallback((id: string) => {
        setArmedState(false);
        setRows(prev => prev.filter(r => r.id !== id));
    }, []);

    /** A restore replaces the change as the plan, through the same build and the same check. */
    const planRestore = useCallback((target: RestoreTarget): string | null => {
        if (!source) return 'BIN が読まれていない';
        const snap = target === 'beforeTest' ? beforeTest : history[history.length - 1] ?? null;
        if (!snap) return target === 'beforeTest' ? '「試験の前」がまだ記録されていない' : '「一つ前」がまだ無い（VANOS の書き込みがまだ無い）';
        const cur = new Uint8Array(source);
        const tgt = withTables(cur, snap);
        if (!tgt) return '記録が壊れている（読み戻した表が記録の指紋と合わない）';
        const p = restorePlan(cur, tgt, target === 'beforeTest' ? '試験の前に戻す' : '一つ前に戻す');
        setArmedState(false);
        setRestore({ target, plan: p });
        return null;
    }, [source, beforeTest, history]);
    const cancelRestore = useCallback(() => { setArmedState(false); setRestore(null); }, []);

    /** Call after a write that carried the VANOS row, with the image the car held before it. */
    const recordWrite = useCallback((carBefore: ArrayBuffer, checkBefore?: CheckPoint[]) => {
        const snap = snapshotTables(new Uint8Array(carBefore), new Date().toISOString());
        if (!beforeTest) { setBeforeTest(snap); save(BEFORE_KEY, snap); }
        // The points this write asks to drive to go with "one before" (D12); a restore names none.
        const checkAt = !restore && plan?.checkAt.length ? (checkBefore ?? plan.checkAt) : undefined;
        const next = [...history, { ...snap, ...(checkAt ? { checkAt } : {}) }].slice(-HISTORY_MAX);
        setHistory(next);
        save(HISTORY_KEY, next);
        setArmedState(false);
        setRestore(null);
        setRows([]);
    }, [beforeTest, history, plan, restore]);

    /** Set "before the test" to the tables of the BIN loaded now, explicitly. */
    const markBeforeTest = useCallback(() => {
        if (!source) return;
        const snap = snapshotTables(new Uint8Array(source), new Date().toISOString());
        setBeforeTest(snap);
        save(BEFORE_KEY, snap);
    }, [source]);

    /**
     * The points the last VANOS write asked to drive to (D12), while the car still holds what it wrote:
     * the latest "one before" names them, and the tables now are not that entry's. Null otherwise.
     */
    const checkAfterWrite = useMemo(() => {
        const last = history[history.length - 1];
        if (!source || !last?.checkAt?.length) return null;
        if (tablesFingerprint(new Uint8Array(source)) === last.fingerprint) return null;
        return { at: last.at, points: last.checkAt };
    }, [source, history]);

    /** The steps measured on the table a plan is made on now: the ones CHANGE offers. */
    const usable = useCallback((steps: StepRatio[]) => (source ? onTable(steps, new Uint8Array(source)) : steps), [source]);

    return {
        usable,
        offered, onOffered: !!offered && onOffered, offerAxes, setOfferedAxesOn, axesOf,
        rows, addFromStep, updateRow, removeRow,
        plan, armable, armed: isArmed, setArmed,
        restore: restore?.target ?? null, planRestore, cancelRestore,
        beforeTest, history, recordWrite, markBeforeTest, checkAfterWrite,
    };
}

export type VanosChange = ReturnType<typeof useVanosChange>;
