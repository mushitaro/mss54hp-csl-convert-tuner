import type { AfterWrite } from '@/lib/vanos/afterWrite';
import type { Cam } from '@/lib/vanos/camCommand';
import { readRfAxes, readRfGrid, readVanosAxes, type ChangePlan, type ChangeTable, type VanosAxes } from '@/lib/vanos/change';
import { degKwToDisplay, displayToDegKw } from '@/lib/vanos/estimate';
import { TEST_MATCH, type TestCell, type TestSource, type VanosEstimateV2 } from '@/lib/vanos/estimateV2';
import type { SessionEstimate } from '@/lib/vanos/notebookEstimate';
import { openingsOf, type RoFactor } from '@/lib/vanos/opening';
import type { StepRatio } from '@/lib/vanos/stepResult';
import { banksAgree, WRITE_GATE, type WriteGate } from '@/lib/vanos/writeGate';
import { WRITE_PICK, type WriteCell } from '@/lib/vanos/writePick';
import { readVanosMap, roPct, vanosMapTarget } from '@/lib/vanos/vanosMaps';
import { expectedAt, isFullLoad, sameCell } from './fieldTestCells';
import { scalingOf } from '@/lib/material/addresses';

/** What DIFFERENCE counts and compares: one cell's runs, the write in numbers, the car after a
 *  write, and two versions of the simulation. Pure. */

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

// ---- the measured cells --------------------------------------------------------------------------

/** Why a measured cell is not written, as one word the screen has a sentence for. */
export type WhyNot = 'runs' | 'noGain' | 'simulation' | 'spread' | 'banks' | 'offMap' | 'fullLoad' | 'oldTable';
export const WHY_NOT: readonly WhyNot[] = ['runs', 'noGain', 'simulation', 'spread', 'banks', 'offMap', 'fullLoad', 'oldTable'];

export interface ResultCell {
    cell: TestCell;
    cam: Cam;
    rpm: number;
    ro: number;
    /** The measured angle that is written, or with `why` the farthest one measured; as the screen shows it. */
    angle: number;
    airPct: number | null;
    why: WhyNot | null;
}

const pct = (ratio: number) => (ratio - 1) * 100;

/** A step's own runs, %: a visit each for part load, the step itself otherwise. */
const runsOfStep = (s: StepRatio): number[] => (s.pass ? s.pass.visits.map(v => pct(v.ratio)) : s.ratio === null ? [] : [pct(s.ratio)]);

/** The test's cells: a simulation file's, with the driven ones (useVanosTabs `test`). */
type Cells = Pick<TestSource, 'test' | 'roFactor'>;

/** Whether a test cell stands at a place of its cam's map. The cell is named by the file's RO or by
 *  the map's; the place is on the map's (opening.ts). */
const atMapPlace = (est: Cells, cell: TestCell, p: { rpm: number; ro: number }) => Math.abs(cell.rpm - p.rpm) <= 1
    && (isFullLoad(cell.ro) ? isFullLoad(p.ro) : Math.abs(openingsOf(est.roFactor, cell).mapRo - p.ro) <= 0.1);

/** The steps of a test cell: only its cam commanded, counted for this cell or held nearest to it. */
function stepsOf(est: Cells, steps: readonly StepRatio[], cell: TestCell): StepRatio[] {
    const other: Cam = cell.cam === 'intake' ? 'exhaust' : 'intake';
    const full = isFullLoad(cell.ro);
    // A held step carries the opening as logged, so it is matched on the map's RO.
    const own = openingsOf(est.roFactor, cell).mapRo;
    const nearest = (rpm: number) => !est.test.cells.some(c => c.cam === cell.cam && isFullLoad(c.ro) === full
        && Math.abs(c.ro - cell.ro) <= 0.1 && Math.abs(c.rpm - rpm) < Math.abs(cell.rpm - rpm));
    return steps.filter(s => {
        if (s[cell.cam] === null || s[other] !== null) return false;
        if (s.pass) return s.pass.cam === cell.cam && sameCell(s.pass.cell, cell);
        if (s.rpm === null || s.ro === null || Math.abs(s.rpm - cell.rpm) > TEST_MATCH.rpm || !nearest(s.rpm)) return false;
        return full ? isFullLoad(s.ro) : Math.abs(s.ro - own) <= TEST_MATCH.ro;
    });
}

