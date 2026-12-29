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
 *   checkBuild    after `buildImageReport`, before the device is touched: ① every planned cell and
 *                 every planned breakpoint holds its planned bytes, ② nothing else in the three
 *                 tables (values or breakpoints) changed, ③ the BASE the plan was made on is still
 *                 the BASE, ④ the CALIBRATION apply skipped nothing. Any miss names the cell and
 *                 refuses the write.
 *   restorePlan   the same three tables put back to a named image — "before the test" (the BASE
 *                 the VANOS work started from) or "one before" (the previous write), breakpoints
 *                 included. The CSL 0401 reference is TUNER's own RESTORE VE and does not hold the
 *                 VANOS maps.
 *
 * Breakpoints (owner, 2026-12-18: 「軸を変えろってオーナーのおれが言ってるんだから変えろよ」). A VANOS
 * map's axes are written, but only WITH its values, as one table rebuilt on the new axes
 * (`rebuildOnAxes`): every cell is read off the car's map at its new breakpoints the way the DME
 * interpolates it, so a kept breakpoint keeps its column and only the region around a moved one
 * changes; then the angles of the plan go into the cells of the new axes. Moving a breakpoint alone
 * would silently re-label the values beside it, which is what the old rule ("axes are never written")
 * was protecting against; writing the two together removes that, and the check covers both.
 * The DME reads a map's breakpoints from the table itself (`Map_Interpolation_US_US_SB`, slave
 * 0x40C12: counts from the header, a search over the stored axis, clamped at the ends), so any
 * strictly ascending axis of the same length is looked up as written. kf_rf_soll's axes are not
 * rebuilt by this path yet.
 *
 * Angles are live °KW, the DS2 / EVAN1_IST convention, which is the signed byte the map stores
 * (K_*_SOLL_OFFSET is 0 on this car). Not the display convention (intake 70 + x, exhaust 128 − x).
 */
import type { CalEdit } from '@/lib/calibration/edits';
import type { CalibrationApplyReport } from '@/lib/calibration/apply';
import type { VanosRfSeed } from '@/lib/ve-calculator/composeVeGrid';
import { readVanosMap, roPct, vanosMapTarget, type CamName } from './vanosMaps';
import { ONE_OPENING, mapRoAt, readRoFactor } from './opening';
import { isStorable } from './camCommand';
import { addressOf, scalingOf } from '@/lib/material/addresses';

export type ChangeTable = 'KF_EVAN1_SOLL' | 'KF_AVAN1_SOLL' | 'kf_rf_soll';

/** Catalog ids of the two VANOS maps (public/data/calibration-graph.json; `verify:vanos-change` pins them). */
export const VANOS_PARAM_IDS: Readonly<Record<CamName, string>> = {
    get intake() { return paramId('KF_EVAN1_SOLL'); },
    get exhaust() { return paramId('KF_AVAN1_SOLL'); },
};
const paramId = (name: ChangeTable) => `p:${addressOf(name).toString(16).padStart(5, '0')}`;

export const RF_LAYOUT = { get x() { return addressOf('kf_rf_soll', 'x'); }, get y() { return addressOf('kf_rf_soll', 'y'); }, get data() { return addressOf('kf_rf_soll', 'z'); }, cols: 20, rows: 24 } as const;

interface TableGeom { name: ChangeTable; x: number; y: number; data: number; rows: number; cols: number; cell: 1 | 2; axisBytes: number }
export const CHANGE_TABLES: Record<ChangeTable, TableGeom> = {
    KF_EVAN1_SOLL: tableGeom('KF_EVAN1_SOLL', { rows: 16, cols: 16, cell: 1, axisBytes: 64 }),
    KF_AVAN1_SOLL: tableGeom('KF_AVAN1_SOLL', { rows: 16, cols: 16, cell: 1, axisBytes: 64 }),
    kf_rf_soll: tableGeom('kf_rf_soll', { rows: 24, cols: 20, cell: 2, axisBytes: 88 }),
};
function tableGeom(name: ChangeTable, shape: Pick<TableGeom, 'rows' | 'cols' | 'cell' | 'axisBytes'>): TableGeom {
    return {
        name, ...shape,
        get x() { return addressOf(name, 'x'); },
        get y() { return addressOf(name, 'y'); },
        get data() { return addressOf(name, 'z'); },
    };
}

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
    /** VANOS cells: live °KW to write. Row and column are on the map's axes AFTER `axes`. */
    vanos: { cam: CamName; row: number; col: number; degKw: number; why: string }[];
    /** kf_rf_soll cells: the ratio to multiply the BASE value by. */
    rf: { row: number; col: number; ratio: number; why: string }[];
    /** A VANOS map rebuilt on other breakpoints, raw u16 as stored (x rpm, y AQ_REL × 32768 / 100). */
    axes?: AxisInput[];
}

