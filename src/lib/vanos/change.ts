/**
 * Step 2 of the VANOS work — CHANGE (Motion design §3.6; review answers 09 and 10): the two VANOS
 * maps and `kf_rf_soll` written together, as one build, checked cell by cell before anything is
 * sent.
 *
 * Three pieces, all pure:
 *
 *   planChange    the cells to write, each with its address, the byte before and after and why,
 *                 and what the build needs: CALIBRATION edits for the two VANOS maps (the path
 *                 `KF_EVAN1_SOLL` / `KF_AVAN1_SOLL` already have in TUNER) and a `kf_rf_soll` seed
 *                 for the ALPHA-N composition (D4). One plan, one row on the screen: arming it arms
 *                 both, so a person cannot write cams without the fuel that goes with them.
 *   checkBuild    after `buildImageReport`, before the device is touched: ① every planned cell holds
 *                 its planned bytes, ② nothing else in the three tables (values or breakpoints)
 *                 changed, ③ the BASE the plan was made on is still the BASE, ④ the CALIBRATION
 *                 apply skipped nothing. Any miss names the cell and refuses the write.
 *   restorePlan   the same three tables put back to a named image — "before the test" (the BASE
 *                 the VANOS work started from) or "one before" (the previous write). The CSL 0401
 *                 reference is TUNER's own RESTORE VE and does not hold the VANOS maps.
 *
 * Angles are live °KW, the DS2 / EVAN1_IST convention, which is the signed byte the map stores
 * (K_*_SOLL_OFFSET is 0 on this car). Not the display convention (intake 70 + x, exhaust 128 − x).
 */
import type { CalEdit } from '@/lib/calibration/edits';
import type { CalibrationApplyReport } from '@/lib/calibration/apply';
import type { VanosRfSeed } from '@/lib/ve-calculator/composeVeGrid';
import { VANOS_MAP_LAYOUT, type CamName } from './vanosMaps';
import { isStorable } from './camCommand';

export type ChangeTable = 'KF_EVAN1_SOLL' | 'KF_AVAN1_SOLL' | 'kf_rf_soll';

/** Catalog ids of the two VANOS maps (public/data/calibration-graph.json; `verify:vanos-change` pins them). */
export const VANOS_PARAM_IDS: Record<CamName, string> = { intake: 'p:018d0', exhaust: 'p:01bf6' };

export const RF_LAYOUT = { x: 0xD2FE, y: 0xD326, data: 0xD356, cols: 20, rows: 24 } as const;

interface TableGeom { name: ChangeTable; x: number; y: number; data: number; rows: number; cols: number; cell: 1 | 2; axisBytes: number }
export const CHANGE_TABLES: Record<ChangeTable, TableGeom> = {
    KF_EVAN1_SOLL: { name: 'KF_EVAN1_SOLL', ...pick(VANOS_MAP_LAYOUT.intake), rows: 16, cols: 16, cell: 1, axisBytes: 64 },
    KF_AVAN1_SOLL: { name: 'KF_AVAN1_SOLL', ...pick(VANOS_MAP_LAYOUT.exhaust), rows: 16, cols: 16, cell: 1, axisBytes: 64 },
    kf_rf_soll: { name: 'kf_rf_soll', x: RF_LAYOUT.x, y: RF_LAYOUT.y, data: RF_LAYOUT.data, rows: 24, cols: 20, cell: 2, axisBytes: 88 },
};
function pick(l: { x: number; y: number; data: number }) { return { x: l.x, y: l.y, data: l.data }; }

/** The bytes of one table's breakpoints and values, as one span (axes first). */
function tableSpans(g: TableGeom): { start: number; length: number }[] {
    return [
        { start: g.x, length: g.axisBytes },
        { start: g.data, length: g.rows * g.cols * g.cell },
    ];
}

export interface PlannedCell {
    table: ChangeTable;
    row: number;
    col: number;
    /** Byte address of the cell's first byte. */
    address: number;
    /** Raw as stored: signed byte for the VANOS maps, u16 for kf_rf_soll. */
    before: number;
    after: number;
    /** Where the value came from, in the screen's words (step 1 ratio, estimate v1 C2...). */
    why: string;
}