function whyNot(cell: TestCell, step: StepRatio, gate: WriteGate): WhyNot {
    if (step.pull || isFullLoad(cell.ro)) return 'fullLoad';
    // The write rule lets it in and the list still does not take it: no gain, or no point of the map.
    if (gate.ok) return pct(gate.ratio ?? 1) < WRITE_PICK.minAirPct ? 'noGain' : 'offMap';
    if (step.ratio === null) return 'runs';
    if (gate.runs === 0) return 'oldTable';
    if (gate.runs < WRITE_GATE.minRuns) return 'runs';
    const banks = step.pass ? step.pass.visits.map(v => banksAgree({ bankRatios: v.bankRatios })) : [banksAgree(step)];
    if (banks.some(b => b !== true)) return 'banks';
    const kw = step[cell.cam]!;
    const expected = cell.steps.some(s => s.expected && Math.abs(displayToDegKw(cell.cam, s.angle_display) - kw) <= TEST_MATCH.angleDeg);
    return expected ? 'simulation' : 'spread';
}

/**
 * Every test cell with something measured, as the map shows it. Which ones are written, and at which
 * angle, is `list`'s to say (lib/vanos/writePick.ts: the write is made from it and the assistant
 * reads it); this only adds why the others are not, by kind, and the cells the list does not hold.
 */
export function resultCells(est: Cells, steps: readonly StepRatio[], list: readonly WriteCell[], gateOf: (s: StepRatio) => WriteGate): ResultCell[] {
    return est.test.cells.flatMap((cell): ResultCell[] => {
        const base = { cell, cam: cell.cam, rpm: cell.rpm, ro: cell.ro };
        const go = list.find(c => c.ok && c.cam === cell.cam && sameCell(c, cell));
        if (go && go.angle !== null) return [{ ...base, angle: degKwToDisplay(cell.cam, go.angle), airPct: go.airPct, why: null }];
        const all = stepsOf(est, steps, cell).map((step): ResultCell => {
            const gate = gateOf(step);
            return {
                ...base, angle: degKwToDisplay(cell.cam, step[cell.cam]!),
                airPct: gate.ratio === null ? mean(runsOfStep(step)) : pct(gate.ratio), why: whyNot(cell, step, gate),
            };
        });
        // One angle would do and only the map has no point there: that is the reason to give.
        const off = all.find(c => c.why === 'offMap');
        const far = (c: ResultCell) => Math.abs(c.angle - cell.car_angles[cell.cam]);
        return off ? [off] : all.length ? [all.reduce((a, b) => (far(b) > far(a) ? b : a))] : [];
    });
}

// ---- one cell ----------------------------------------------------------------------------------

export interface AngleRow {
    /** Change from the car's angle, degrees; null for the car's own. */
    change: number | null;
    sim: { lo: number; hi: number } | null;
    pct: number | null;
    /** Standard deviation of the runs, points; null below two. */
    sd: number | null;
    runs: number;
}

/** Each angle of a cell's test: what was simulated, what was measured, and how often. */
export function angleRows(est: Cells, cell: TestCell, steps: readonly StepRatio[]): AngleRow[] {
    const mine = stepsOf(est, steps, cell);
    const base = Math.max(0, ...mine.map(s => (s.pass ? s.pass.baseVisits : s.baseN > 0 ? 1 : 0)));
    const car = cell.car_angles[cell.cam];
    const tests = [...cell.steps, ...(cell.tried ?? [])].filter(s => s.role === 'test').map((s): AngleRow => {
        const kw = displayToDegKw(cell.cam, s.angle_display);
        const runs = mine.filter(m => Math.abs(m[cell.cam]! - kw) <= TEST_MATCH.angleDeg).flatMap(runsOfStep);
        const m = mean(runs);
        return {
            change: s.angle_display - car,
            sim: s.expected ? { lo: s.expected.min_pct, hi: s.expected.max_pct } : null,
            pct: m, runs: runs.length,
            sd: m === null || runs.length < 2 ? null : Math.sqrt(runs.reduce((a, v) => a + (v - m) ** 2, 0) / (runs.length - 1)),
        };
    });
    return [{ change: null, sim: null, pct: null, sd: null, runs: base }, ...tests];
}

