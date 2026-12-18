'use client';

/**
 * Step 2 of the VANOS work, CHANGE (Motion design §3.6): the cells to write and whether they are on
 * the next write. Owned by the page, because the write path reads it — the tab only edits it.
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
import {
    nearestVanosCell, planChange, restorePlan, rowsToInput, snapshotTables, withTables,
    type ChangePlan, type TablesSnapshot, type VanosRow,
} from '@/lib/vanos/change';

export type { VanosRow };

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
    const [restore, setRestore] = useState<{ target: RestoreTarget; plan: ChangePlan } | null>(null);
    const [beforeTest, setBeforeTest] = useState<TablesSnapshot | null>(() => load(BEFORE_KEY, null));
    const [history, setHistory] = useState<TablesSnapshot[]>(() => load(HISTORY_KEY, []));

    const plan = useMemo<ChangePlan | null>(() => {
        if (restore) return restore.plan;
        if (!source || rows.length === 0) return null;
        const img = new Uint8Array(source);
        const { input, refused } = rowsToInput(img, rows);
        const p = planChange(img, input);
        return { ...p, refused: [...refused, ...p.refused] };
    }, [source, rows, restore]);

    /** Armed only with a plan that refuses nothing and changes something. */
    const armable = !!plan && plan.refused.length === 0 && plan.cells.length > 0;
    const setArmed = useCallback((on: boolean) => setArmedState(on), []);
    const isArmed = armed && armable;

    const addFromStep = useCallback((step: StepRatio) => {
        if (!source || step.rpm === null || step.ro === null) return;
        const img = new Uint8Array(source);
        const add: VanosRow[] = [];
        for (const cam of ['intake', 'exhaust'] as const) {
            const deg = cam === 'intake' ? step.intake : step.exhaust;
            if (deg === null) continue;
            const cell = nearestVanosCell(img, cam, step.rpm, step.ro);
            add.push({
                id: `${cam}:${cell.row}:${cell.col}`, cam, row: cell.row, col: cell.col, degKw: deg,
                ratio: step.ratio, why: `手順 1 の段 ${step.n}（${Math.round(step.rpm)} rpm、RO ${step.ro.toFixed(1)} %）`,
            });
        }
        setRestore(null);
        setArmedState(false);
        setRows(prev => [...prev.filter(r => !add.some(a => a.id === r.id)), ...add]);
    }, [source]);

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
    const recordWrite = useCallback((carBefore: ArrayBuffer) => {
        const snap = snapshotTables(new Uint8Array(carBefore), new Date().toISOString());
        if (!beforeTest) { setBeforeTest(snap); save(BEFORE_KEY, snap); }
        const next = [...history, snap].slice(-HISTORY_MAX);
        setHistory(next);
        save(HISTORY_KEY, next);
        setArmedState(false);
        setRestore(null);
        setRows([]);
    }, [beforeTest, history]);

    /** Set "before the test" to the tables of the BIN loaded now, explicitly. */
    const markBeforeTest = useCallback(() => {
        if (!source) return;
        const snap = snapshotTables(new Uint8Array(source), new Date().toISOString());
        setBeforeTest(snap);
        save(BEFORE_KEY, snap);
    }, [source]);

    return {
        rows, addFromStep, updateRow, removeRow,
        plan, armable, armed: isArmed, setArmed,
        restore: restore?.target ?? null, planRestore, cancelRestore,
        beforeTest, history, recordWrite, markBeforeTest,
    };
}

export type VanosChange = ReturnType<typeof useVanosChange>;