export interface ChangeInput {
    /** VANOS cells: live °KW to write. */
    vanos: { cam: CamName; row: number; col: number; degKw: number; why: string }[];
    /** kf_rf_soll cells: the ratio to multiply the BASE value by. */
    rf: { row: number; col: number; ratio: number; why: string }[];
}

export interface ChangePlan {
    /** sha256-free fingerprint of the three tables in the BASE the plan was made on (FNV-1a, hex). */
    baseTables: string;
    cells: PlannedCell[];
    /** For `buildImageReport`: `extras.calibrationEdits.edits` gets these. */
    edits: CalEdit[];
    /** For `buildImageReport`: `extras.vanosRfSeed`. Null when no kf_rf_soll cell is planned. */
    rfSeed: VanosRfSeed | null;
    /** Inputs refused, with why; a plan with any is not offered for writing. */
    refused: { what: string; why: string }[];
}

const s8 = (v: number) => (v > 127 ? v - 256 : v);
const u16 = (b: Uint8Array, a: number) => (b[a] << 8) | b[a + 1];

function fnv(bytes: Uint8Array, spans: { start: number; length: number }[]): string {
    let h = 0x811c9dc5;
    for (const s of spans) for (let i = s.start; i < s.start + s.length; i++) { h ^= bytes[i]; h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
}

/** The fingerprint of the three tables (breakpoints and values) in an image. */
export function tablesFingerprint(image: Uint8Array): string {
    return fnv(image, Object.values(CHANGE_TABLES).flatMap(tableSpans));
}

function readTableRaw(image: Uint8Array, g: TableGeom): number[] {
    const n = g.rows * g.cols;
    return Array.from({ length: n }, (_, i) => (g.cell === 1 ? s8(image[g.data + i]) : u16(image, g.data + 2 * i)));
}

/** kf_rf_soll as physical values (x/1000), rows × cols. */
export function readRfGrid(image: Uint8Array): number[][] {
    const g = CHANGE_TABLES.kf_rf_soll;
    const raw = readTableRaw(image, g);
    return Array.from({ length: g.rows }, (_, r) => raw.slice(r * g.cols, (r + 1) * g.cols).map(v => v / 1000));
}

function vanosEdit(cam: CamName, raw: number[], baseRaw: number[]): CalEdit {
    const g = CHANGE_TABLES[cam === 'intake' ? 'KF_EVAN1_SOLL' : 'KF_AVAN1_SOLL'];
    return {
        paramId: VANOS_PARAM_IDS[cam], name: g.name, address: g.data, bits: 8, signed: true,
        count: g.rows * g.cols, dims: { rows: g.rows, cols: g.cols }, raw, baseRaw,
    };
}

/** Build the plan against `base` (the image the write starts from, which is also the BASE). */
export function planChange(base: Uint8Array, input: ChangeInput): ChangePlan {
    const cells: PlannedCell[] = [];
    const refused: ChangePlan['refused'] = [];
    const edits: CalEdit[] = [];
    const seen = new Set<string>();

    for (const cam of ['intake', 'exhaust'] as const) {
        const g = CHANGE_TABLES[cam === 'intake' ? 'KF_EVAN1_SOLL' : 'KF_AVAN1_SOLL'];
        const baseRaw = readTableRaw(base, g);
        const raw = [...baseRaw];
        for (const c of input.vanos.filter(v => v.cam === cam)) {
            const key = `${g.name}:${c.row}:${c.col}`;
            const what = `${g.name}[${c.row}][${c.col}]`;
            if (seen.has(key)) { refused.push({ what, why: 'named twice' }); continue; }
            seen.add(key);
            if (c.row < 0 || c.row >= g.rows || c.col < 0 || c.col >= g.cols) { refused.push({ what, why: 'outside the map' }); continue; }
            const deg = Math.round(c.degKw);
            if (!Number.isFinite(c.degKw) || !isStorable(cam, deg)) { refused.push({ what, why: `${c.degKw}°KW is outside what the map can hold (${cam === 'intake' ? '0..60' : '0..45'})` }); continue; }
            const i = c.row * g.cols + c.col;
            if (raw[i] === deg) continue;
            raw[i] = deg;
            cells.push({ table: g.name, row: c.row, col: c.col, address: g.data + i, before: baseRaw[i], after: deg, why: c.why });
        }
        if (raw.some((v, i) => v !== baseRaw[i])) edits.push(vanosEdit(cam, raw, baseRaw));
    }

    const g = CHANGE_TABLES.kf_rf_soll;
    const grid = readRfGrid(base);
    const seedCells: VanosRfSeed['cells'] = [];
    for (const c of input.rf) {
        const what = `kf_rf_soll[${c.row}][${c.col}]`;
        const key = `kf_rf_soll:${c.row}:${c.col}`;
        if (seen.has(key)) { refused.push({ what, why: 'named twice' }); continue; }
        seen.add(key);
        if (c.row < 0 || c.row >= g.rows || c.col < 0 || c.col >= g.cols) { refused.push({ what, why: 'outside the table' }); continue; }
        if (!Number.isFinite(c.ratio) || c.ratio <= 0.5 || c.ratio >= 1.5) { refused.push({ what, why: `ratio ${c.ratio} is not a believable air change` }); continue; }
        const before = Math.round(grid[c.row][c.col] * 1000);
        const after = Math.round(grid[c.row][c.col] * c.ratio * 1000);
        if (after > 4000) { refused.push({ what, why: 'above what the table can hold (4.000)' }); continue; }
        if (after === before) continue;
        seedCells.push({ row: c.row, col: c.col, value: after / 1000 });
        cells.push({ table: 'kf_rf_soll', row: c.row, col: c.col, address: g.data + 2 * (c.row * g.cols + c.col), before, after, why: c.why });
    }

    return {
        baseTables: tablesFingerprint(base),
        cells,
        edits,
        rfSeed: seedCells.length ? { base: grid, cells: seedCells } : null,
        refused,
    };
}

export type CheckProblem =
    | { kind: 'notPlanned'; cell: PlannedCell; found: number }
    | { kind: 'unplannedChange'; table: ChangeTable; address: number; before: number; found: number }
    | { kind: 'baseMoved'; planned: string; now: string }
    | { kind: 'skipped'; name: string; reason: string };

export interface CheckResult { ok: boolean; problems: CheckProblem[] }

/**
 * Before the device is touched (review answer 09). `base` is the BASE as it is now; `built` is what
 * the write would send; `report` is `buildImageReport`'s.
 */
export function checkBuild(plan: ChangePlan, base: Uint8Array, built: Uint8Array, report: { calibration: CalibrationApplyReport | null }): CheckResult {
    const problems: CheckProblem[] = [];
    const now = tablesFingerprint(base);
    if (now !== plan.baseTables) problems.push({ kind: 'baseMoved', planned: plan.baseTables, now });
    for (const s of report.calibration?.skipped ?? []) problems.push({ kind: 'skipped', name: s.name, reason: s.reason });

    const planned = new Map(plan.cells.map(c => [c.address, c]));
    for (const c of plan.cells) {
        const found = c.table === 'kf_rf_soll' ? u16(built, c.address) : s8(built[c.address]);
        if (found !== c.after) problems.push({ kind: 'notPlanned', cell: c, found });
    }
    for (const g of Object.values(CHANGE_TABLES)) {
        for (const span of tableSpans(g)) {
            const valueSpan = span.start === g.data;
            for (let a = span.start; a < span.start + span.length; a += valueSpan ? g.cell : 1) {
                if (valueSpan && planned.has(a)) continue;
                const before = valueSpan && g.cell === 2 ? u16(base, a) : base[a];
                const found = valueSpan && g.cell === 2 ? u16(built, a) : built[a];
                if (before !== found) problems.push({ kind: 'unplannedChange', table: g.name, address: a, before, found });
            }
        }
    }
    return { ok: problems.length === 0, problems };
}

/**
 * The three tables put back to `target`'s bytes, as a plan of the same shape — so the restore goes
 * through the same build and the same check. `current` is the image the restore build starts from.
 */
export function restorePlan(current: Uint8Array, target: Uint8Array, why: string): ChangePlan {
    const input: ChangeInput = { vanos: [], rf: [] };
    const refused: ChangePlan['refused'] = [];
    for (const cam of ['intake', 'exhaust'] as const) {
        const g = CHANGE_TABLES[cam === 'intake' ? 'KF_EVAN1_SOLL' : 'KF_AVAN1_SOLL'];
        const now = readTableRaw(current, g);
        const want = readTableRaw(target, g);
        want.forEach((v, i) => { if (v !== now[i]) input.vanos.push({ cam, row: Math.floor(i / g.cols), col: i % g.cols, degKw: v, why }); });
    }
    const plan = planChange(current, input);
    // kf_rf_soll back to the target's exact bytes: a ratio would round, so the seed is built directly.
    const g = CHANGE_TABLES.kf_rf_soll;
    const now = readTableRaw(current, g);
    const want = readTableRaw(target, g);
    const grid = readRfGrid(current);
    const seed: VanosRfSeed['cells'] = [];
    want.forEach((v, i) => {
        if (v === now[i]) return;
        const row = Math.floor(i / g.cols);
        const col = i % g.cols;
        seed.push({ row, col, value: v / 1000 });
        plan.cells.push({ table: 'kf_rf_soll', row, col, address: g.data + 2 * i, before: now[i], after: v, why });
    });
    // Breakpoints are never written by this path; a target with different axes cannot be restored here.
    for (const t of Object.values(CHANGE_TABLES)) {
        const a = current.slice(t.x, t.x + t.axisBytes);
        const b = target.slice(t.x, t.x + t.axisBytes);
        if (a.some((v, i) => v !== b[i])) refused.push({ what: `${t.name} breakpoints`, why: 'the target image has different breakpoints; this path never writes axes' });
    }
    return { ...plan, rfSeed: seed.length ? { base: grid, cells: seed } : null, refused: [...plan.refused, ...refused] };
}

// ---------------------------------------------------------------------------------------------
// Which cells: the VANOS cell nearest a measured point, and the kf_rf_soll cells its change reaches.
// ---------------------------------------------------------------------------------------------

/** kf_rf_soll's axes as the image holds them: rpm, and RO % (u16 × 100 / 32768, like the VANOS maps). */
export function readRfAxes(image: Uint8Array): { rpm: number[]; ro: number[] } {
    const g = CHANGE_TABLES.kf_rf_soll;
    return {
        rpm: Array.from({ length: g.cols }, (_, i) => u16(image, g.x + 2 * i)),
        ro: Array.from({ length: g.rows }, (_, i) => (u16(image, g.y + 2 * i) * 100) / 32768),
    };
}

function readVanosAxes(image: Uint8Array, cam: CamName): { rpm: number[]; ro: number[] } {
    const g = CHANGE_TABLES[cam === 'intake' ? 'KF_EVAN1_SOLL' : 'KF_AVAN1_SOLL'];
    return {
        rpm: Array.from({ length: g.cols }, (_, i) => u16(image, g.x + 2 * i)),
        ro: Array.from({ length: g.rows }, (_, i) => (u16(image, g.y + 2 * i) * 100) / 32768),
    };
}

const nearest = (axis: number[], v: number) => axis.reduce((best, a, i) => (Math.abs(a - v) < Math.abs(axis[best] - v) ? i : best), 0);

/** The VANOS cell whose breakpoints are nearest to a measured (rpm, RO) — nearest, never interpolated. */
export function nearestVanosCell(image: Uint8Array, cam: CamName, rpm: number, ro: number): { row: number; col: number; rpm: number; ro: number } {
    const ax = readVanosAxes(image, cam);
    const col = nearest(ax.rpm, rpm);
    const row = nearest(ax.ro, ro);
    return { row, col, rpm: ax.rpm[col], ro: ax.ro[row] };
}

/**
 * The kf_rf_soll cells whose fill a changed VANOS cell reaches: the DME interpolates the cam target
 * between breakpoints, so a cell's change is felt everywhere strictly between its neighbouring
 * breakpoints (and beyond an axis end, where the lookup clamps). Both tables are indexed by rpm and
 * RO, so the reach is a rectangle in kf_rf_soll's own breakpoints.
 */
export function reachedRfCells(image: Uint8Array, cam: CamName, row: number, col: number): { row: number; col: number }[] {
    const v = readVanosAxes(image, cam);
    const rf = readRfAxes(image);
    const lo = (axis: number[], i: number) => (i === 0 ? -Infinity : axis[i - 1]);
    const hi = (axis: number[], i: number) => (i === axis.length - 1 ? Infinity : axis[i + 1]);
    const [r0, r1] = [lo(v.rpm, col), hi(v.rpm, col)];
    const [l0, l1] = [lo(v.ro, row), hi(v.ro, row)];
    const out: { row: number; col: number }[] = [];
    rf.ro.forEach((ro, r) => {
        if (!(ro > l0 && ro < l1)) return;
        rf.rpm.forEach((rpm, c) => { if (rpm > r0 && rpm < r1) out.push({ row: r, col: c }); });
    });
    return out;
}

// ---------------------------------------------------------------------------------------------
// Restore targets: the three tables' bytes kept small enough for localStorage (~1.6 KB).
// ---------------------------------------------------------------------------------------------

export interface TablesSnapshot {
    at: string;
    fingerprint: string;
    /** Every byte of the three tables' breakpoints and values, in CHANGE_TABLES order, as hex. */
    hex: string;
}

const allSpans = () => Object.values(CHANGE_TABLES).flatMap(tableSpans);

export function snapshotTables(image: Uint8Array, at: string): TablesSnapshot {
    let hex = '';
    for (const s of allSpans()) for (let i = s.start; i < s.start + s.length; i++) hex += image[i].toString(16).padStart(2, '0');
    return { at, fingerprint: tablesFingerprint(image), hex };
}

/** `current` with the three tables replaced by the snapshot's bytes — the target `restorePlan` takes. */
export function withTables(current: Uint8Array, snap: TablesSnapshot): Uint8Array | null {
    const out = current.slice();
    let k = 0;
    for (const s of allSpans()) {
        for (let i = s.start; i < s.start + s.length; i++, k += 2) {
            const b = parseInt(snap.hex.slice(k, k + 2), 16);
            if (Number.isNaN(b)) return null;
            out[i] = b;
        }
    }
    return k === snap.hex.length && tablesFingerprint(out) === snap.fingerprint ? out : null;
}

// ---------------------------------------------------------------------------------------------
// The CHANGE screen's rows, turned into a plan's input.
// ---------------------------------------------------------------------------------------------

export interface VanosRow {
    id: string;
    cam: CamName;
    row: number;
    col: number;
    degKw: number;
    /** The air ratio for the kf_rf_soll cells this cell reaches; null until there is one. */
    ratio: number | null;
    why: string;
}

/** The plan's input from the rows: each VANOS cell, and the kf_rf_soll cells it reaches at its ratio. */
export function rowsToInput(image: Uint8Array, rows: VanosRow[]): { input: ChangeInput; refused: ChangePlan['refused'] } {
    const refused: ChangePlan['refused'] = [];
    const rf = new Map<string, { row: number; col: number; ratio: number; why: string }>();
    for (const r of rows) {
        if (r.ratio === null) { refused.push({ what: `${r.cam} [${r.row}][${r.col}]`, why: '空気の比が無い（手順 1 の結果か、見積もりの比を入れる）' }); continue; }
        for (const c of reachedRfCells(image, r.cam, r.row, r.col)) {
            const key = `${c.row}:${c.col}`;
            const had = rf.get(key);
            if (had && Math.abs(had.ratio - r.ratio) > 1e-6) {
                refused.push({ what: `kf_rf_soll[${c.row}][${c.col}]`, why: `二つの VANOS のセルが違う比を言う（${had.ratio.toFixed(3)} と ${r.ratio.toFixed(3)}）` });
                continue;
            }
            rf.set(key, { ...c, ratio: r.ratio, why: r.why });
        }
    }
    return {
        input: { vanos: rows.map(r => ({ cam: r.cam, row: r.row, col: r.col, degKw: r.degKw, why: r.why })), rf: [...rf.values()] },
        refused,
    };
}