// ---- the write ---------------------------------------------------------------------------------

export type ChangeChoice = Cam | 'alphaN';
const TABLE_OF: Record<ChangeChoice, ChangeTable> = { intake: 'KF_EVAN1_SOLL', exhaust: 'KF_AVAN1_SOLL', alphaN: 'kf_rf_soll' };

export interface ChangedCell { row: number; col: number; before: number; after: number; delta: number }
/** One table of a write: its own breakpoints, and every cell that ends with another value. */
export interface TableChange {
    rpm: number[];
    ro: number[];
    cells: ChangedCell[];
    /** Breakpoints the write takes out and puts in, as shown. */
    axis: { kind: 'rpm' | 'ro'; out: number[]; in: number[] }[];
}

/**
 * What a plan does to one table, on the axes it leaves the table with. A cam's cell is compared with
 * the angle the DME commands there today, so a map rebuilt on other breakpoints counts only the
 * places whose angle really changes. ALPHA-N is in %.
 */
export function tableChange(plan: ChangePlan, image: Uint8Array, choice: ChangeChoice, axes: VanosAxes | null): TableChange {
    const table = TABLE_OF[choice];
    const own = plan.cells.filter(c => c.table === table);
    if (choice === 'alphaN') {
        const { rpm, ro } = readRfAxes(image);
        const { toPhysical } = scalingOf('kf_rf_soll', 'z');
        return { rpm, ro, axis: [], cells: own.map(c => ({ row: c.row, col: c.col, before: toPhysical(c.before), after: toPhysical(c.after), delta: c.before ? (c.after / c.before - 1) * 100 : 0 })) };
    }
    const on = axisOf(plan, table, axes ?? readVanosAxes(image, choice));
    const map = readVanosMap(image, choice);
    const cells = own.flatMap(c => {
        const before = degKwToDisplay(choice, map ? vanosMapTarget(map, on.rpm[c.col], on.ro[c.row]) : c.before);
        const after = degKwToDisplay(choice, c.after);
        return Math.abs(after - before) < 0.75 ? [] : [{ row: c.row, col: c.col, before, after, delta: after - before }];
    });
    const shown = { x: (v: number) => v, y: (v: number) => Math.round(roPct(v) * 10) / 10 };
    const axis = plan.axes.filter(a => a.table === table).map(a => {
        const was = a.before.map(shown[a.axis]), is = a.after.map(shown[a.axis]);
        return { kind: a.axis === 'x' ? 'rpm' as const : 'ro' as const, out: was.filter(v => !is.includes(v)), in: is.filter(v => !was.includes(v)) };
    });
    return { ...on, cells, axis };
}

/** A restore writes the breakpoints it goes back to; a change is already on the plan's. */
function axisOf(plan: ChangePlan, table: ChangeTable, now: VanosAxes): VanosAxes {
    const x = plan.axes.find(a => a.table === table && a.axis === 'x');
    const y = plan.axes.find(a => a.table === table && a.axis === 'y');
    return { rpm: x ? x.after : now.rpm, ro: y ? y.after.map(roPct) : now.ro };
}

/** The block of a table that holds every changed cell, so a 24 × 20 table is read as what changes. */
export function blockOf(t: TableChange): { rows: number[]; cols: number[] } {
    if (!t.cells.length) return { rows: [], cols: [] };
    const span = (xs: number[], n: number) => { const a = Math.max(0, Math.min(...xs) - 1), b = Math.min(n - 1, Math.max(...xs) + 1); return Array.from({ length: b - a + 1 }, (_, i) => a + i); };
    return { rows: span(t.cells.map(c => c.row), t.ro.length), cols: span(t.cells.map(c => c.col), t.rpm.length) };
}

// ---- after a write -----------------------------------------------------------------------------

export interface AfterView {
    /** The written cells the drive after the write gave a value. */
    cells: { cam: Cam; rpm: number; ro: number; airPct: number }[];
    meanPct: number;
    simPct: number | null;
}

/** The simulation's air change when a cam goes from one angle to another at a cell, %. Its test steps
 *  are against the car's own angle; between two of them the line, outside them nothing. */