export interface AxisInput { cam: CamName; x?: number[]; y?: number[]; why: string }

/** A breakpoint run the plan writes, with the values of its table. */
export interface PlannedAxis {
    table: ChangeTable;
    axis: 'x' | 'y';
    address: number;
    before: number[];
    after: number[];
    why: string;
}

export interface ChangePlan {
    /** sha256-free fingerprint of the three tables in the BASE the plan was made on (FNV-1a, hex). */
    baseTables: string;
    cells: PlannedCell[];
    /** For `buildImageReport`: `extras.calibrationEdits.edits` gets these. */
    edits: CalEdit[];
    /** For `buildImageReport`: `extras.vanosRfSeed`. Null when no kf_rf_soll cell is planned. */
    rfSeed: VanosRfSeed | null;
    /** Breakpoint runs written with their table's values; empty when the axes stay as they are. */
    axes: PlannedAxis[];
    /**
     * Where rebuilding on new breakpoints alone moves what the DME commands (before any cell of the
     * plan): a breakpoint taken out turns two straight pieces into one, so between its neighbours the
     * target follows the new line. The largest move over every load, at each rpm where it is not
     * zero. kf_rf_soll is not changed for it: say it, do not hide it.
     */
    axisShift: { table: ChangeTable; rpm: number; maxDeg: number }[];
    /**
     * Where to drive after the write (D12, decided by the owner 2026-12-21): half-way from each
     * VANOS cell the plan changes to each neighbouring breakpoint. There the DME moves the cam by
     * half the change, and kf_rf_soll gives the fuel of a straight line between its own breakpoints:
     * both assume the air follows the cam evenly between breakpoints, which the car need not do. The
     * cell itself was measured; these points were not. The workflow simulation found λ 3–5 % off at
     * 3,500 rpm, between 3,100 and 4,000 (verify:vanos-workflow 7.4).
     */
    checkAt: CheckPoint[];
    /** Inputs refused, with why; a plan with any is not offered for writing. */
    refused: { what: string; why: string }[];
}

/**
 * A point to drive to after the write: rpm and opening, and the share of the cell's cam change the
 * DME gives there. `before`: the λ integrator there in the session that wrote, when it had driven it.
 */
/** A place between points of a VANOS map: `ro` is the map's RO (AQ_REL). */
export interface CheckPoint { rpm: number; ro: number; share: number; before?: number }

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

const rf = () => scalingOf('kf_rf_soll', 'z');

/** kf_rf_soll as physical values, rows × cols. */
export function readRfGrid(image: Uint8Array): number[][] {
    const g = CHANGE_TABLES.kf_rf_soll;
    const raw = readTableRaw(image, g);
    return Array.from({ length: g.rows }, (_, r) => raw.slice(r * g.cols, (r + 1) * g.cols).map(rf().toPhysical));
}

function readAxisRaw(image: Uint8Array, address: number, n: number): number[] {
    return Array.from({ length: n }, (_, i) => u16(image, address + 2 * i));
}

const ascending = (a: number[]) => a.every((v, i) => Number.isInteger(v) && v >= 0 && v <= 0xFFFF && (i === 0 || v > a[i - 1]));

/**
 * The map's cells on other breakpoints, live °KW (whole degrees, as stored): each read off the
 * map the image holds at its new (rpm, AQ_REL) the way the DME interpolates it — bilinear, clamped
 * at the axis ends. At a breakpoint the map already has, that is its cell exactly. Null when the
 * image's own axes are not a map (not strictly ascending).
 */
