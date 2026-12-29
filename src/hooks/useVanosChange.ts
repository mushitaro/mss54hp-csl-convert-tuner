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
 * localStorage per car, and alike on one person's devices (lib/own-devices) (`carKey`: the first session of the open session's chain).
 * They are whole tables, so on another car's BIN they would write that car's tables over this one's;
 * until 2026-12-21 they were one pair for the browser (independent review). "CSL 0401 reference" is
 * TUNER's own RESTORE VE, which does not hold the VANOS maps; the panel says so.
 *
 * What may become a row is `writeGate` (lib/vanos/writeGate.ts): the design's rule for a write. A
 * row is made from a step's result and is not edited by hand; a hand change of a VANOS cell is a
 * CALIBRATION edit, which goes through that tab's own checks.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { mapRoOf, type StepRatio } from '@/lib/vanos/stepResult';
import { onTable } from '@/lib/vanos/earlier';
import { onKeptArrived } from '@/lib/own-devices/kept';
import {
    axesFor, nearestVanosCell, planChange, restorePlan, rowsToInput, snapshotTables, tablesFingerprint, withTables,
    type AxisInput, type ChangePlan, type CheckPoint, type TablesSnapshot, type VanosAxes, type VanosRow,
} from '@/lib/vanos/change';
import { readVanosMap, type CamName } from '@/lib/vanos/vanosMaps';
import { mapPointOf, NOT_ON_MAP, writeList, type WriteCell } from '@/lib/vanos/writePick';
import { writeGate, type GateSim, type WriteGate } from '@/lib/vanos/writeGate';

export type { VanosRow };

/** Breakpoints a simulation puts the maps on, offered to the plan (owner, 2026-12-18: axes are written). */
export interface OfferedAxes { axes: AxisInput[]; label: string }

/** Per car: { [carKey]: { beforeTest, history } }. */
const RESTORE_KEY = 'tuner.vanos.restore.v2';
/** The pair kept for the whole browser until 2026-12-21. Not tied to a car, so not carried over:
 *  dropped at start (no VANOS write had been made on a car with them). */
const LEGACY_KEYS = ['tuner.vanos.beforeTest', 'tuner.vanos.history'];
const HISTORY_MAX = 5;

interface CarRestore { beforeTest: TablesSnapshot | null; history: TablesSnapshot[] }
const NO_RESTORE: CarRestore = { beforeTest: null, history: [] };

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