export function simChange(est: Cells, cam: Cam, rpm: number, ro: number, fromKw: number, toKw: number): number | null {
    // (rpm, ro) is a written point of the cam's map.
    const cell = est.test.cells.find(c => c.cam === cam && atMapPlace(est, c, { rpm, ro }));
    if (!cell) return null;
    const line = [{ at: cell.car_angles[cam], pct: 0 }, ...cell.steps.flatMap(s => (s.role === 'test' && s.expected ? [{ at: s.angle_display, pct: (s.expected.min_pct + s.expected.max_pct) / 2 }] : []))]
        .sort((a, b) => a.at - b.at);
    const read = (kw: number) => {
        const v = degKwToDisplay(cam, kw), end = line.length - 1;
        if (v < line[0].at - 1 || v > line[end].at + 1) return null;
        const i = Math.min(Math.max(line.findIndex(p => p.at >= v), 1), end);
        if (end === 0) return line[0].pct;
        const a = line[i - 1], b = line[i];
        return b.at === a.at ? a.pct : a.pct + Math.min(1, Math.max(0, (v - a.at) / (b.at - a.at))) * (b.pct - a.pct);
    };
    const from = read(fromKw), to = read(toKw);
    return from === null || to === null ? null : ((1 + to / 100) / (1 + from / 100) - 1) * 100;
}

/** afterWrite.ts's result as the screen shows it; null while the drive reached none of the cells. */
export function afterView(est: Cells, r: AfterWrite): AfterView | null {
    const cells = r.cells.flatMap(c => {
        if (c.airPct === null) return [];
        // The map's breakpoint (RO 10.9985) under the simulation's name for it (RO 11).
        const at = est.test.cells.find(x => x.cam === c.cam && atMapPlace(est, x, c)) ?? c;
        return [{ cam: c.cam, rpm: at.rpm, ro: at.ro, airPct: c.airPct }];
    });
    return cells.length ? { cells, meanPct: r.meanAirPct ?? mean(cells.map(c => c.airPct))!, simPct: r.meanSimPct } : null;
}

// ---- two versions of the simulation --------------------------------------------------------------

/** The cells a new version shows another number for, or did not have. */
export function changedCells(now: VanosEstimateV2, was: VanosEstimateV2): TestCell[] {
    const r = (c: TestCell) => { const e = expectedAt(c); return e ? Math.round(e.mid) : null; };
    return now.test.cells.filter(c => {
        const old = was.test.cells.find(o => o.cam === c.cam && sameCell(o, c));
        return !old || r(old) !== r(c);
    });
}

/** The version the PC sent before this one, computed on the same car image. */
export function versionBefore(list: readonly SessionEstimate[], now: Pick<SessionEstimate, 'version' | 'base'> | null): VanosEstimateV2 | null {
    if (!now) return null;
    const older = list.flatMap(e => (e.kind === 'v2' && e.base === now.base && e.version < now.version ? [e] : []));
    return older.reduce<(typeof older)[number] | null>((a, b) => (!a || b.version > a.version ? b : a), null)?.estimate ?? null;
}

/** The parameters whose value differs in any of the simulation's settings. */
export function changedSettings(now: VanosEstimateV2, was: VanosEstimateV2): string[] {
    const read = (e: VanosEstimateV2) => new Map(Object.entries(e.identity.settings).flatMap(([name, s]) =>
        s.split(/\s+/).filter(p => p.includes('=')).map(p => { const i = p.indexOf('='); return [`${name} ${p.slice(0, i)}`, p.slice(i + 1)] as const; })));
    const a = read(now), b = read(was);
    return [...new Set([...a.keys(), ...b.keys()].filter(k => a.get(k) !== b.get(k)).map(k => k.split(' ')[1]))];
}

export interface VersionsPoint { rpm: number; lo: number; hi: number; was: { lo: number; hi: number } | null; measured: number | null }
export interface Versions {
    was: number;
    now: number;
    /** Mean distance of the measured air from the middle of each version's range, points. */
    offWas: number;
    offNow: number;
    settings: string[];
    /** The opening with the most measured cells, in both versions. */
    line: { cam: Cam; ro: number; points: VersionsPoint[] };
    /** The lowest engine speed of that line where the air is up by `RISE_PCT`. */
    rise: { was: number | null; now: number | null; measured: number | null };
}

export const RISE_PCT = 1;