export function rebuildOnAxes(image: Uint8Array, cam: CamName, x: number[], y: number[]): number[] | null {
    const map = readVanosMap(image, cam);
    if (!map) return null;
    const g = CHANGE_TABLES[cam === 'intake' ? 'KF_EVAN1_SOLL' : 'KF_AVAN1_SOLL'];
    const out: number[] = [];
    for (let r = 0; r < g.rows; r++) {
        for (let c = 0; c < g.cols; c++) out.push(Math.round(vanosMapTarget(map, x[c], roPct(y[r]))));
    }
    return out;
}

/**
 * The DME's target before and after a rebuild, compared where either map has a breakpoint (both are
 * piecewise bilinear, so the largest difference sits on one of those): per rpm, the largest over
 * every load, in °KW, where it is at least 0.05.
 */
function shiftOf(base: Uint8Array, cam: CamName, x: number[], y: number[], rebuilt: number[]): { rpm: number; maxDeg: number }[] {
    const before = readVanosMap(base, cam);
    if (!before) return [];
    const after = {
        cam, rpm: x, load: y.map(roPct),
        values: Array.from({ length: y.length }, (_, r) => rebuilt.slice(r * x.length, (r + 1) * x.length)),
    };
    const rpms = [...new Set([...before.rpm, ...after.rpm])].sort((a, b) => a - b);
    const loads = [...new Set([...before.load, ...after.load])];
    const out: { rpm: number; maxDeg: number }[] = [];
    for (const rpm of rpms) {
        const maxDeg = Math.max(...loads.map(l => Math.abs(vanosMapTarget(after, rpm, l) - vanosMapTarget(before, rpm, l))));
        if (maxDeg >= 0.05) out.push({ rpm, maxDeg: Math.round(maxDeg * 10) / 10 });
    }
    return out;
}