export function useVanosChange(source: ArrayBuffer | null, carKey: string | null = null) {
    const fp = useMemo(() => (source ? tablesFingerprint(new Uint8Array(source)) : null), [source]);
    // Rows are cells of the three tables they were made on. Once the car's tables are others (a
    // write, another session, another BIN) they are no plan: they are not shown and not written.
    const [allRows, setRows] = useState<VanosRow[]>([]);
    const rows = useMemo(() => allRows.filter(r => r.table === fp), [allRows, fp]);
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
    const [restoreState, setRestore] = useState<{ target: RestoreTarget; plan: ChangePlan; table: string | null; note: string | null } | null>(null);
    // A restore plan is for the tables it was planned from, like a row.
    const restore = restoreState && restoreState.table === fp ? restoreState : null;
    const [store, setStore] = useState<Record<string, CarRestore>>(() => load(RESTORE_KEY, {}));
    useEffect(() => {
        try { for (const k of LEGACY_KEYS) localStorage.removeItem(k); } catch { /* private mode */ }
    }, []);
    // Another device's writes to this car become the tables to go back to here too.
    useEffect(() => onKeptArrived(() => setStore(load(RESTORE_KEY, {}))), []);
    const mine = (carKey ? store[carKey] : null) ?? NO_RESTORE;
    const beforeTest = mine.beforeTest;
    const history = mine.history;
    const putMine = useCallback((next: CarRestore) => {
        if (!carKey) return;
        setStore(prev => {
            const all = { ...prev, [carKey]: next };
            save(RESTORE_KEY, all);
            return all;
        });
    }, [carKey]);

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

    /** What the write rule says about a step's result, for the screen and for `addFromStep`. */
    const gateOf = useCallback((step: StepRatio, all: readonly StepRatio[], sim: GateSim | null): WriteGate =>
        (fp ? writeGate(step, all, fp, sim) : { ok: false, why: 'BIN が読まれていない', ratio: null, runs: 0 }), [fp]);

    /** Add a step's result to the plan. Refused (and nothing changes) unless the write rule allows it. */
    const addFromStep = useCallback((step: StepRatio, all: readonly StepRatio[], sim: GateSim | null): WriteGate => {
        const gate = gateOf(step, all, sim);
        if (!source || !fp || !gate.ok || step.rpm === null || step.ro === null) return gate;
        const img = new Uint8Array(source);
        const add: VanosRow[] = [];
        for (const cam of ['intake', 'exhaust'] as const) {
            const deg = cam === 'intake' ? step.intake : step.exhaust;
            if (deg === null) continue;
            const on = axesFor(img, cam, active);
            // By the result's RO on the map: a part-load result of a simulation's cell is named by
            // the table's RO (opening.ts).
            const at = mapRoOf(step) ?? step.ro;
            const cell = nearestVanosCell(img, cam, step.rpm, at, on);
            // A result is an angle at the cell it was measured at: not put into a neighbouring column (writePick.ts).
            if (!mapPointOf(on, step.rpm, at)) return { ok: false, why: NOT_ON_MAP(cell.rpm, cell.ro), ratio: null, runs: gate.runs };
            add.push({
                id: `${cam}:${cell.row}:${cell.col}`, cam, row: cell.row, col: cell.col, degKw: deg, table: fp,
                ratio: gate.ratio, why: `カム角を比べたステップ ${step.n}（${Math.round(step.rpm)} rpm、RO ${step.ro.toFixed(1)} %、${gate.runs} 回の平均）`,
            });
        }
        setRestore(null);
        setArmedState(false);
        setRows(prev => [...prev.filter(r => r.table === fp && !add.some(a => a.id === r.id)), ...add]);
        return gate;
    }, [source, fp, active, gateOf]);

    /**
     * The test's cells as the next write takes them: one line per test cell and cam (writePick.ts).
     * DIFFERENCE shows this list and the assistant's tool reads it, so what is shown is what is written.
     */
    const writeCells = useCallback((all: readonly StepRatio[], sim: GateSim | null): WriteCell[] => {
        if (!source || !fp) return [];
        const img = new Uint8Array(source);
        const maps = { intake: readVanosMap(img, 'intake'), exhaust: readVanosMap(img, 'exhaust') };
        return writeList(
            onTable([...all], img).map(step => ({ step, gate: gateOf(step, all, sim) })),
            cam => axesFor(img, cam, active),
            // On axes the next write moves, the cell's own "now" is the rebuild's to say, not this map's.
            (cam, row, col) => (active.some(a => a.cam === cam) ? null : maps[cam]?.values[row]?.[col] ?? null),
        );
    }, [source, fp, active, gateOf]);

    /**
     * Makes the plan the list's cells of one cam, and nothing else: every `ok` cell goes in, rows of
     * the other cam and rows added before go out (two cams are not written together: each was
     * measured with the other on the car's map). Returns how many cells went in. The plan made
     * from them exists after the next render (`plan`, `armable`).
     */
    const takeWriteCells = useCallback((cells: readonly WriteCell[], cam: CamName): number => {
        if (!source || !fp) return 0;
        const add: VanosRow[] = cells.filter(c => c.ok && c.cam === cam && c.step && c.angle !== null && c.airPct !== null).map(c => ({
            id: `${cam}:${c.map.row}:${c.map.col}`, cam, row: c.map.row, col: c.map.col, degKw: c.angle!, table: fp,
            ratio: 1 + c.airPct! / 100, why: `カム角を比べたステップ ${c.step!.n}（${Math.round(c.rpm)} rpm、RO ${c.ro.toFixed(1)} %、${c.runs} 回の平均）`,
        }));
        setRestore(null);
        setArmedState(false);
        setRows(add);
        return add.length;
    }, [source, fp]);

    const removeRow = useCallback((id: string) => {
        setArmedState(false);
        setRows(prev => prev.filter(r => r.id !== id));
    }, []);

    /** A restore replaces the change as the plan, through the same build and the same check. */
    const planRestore = useCallback((target: RestoreTarget): string | null => {
        if (!source) return 'BIN が読まれていない';
        if (!carKey) return 'セッションが開かれていない（戻す先は、車ごとに残しています）';
        const snap = target === 'beforeTest' ? beforeTest : history[history.length - 1] ?? null;
        if (!snap) return target === 'beforeTest' ? 'この車の「試験の前」がまだ記録されていない' : 'この車の「一つ前」がまだ無い（VANOS の書き込みがまだ無い）';
        const cur = new Uint8Array(source);
        const tgt = withTables(cur, snap);
        if (!tgt) return '記録が壊れている（読み戻した表が記録のハッシュと合わない）';
        const p = restorePlan(cur, tgt, target === 'beforeTest' ? '試験の前に戻す' : '一つ前に戻す');
        // The three tables are written back whole. Whatever else was written into them since (a VE
        // correction of kf_rf_soll) goes back with them, and the person has to know before arming.
        const since = target === 'previous' && snap.after && snap.after !== fp
            ? 'この VANOS の書き込みのあとに、三つの表がもう一度変わっています（VE の補正など）。「一つ前」に戻すと、その変更も一緒に戻ります。'
            : target === 'beforeTest'
                ? '三つの表（吸気と排気の VANOS マップ、kf_rf_soll）を、まるごと「試験の前」に戻します。そのあとに VE の補正で kf_rf_soll に入れた変更も、一緒に戻ります。'
                : null;
        setArmedState(false);
        setRestore({ target, plan: p, table: fp, note: since });
        return null;
    }, [source, carKey, fp, beforeTest, history]);
    const cancelRestore = useCallback(() => { setArmedState(false); setRestore(null); }, []);

    /**
     * Call after a REAL write that carried the VANOS row, with the image the car held before it and
     * the image it holds now. Not after a PRACTICE write: nothing reached a car, and a rehearsal on
     * a demo BIN used to become "before the test" for the real car opened next.
     */
    const recordWrite = useCallback((carBefore: ArrayBuffer, carAfter: ArrayBuffer, checkBefore?: CheckPoint[]) => {
        const at = new Date().toISOString();
        const snap = snapshotTables(new Uint8Array(carBefore), at);
        // The points this write asks to drive to go with "one before" (D12); a restore names none.
        const checkAt = !restore && plan?.checkAt.length ? (checkBefore ?? plan.checkAt) : undefined;
        const entry: TablesSnapshot = { ...snap, after: tablesFingerprint(new Uint8Array(carAfter)), ...(checkAt ? { checkAt } : {}) };
        putMine({
            beforeTest: beforeTest ?? { ...snap, from: 'write' },
            history: [...history, entry].slice(-HISTORY_MAX),
        });
        setArmedState(false);
        setRestore(null);
        setRows([]);
    }, [beforeTest, history, plan, restore, putMine]);

    /** Set "before the test" to the tables of the BIN loaded now, explicitly. */
    const markBeforeTest = useCallback(() => {
        if (!source) return;
        putMine({ beforeTest: { ...snapshotTables(new Uint8Array(source), new Date().toISOString()), from: 'marked' }, history });
    }, [source, history, putMine]);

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
        rows, gateOf, addFromStep, removeRow, writeCells, takeWriteCells,
        plan, armable, armed: isArmed, setArmed,
        restore: restore?.target ?? null, restoreNote: restore?.note ?? null, planRestore, cancelRestore,
        /** Restore targets are kept per car: without an open session there are none. */
        hasCar: !!carKey,
        beforeTest, history, recordWrite, markBeforeTest, checkAfterWrite,
    };
}

export type VanosChange = ReturnType<typeof useVanosChange>;