/** Both versions against the same measurements. Null until a cell of both has been measured. */
export function compareVersions(now: VanosEstimateV2, was: VanosEstimateV2, steps: readonly StepRatio[], roFactor: RoFactor): Versions | null {
    const both = now.test.cells.flatMap(cell => {
        const old = was.test.cells.find(o => o.cam === cell.cam && sameCell(o, cell));
        const e = expectedAt(cell), o = old && expectedAt(old);
        if (!e || !o) return [];
        // Every measured angle both versions have a number for; the largest is the one drawn.
        const at = angleRows({ test: now.test, roFactor }, cell, steps).flatMap(r => {
            const s = old!.steps.find(x => x.role === 'test' && x.expected && r.change !== null && Math.abs(x.angle_display - cell.car_angles[cell.cam] - r.change) <= TEST_MATCH.angleDeg);
            return r.pct !== null && r.sim && s ? [{ pct: r.pct, now: (r.sim.lo + r.sim.hi) / 2, was: (s.expected!.min_pct + s.expected!.max_pct) / 2 }] : [];
        });
        return [{ cell, e, o, at }];
    });
    const measured = both.filter(b => b.at.length > 0);
    if (!measured.length) return null;
    const off = (k: 'now' | 'was') => mean(measured.flatMap(b => b.at.map(a => Math.abs(a.pct - a[k]))))!;
    const lines = new Map<string, typeof both>();
    for (const b of both) { const k = `${b.cell.cam}:${b.cell.ro}`; lines.set(k, [...(lines.get(k) ?? []), b]); }
    const line = [...lines.values()].reduce((a, b) => (b.filter(x => x.at.length).length > a.filter(x => x.at.length).length ? b : a)).sort((a, b) => a.cell.rpm - b.cell.rpm);
    const points = line.map((b): VersionsPoint => ({ rpm: b.cell.rpm, lo: b.e.lo, hi: b.e.hi, was: { lo: b.o.lo, hi: b.o.hi }, measured: b.at.at(-1)?.pct ?? null }));
    const rise = (v: (p: VersionsPoint) => number | null) => points.find(p => (v(p) ?? 0) >= RISE_PCT)?.rpm ?? null;
    return {
        was: was.identity.version, now: now.identity.version, offWas: off('was'), offNow: off('now'), settings: changedSettings(now, was),
        line: { cam: line[0].cell.cam, ro: line[0].cell.ro, points },
        rise: { now: rise(p => (p.lo + p.hi) / 2), was: rise(p => (p.was ? (p.was.lo + p.was.hi) / 2 : null)), measured: rise(p => p.measured) },
    };
}

// ---- the write in numbers ------------------------------------------------------------------------

export interface WriteSummary {
    kind: 'change' | 'previous' | 'beforeTest' | 'alphaN';
    cams: Record<Cam, { cells: number; max: number; rpmOut: number[]; rpmIn: number[] }>;
    ve: { cells: number; lo: number; hi: number };
}

/** What the bytes that go out change, read from the bytes for ALPHA-N and from the plan for the cams. */
export function writeSummary(kind: WriteSummary['kind'], plan: ChangePlan | null, before: Uint8Array, built: Uint8Array, axesOf: (cam: Cam) => VanosAxes | null): WriteSummary {
    const cam = (c: Cam) => {
        if (!plan) return { cells: 0, max: 0, rpmOut: [], rpmIn: [] };
        const t = tableChange(plan, before, c, axesOf(c));
        const rpm = t.axis.find(a => a.kind === 'rpm');
        return { cells: t.cells.length, max: Math.round(Math.max(0, ...t.cells.map(x => Math.abs(x.delta)))), rpmOut: rpm?.out ?? [], rpmIn: rpm?.in ?? [] };
    };
    const a = readRfGrid(before), b = readRfGrid(built);
    const deltas = a.flatMap((row, r) => row.flatMap((v, c) => (b[r][c] !== v && v > 0 ? [(b[r][c] / v - 1) * 100] : [])));
    return { kind, cams: { intake: cam('intake'), exhaust: cam('exhaust') }, ve: { cells: deltas.length, lo: deltas.length ? Math.min(...deltas) : 0, hi: deltas.length ? Math.max(...deltas) : 0 } };
}