function axisEdit(cam: CamName, axis: 'x' | 'y', raw: number[], baseRaw: number[]): CalEdit {
    const g = CHANGE_TABLES[cam === 'intake' ? 'KF_EVAN1_SOLL' : 'KF_AVAN1_SOLL'];
    return {
        paramId: VANOS_PARAM_IDS[cam], name: `${g.name} ${axis === 'x' ? 'rpm' : 'AQ_REL'} axis`,
        address: axis === 'x' ? g.x : g.y, bits: 16, signed: false, count: raw.length,
        dims: { rows: 1, cols: raw.length }, raw, baseRaw,
    };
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

    const axes: PlannedAxis[] = [];
    const axisShift: ChangePlan['axisShift'] = [];
    const checkAt: CheckPoint[] = [];
    for (const cam of ['intake', 'exhaust'] as const) {
        const g = CHANGE_TABLES[cam === 'intake' ? 'KF_EVAN1_SOLL' : 'KF_AVAN1_SOLL'];
        const baseRaw = readTableRaw(base, g);
        let raw = [...baseRaw];
        // Why each cell differs from the BASE when the axes move: the rebuild, unless a cell of the
        // plan sets it.
        const whyAt = new Map<number, string>();
        const ax = (input.axes ?? []).filter(a => a.cam === cam);
        if (ax.length > 1) refused.push({ what: `${g.name} axes`, why: 'named twice' });
        const a = ax[0];
        if (a) {
            const baseX = readAxisRaw(base, g.x, g.cols);
            const baseY = readAxisRaw(base, g.y, g.rows);
            const x = a.x ?? baseX;
            const y = a.y ?? baseY;
            const bad = (v: number[], n: number) => v.length !== n || !ascending(v);
            if (bad(x, g.cols) || bad(y, g.rows)) {
                refused.push({ what: `${g.name} axes`, why: `an axis must be ${g.cols} breakpoints, whole numbers, strictly ascending` });
                continue;
            }
            const rebuilt = rebuildOnAxes(base, cam, x, y);
            if (!rebuilt) { refused.push({ what: `${g.name} axes`, why: 'the map in the BIN has no ascending axes to read it from' }); continue; }
            const xMoved = x.some((v, i) => v !== baseX[i]);
            const yMoved = y.some((v, i) => v !== baseY[i]);
            if (xMoved) {
                axes.push({ table: g.name, axis: 'x', address: g.x, before: baseX, after: [...x], why: a.why });
                edits.push(axisEdit(cam, 'x', [...x], baseX));
            }
            if (yMoved) {
                axes.push({ table: g.name, axis: 'y', address: g.y, before: baseY, after: [...y], why: a.why });
                edits.push(axisEdit(cam, 'y', [...y], baseY));
            }
            if (xMoved || yMoved) {
                raw = rebuilt;
                const rebuildWhy = `軸を作り直した（${a.why}）`;
                raw.forEach((v, i) => { if (v !== baseRaw[i]) whyAt.set(i, rebuildWhy); });
                axisShift.push(...shiftOf(base, cam, x, y, rebuilt).map(s => ({ table: g.name, ...s })));
            }
        }
        for (const c of input.vanos.filter(v => v.cam === cam)) {
            const key = `${g.name}:${c.row}:${c.col}`;
            const what = `${g.name}[${c.row}][${c.col}]`;
            if (seen.has(key)) { refused.push({ what, why: 'named twice' }); continue; }
            seen.add(key);
            if (c.row < 0 || c.row >= g.rows || c.col < 0 || c.col >= g.cols) { refused.push({ what, why: 'outside the map' }); continue; }
            const deg = Math.round(c.degKw);
            if (!Number.isFinite(c.degKw) || !isStorable(cam, deg)) { refused.push({ what, why: `${c.degKw}°KW is outside what the map can hold (${cam === 'intake' ? '0..60' : '0..45'})` }); continue; }
            const i = c.row * g.cols + c.col;
            if (raw[i] !== deg) checkAt.push(...halfWay(base, g, a, c.row, c.col));
            raw[i] = deg;
            whyAt.set(i, c.why);
        }
        raw.forEach((v, i) => {
            if (v === baseRaw[i]) return;
            if (!isStorable(cam, v)) { refused.push({ what: `${g.name}[${Math.floor(i / g.cols)}][${i % g.cols}]`, why: `${v}°KW from the rebuild is outside what the map can hold` }); return; }
            cells.push({ table: g.name, row: Math.floor(i / g.cols), col: i % g.cols, address: g.data + i, before: baseRaw[i], after: v, why: whyAt.get(i) ?? '' });
        });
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
        const before = Math.round(rf().toRaw(grid[c.row][c.col]));
        const after = Math.round(rf().toRaw(grid[c.row][c.col] * c.ratio));
        if (after > 4000) { refused.push({ what, why: 'above what the table can hold (4.000)' }); continue; }
        if (after === before) continue;
        seedCells.push({ row: c.row, col: c.col, value: rf().toPhysical(after) });
        cells.push({ table: 'kf_rf_soll', row: c.row, col: c.col, address: g.data + 2 * (c.row * g.cols + c.col), before, after, why: c.why });
    }

    return {
        baseTables: tablesFingerprint(base),
        cells,
        edits,
        rfSeed: seedCells.length ? { base: grid, cells: seedCells } : null,
        axes,
        axisShift,
        checkAt: checkAt
            .filter((p, i) => checkAt.findIndex(q => Math.abs(q.rpm - p.rpm) < 1 && Math.abs(q.ro - p.ro) < 0.1) === i)
            .sort((a, b) => a.ro - b.ro || a.rpm - b.rpm),
        refused,
    };
}

/** The points half-way from a VANOS cell to each neighbouring breakpoint, on the axes the plan writes. */
function halfWay(base: Uint8Array, g: TableGeom, a: AxisInput | undefined, row: number, col: number): CheckPoint[] {
    const rpm = a?.x ?? readAxisRaw(base, g.x, g.cols);
    const ro = (a?.y ?? readAxisRaw(base, g.y, g.rows)).map(roPct);
    const out: CheckPoint[] = [];
    for (const n of [col - 1, col + 1]) if (n >= 0 && n < rpm.length) out.push({ rpm: Math.round((rpm[col] + rpm[n]) / 2), ro: Math.round(ro[row] * 10) / 10, share: 0.5 });
    for (const n of [row - 1, row + 1]) if (n >= 0 && n < ro.length) out.push({ rpm: rpm[col], ro: Math.round(((ro[row] + ro[n]) / 2) * 10) / 10, share: 0.5 });
    return out;
}

export type CheckProblem =
    | { kind: 'notPlanned'; cell: PlannedCell; found: number }
    | { kind: 'axisNotPlanned'; axis: PlannedAxis; found: number[] }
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
    // A planned breakpoint run is checked whole; its bytes are then not "outside the plan".
    const axisBytes = new Set<number>();
    for (const ax of plan.axes ?? []) {
        const found = readAxisRaw(built, ax.address, ax.after.length);
        if (found.some((v, i) => v !== ax.after[i])) problems.push({ kind: 'axisNotPlanned', axis: ax, found });
        for (let k = 0; k < ax.after.length * 2; k++) axisBytes.add(ax.address + k);
    }
    for (const g of Object.values(CHANGE_TABLES)) {
        for (const span of tableSpans(g)) {
            const valueSpan = span.start === g.data;
            for (let a = span.start; a < span.start + span.length; a += valueSpan ? g.cell : 1) {
                if (valueSpan && planned.has(a)) continue;
                if (!valueSpan && axisBytes.has(a)) continue;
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
    const input: ChangeInput = { vanos: [], rf: [], axes: [] };
    const refused: ChangePlan['refused'] = [];
    for (const cam of ['intake', 'exhaust'] as const) {
        const g = CHANGE_TABLES[cam === 'intake' ? 'KF_EVAN1_SOLL' : 'KF_AVAN1_SOLL'];
        // The target's breakpoints, written with its values: the rebuild on them first, then every
        // cell the target holds differently, so the table ends as the target's bytes exactly.
        const tx = readAxisRaw(target, g.x, g.cols);
        const ty = readAxisRaw(target, g.y, g.rows);
        const moved = tx.some((v, i) => v !== readAxisRaw(current, g.x, g.cols)[i])
            || ty.some((v, i) => v !== readAxisRaw(current, g.y, g.rows)[i]);
        const now = moved ? rebuildOnAxes(current, cam, tx, ty) : readTableRaw(current, g);
        if (!now) { refused.push({ what: `${g.name} breakpoints`, why: 'the map in the BIN has no ascending axes to read it from' }); continue; }
        if (moved) input.axes!.push({ cam, x: tx, y: ty, why });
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
        seed.push({ row, col, value: rf().toPhysical(v) });
        plan.cells.push({ table: 'kf_rf_soll', row, col, address: g.data + 2 * i, before: now[i], after: v, why });
    });
    // kf_rf_soll's breakpoints are not rebuilt by this path; a target with other ones is refused whole.
    {
        const t = CHANGE_TABLES.kf_rf_soll;
        const a = current.slice(t.x, t.x + t.axisBytes);
        const b = target.slice(t.x, t.x + t.axisBytes);
        if (a.some((v, i) => v !== b[i])) refused.push({ what: `${t.name} breakpoints`, why: 'the target image has other kf_rf_soll breakpoints; this path rebuilds only the VANOS maps\' axes' });
    }
    return { ...plan, rfSeed: seed.length ? { base: grid, cells: seed } : null, checkAt: [], refused: [...plan.refused, ...refused] };
}

// ---------------------------------------------------------------------------------------------
// Which cells: the VANOS cell nearest a measured point, and the kf_rf_soll cells its change reaches.
// ---------------------------------------------------------------------------------------------

/** kf_rf_soll's axes as the image holds them: rpm, and RO % (u16 × 100 / 32768, like the VANOS maps). */
export function readRfAxes(image: Uint8Array): { rpm: number[]; ro: number[] } {
    const g = CHANGE_TABLES.kf_rf_soll;
    return {
        rpm: Array.from({ length: g.cols }, (_, i) => u16(image, g.x + 2 * i)),
        ro: Array.from({ length: g.rows }, (_, i) => roPct(u16(image, g.y + 2 * i))),
    };
}

/** A VANOS map's axes as the next write will hold them: the image's, or the plan's rebuild. */
export interface VanosAxes { rpm: number[]; ro: number[] }

export function readVanosAxes(image: Uint8Array, cam: CamName): VanosAxes {
    const g = CHANGE_TABLES[cam === 'intake' ? 'KF_EVAN1_SOLL' : 'KF_AVAN1_SOLL'];
    return {
        rpm: Array.from({ length: g.cols }, (_, i) => u16(image, g.x + 2 * i)),
        ro: Array.from({ length: g.rows }, (_, i) => roPct(u16(image, g.y + 2 * i))),
    };
}

const nearest = (axis: number[], v: number) => axis.reduce((best, a, i) => (Math.abs(a - v) < Math.abs(axis[best] - v) ? i : best), 0);

/** The VANOS cell whose breakpoints are nearest to a measured (rpm, RO) — nearest, never interpolated. */
export function nearestVanosCell(image: Uint8Array, cam: CamName, rpm: number, ro: number, on?: VanosAxes): { row: number; col: number; rpm: number; ro: number } {
    const ax = on ?? readVanosAxes(image, cam);
    const col = nearest(ax.rpm, rpm);
    const row = nearest(ax.ro, ro);
    return { row, col, rpm: ax.rpm[col], ro: ax.ro[row] };
}

/**
 * The kf_rf_soll cells whose fill a changed VANOS cell reaches: the DME interpolates the cam target
 * between breakpoints, so a cell's change is felt everywhere strictly between its neighbouring
 * breakpoints (and beyond an axis end, where the lookup clamps). The VANOS map is read with AQ_REL
 * and kf_rf_soll with aq_rel_rf (opening.ts), so each kf_rf_soll cell is asked where it sits on the
 * map's RO: its row times the car's factor at its rpm. From 2,400 rpm up that is the row itself;
 * below, the reach is the rows above the ones with the same number (until 2026-12-27 the two were
 * read as one, and a write below 2,400 rpm corrected the row under the one the cam change reaches).
 *
 * `weight` is how much of the cell's change the DME's interpolation gives the cam at that
 * kf_rf_soll cell's point: 1 on the VANOS breakpoint, falling straight to 0 at the neighbouring
 * ones (the bilinear "tent" of that one cell), 1 beyond an axis end.
 */
export function reachedRfCells(image: Uint8Array, cam: CamName, row: number, col: number, on?: VanosAxes): { row: number; col: number; weight: number }[] {
    const v = on ?? readVanosAxes(image, cam);
    const rf = readRfAxes(image);
    const lo = (axis: number[], i: number) => (i === 0 ? -Infinity : axis[i - 1]);
    const hi = (axis: number[], i: number) => (i === axis.length - 1 ? Infinity : axis[i + 1]);
    const [r0, r1] = [lo(v.rpm, col), hi(v.rpm, col)];
    const [l0, l1] = [lo(v.ro, row), hi(v.ro, row)];
    const tent = (x: number, a: number, at: number, b: number) =>
        (x <= at ? (a === -Infinity ? 1 : (x - a) / (at - a)) : (b === Infinity ? 1 : (b - x) / (b - at)));
    const f = readRoFactor(image) ?? ONE_OPENING;
    const out: { row: number; col: number; weight: number }[] = [];
    rf.ro.forEach((ro, r) => {
        rf.rpm.forEach((rpm, c) => {
            const at = mapRoAt(f, rpm, ro);
            if (at > l0 && at < l1 && rpm > r0 && rpm < r1) out.push({ row: r, col: c, weight: tent(rpm, r0, v.rpm[col], r1) * tent(at, l0, v.ro[row], l1) });
        });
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
    /** In "one before" only: the points the write that replaced these tables asked to drive to (`ChangePlan.checkAt`). */
    checkAt?: CheckPoint[];
    /** In "one before" only: the fingerprint of the three tables that write left in the car. When
     *  the car's tables are no longer these, something else was written since (a VE correction). */
    after?: string;
    /** "Before the test" only: taken at the first VANOS write, or chosen by hand from the loaded BIN. */
    from?: 'write' | 'marked';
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
    /** The three tables the row was made on (`tablesFingerprint`): on any other image the row is not a plan. */
    table?: string;
}

/**
 * The plan's input from the rows: each VANOS cell, and the kf_rf_soll cells it reaches.
 *
 * The measured ratio is the air at the VANOS breakpoint, where the cam moves by the whole change. A
 * kf_rf_soll cell between breakpoints sees only `weight` of that change (the DME interpolates the cam
 * target), so it takes that share of the ratio. Giving every reached cell the whole ratio left the
 * fuel 7 % off half-way to the next breakpoint (workflow simulation, verify:vanos-workflow 7.4).
 *
 * Several cells of ONE cam written together reach the kf_rf_soll cells between them from both
 * sides, each with its own share: the shares are added, ratio = 1 + Σ weight × (ratio − 1), which is
 * the DME's own interpolation of the cam target (the weights of neighbouring breakpoints sum to at
 * most 1). Until 2026-12-23 two rows reaching one cell with different ratios were refused; measured
 * ratios are never equal, so no two neighbouring cells could be written in one go.
 *
 * Intake and exhaust reaching the same kf_rf_soll cell is different: each ratio was measured with
 * the other cam on the car's map, and nothing measured the two changes together. That is refused,
 * unless both rows come from one measurement that moved both cams (one ratio for the pair).
 */
export function rowsToInput(image: Uint8Array, rows: VanosRow[], axes: AxisInput[] = []): { input: ChangeInput; refused: ChangePlan['refused'] } {
    const refused: ChangePlan['refused'] = [];
    interface Share { sum: number; weight: number; ratios: number[] }
    const rf = new Map<string, { row: number; col: number; why: string; by: Partial<Record<CamName, Share>> }>();
    for (const r of rows) {
        if (r.ratio === null) { refused.push({ what: `${r.cam} [${r.row}][${r.col}]`, why: '空気量の比が無い（カム角を指令して比べた結果か、シミュレーションの比を入れる）' }); continue; }
        for (const c of reachedRfCells(image, r.cam, r.row, r.col, axesFor(image, r.cam, axes))) {
            const key = `${c.row}:${c.col}`;
            const cell = rf.get(key) ?? { row: c.row, col: c.col, why: r.why, by: {} };
            const s = cell.by[r.cam] ?? { sum: 0, weight: 0, ratios: [] };
            s.sum += c.weight * (r.ratio - 1); s.weight = Math.max(s.weight, c.weight); s.ratios.push(r.ratio);
            cell.by[r.cam] = s;
            rf.set(key, cell);
        }
    }
    const out: { row: number; col: number; ratio: number; why: string }[] = [];
    for (const c of rf.values()) {
        const i = c.by.intake, e = c.by.exhaust;
        if (i && e) {
            const all = [...i.ratios, ...e.ratios];
            if (all.some(v => Math.abs(v - all[0]) > 1e-6)) {
                refused.push({ what: `kf_rf_soll[${c.row}][${c.col}]`, why: '吸気と排気の両方の変更が届くセルです。別々に測った二つの結果は足し合わせられないので、片方のカムを書き込んでから、もう片方を測定し直してください' });
                continue;
            }
            // One measurement moved both cams: its one ratio, at the larger share.
            out.push({ row: c.row, col: c.col, ratio: 1 + (all[0] - 1) * Math.max(i.weight, e.weight), why: c.why });
            continue;
        }
        out.push({ row: c.row, col: c.col, ratio: 1 + (i ?? e)!.sum, why: c.why });
    }
    return {
        input: {
            vanos: rows.map(r => ({ cam: r.cam, row: r.row, col: r.col, degKw: r.degKw, why: r.why })),
            rf: out,
            ...(axes.length ? { axes } : {}),
        },
        refused,
    };
}

/** The axes a cam's cells are on in the next write: the rebuild's when one is planned, else the image's. */
export function axesFor(image: Uint8Array, cam: CamName, axes: AxisInput[] = []): VanosAxes {
    const own = readVanosAxes(image, cam);
    const a = axes.find(x => x.cam === cam);
    if (!a) return own;
    return { rpm: a.x ?? own.rpm, ro: a.y ? a.y.map(roPct) : own.ro };
}

