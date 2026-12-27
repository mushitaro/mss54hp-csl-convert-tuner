/**
 * The four maps the VANOS tabs draw — intake, exhaust, overlap and VE — as BASE (the car's BIN) and
 * SIMULATION (the PC's calculation, a version 2 estimate), each on the grid it is read on.
 *
 * SIMULATION MAP and DIFFERENCE both read these (owner, 2026-12-19: "インテークとエキゾーストと
 * オーバーラップ、VE をきりかえられて"). The tables are computed here, once, and never in the
 * components, so the grid, the surface and the cell readout cannot disagree about a number.
 *
 *   intake / exhaust  the VANOS maps, 16 × 16, angles as the map editor displays them (intake 70 +
 *                     live, exhaust 128 − live). BASE alone is the car's map on its own breakpoints;
 *                     next to a SIMULATION it is the car's map read on the simulation's breakpoints
 *                     the way the DME interpolates it (`car_on_proposal_axis`), because a cell can
 *                     only be compared with the cell it replaces. The simulation of version 3 moves
 *                     the intake map's 7,000 rpm column to 3,500 rpm, so the two grids differ.
 *   overlap           260 − intake − exhaust (display angles; 260° is the stock cam's duration),
 *                     on kf_rf_soll's grid, with both maps read the way the DME reads them. It is the
 *                     angle both valves are open, which is what the simulation says moves the air.
 *   ve                kf_rf_soll (raw / 1000), with ONLY the cells the simulation computed replaced:
 *                     table × (1 + gain). The rest is BASE — the simulation says nothing about them
 *                     (owner, 2026-12-19: "元のマップに計算したところの VE を充てればいい").
 *
 * The lookup is bilinear and clamped at the axis ends, the same arithmetic as vanosMapTarget.
 * No interpolation is invented for VE: a computed cell lands only where the simulation's rpm and RO
 * are one of kf_rf_soll's own breakpoints.
 */

import { degKwToDisplay, type Cam } from './estimate';
import type { Map16, VanosEstimateV2 } from './estimateV2';
import { readVanosMap } from './vanosMaps';
import { ONE_OPENING, mapRoAt, readRoFactor, type RoFactor } from './opening';
import { readRfAxes, readRfGrid } from './change';
import type { VEMap } from '../types';

export type Layer = 'intake' | 'exhaust' | 'overlap' | 've';
export const LAYERS: readonly Layer[] = ['intake', 'exhaust', 'overlap', 've'];

/** The calculation settings a VE row can be read at (the estimate's `results.rows[].setting`). */
export type SimSetting = string;

/** One layer on one grid. `sim` is null where the simulation did not compute a cell (VE only). */
export interface LayerGrid {
    layer: Layer;
    /** rpm, ascending. */
    x: number[];
    /** RO %, ascending. */
    y: number[];
    base: number[][];
    sim: (number | null)[][] | null;
    /** rpm columns the simulation added to / took from the car's axis (intake and exhaust only). */
    added: number[];
    removed: number[];
}

/** Both grids of a layer: BASE on its own axes, and BASE beside SIMULATION on the simulation's. */
export interface LayerTables {
    baseOnly: LayerGrid;
    /** Null when there is no simulation to compare with. */
    compared: LayerGrid | null;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

function bracket(axis: readonly number[], v: number): [number, number, number] {
    if (v <= axis[0]) return [0, 0, 0];
    const last = axis.length - 1;
    if (v >= axis[last]) return [last, last, 0];
    let i = 0;
    while (axis[i + 1] < v) i++;
    return [i, i + 1, (v - axis[i]) / (axis[i + 1] - axis[i])];
}

/** A map's value at (rpm, RO), bilinear and clamped — what the DME's lookup does with it. */
export function lookup(m: Map16, rpm: number, ro: number): number {
    const [x0, x1, fx] = bracket(m.x_axis, rpm);
    const [y0, y1, fy] = bracket(m.y_axis, ro);
    const a = m.values[y0][x0] + (m.values[y0][x1] - m.values[y0][x0]) * fx;
    const b = m.values[y1][x0] + (m.values[y1][x1] - m.values[y1][x0]) * fx;
    return a + (b - a) * fy;
}

/** The car's VANOS map in display angles, read straight off the image (no simulation needed). */
export function carCamMap(image: Uint8Array, cam: Cam): Map16 | null {
    const m = readVanosMap(image, cam);
    if (!m) return null;
    return { x_axis: m.rpm, y_axis: m.load, values: m.values.map(r => r.map(v => degKwToDisplay(cam, v))) };
}

/** The RO breakpoint a result row's RO lands on, or −1: a row lands only on a breakpoint (±0.06). */
const roIndex = (axis: readonly number[], ro: number) => axis.findIndex(y => Math.abs(y - ro) < 0.06);

/** The settings the estimate's VE rows were computed at, in the order the file lists them. */
export function simSettings(est: VanosEstimateV2 | null): SimSetting[] {
    return est ? [...new Set(est.results.rows.filter(r => r.reverse_flow === 1).map(r => r.setting))] : [];
}

/**
 * kf_rf_soll with the simulation's computed cells: table × (1 + gain / 100) where the simulation
 * computed (rpm, RO) on one of the table's breakpoints, null everywhere else. Reverse flow 1.0 only —
 * the other rows are a sensitivity check on the model, not a proposal.
 */
export function veSimulated(est: VanosEstimateV2, setting: SimSetting, rpm: number[], ro: number[], base: number[][]): (number | null)[][] {
    const out: (number | null)[][] = base.map(r => r.map(() => null));
    for (const row of est.results.rows) {
        if (row.setting !== setting || row.reverse_flow !== 1) continue;
        const ri = roIndex(ro, row.ro);
        if (ri < 0) continue;
        est.results.rpm.forEach((r, k) => {
            const ci = rpm.indexOf(r);
            const g = row.proposal_gain_pct[k];
            if (ci < 0 || g === null || g === undefined) return;
            out[ri][ci] = base[ri][ci] * (1 + g / 100);
        });
    }
    return out;
}

/** Every layer, BASE and (with a simulation) SIMULATION. Null without a 64 KiB image of this layout. */
export function buildLayers(image: Uint8Array | null, est: VanosEstimateV2 | null, setting: SimSetting): Record<Layer, LayerTables> | null {
    if (!image || image.length !== 65536) return null;
    const carIn = carCamMap(image, 'intake'), carEx = carCamMap(image, 'exhaust');
    if (!carIn || !carEx) return null;

    const cam = (c: Cam, car: Map16): LayerTables => {
        const baseOnly: LayerGrid = { layer: c, x: car.x_axis, y: car.y_axis, base: car.values, sim: null, added: [], removed: [] };
        if (!est) return { baseOnly, compared: null };
        const m = est.maps[c];
        return {
            baseOnly: { ...baseOnly, removed: m.axis_removed },
            compared: {
                layer: c, x: m.proposal.x_axis, y: m.proposal.y_axis,
                base: m.car_on_proposal_axis.values, sim: m.proposal.values,
                added: m.axis_added, removed: [],
            },
        };
    };

    // The overlap is drawn on kf_rf_soll's cells (the table's RO); the cams' angles there are the
    // maps' at that cell's RO on the map (opening.ts).
    const { rpm, ro } = readRfAxes(image);
    const f = readRoFactor(image) ?? ONE_OPENING;
    const overlapOf = (i: Map16, e: Map16) => ro.map(y => rpm.map(x => round1(260 - lookup(i, x, mapRoAt(f, x, y)) - lookup(e, x, mapRoAt(f, x, y)))));
    const overlapBase = overlapOf(carIn, carEx);
    const overlapGrid: LayerGrid = { layer: 'overlap', x: rpm, y: ro, base: overlapBase, sim: null, added: [], removed: [] };

    const ve = readRfGrid(image);
    const veGrid: LayerGrid = { layer: 've', x: rpm, y: ro, base: ve, sim: null, added: [], removed: [] };

    return {
        intake: cam('intake', carIn),
        exhaust: cam('exhaust', carEx),
        overlap: {
            baseOnly: overlapGrid,
            compared: est ? { ...overlapGrid, sim: overlapOf(est.maps.intake.proposal, est.maps.exhaust.proposal) } : null,
        },
        ve: {
            baseOnly: veGrid,
            compared: est ? { ...veGrid, sim: veSimulated(est, setting, rpm, ro, ve) } : null,
        },
    };
}

/**
 * The change a cell makes: degrees for the angles and the overlap, percent for VE. Null where the
 * simulation computed nothing (a VE cell it did not reach).
 */
export function changeOf(g: LayerGrid, r: number, c: number): number | null {
    const s = g.sim?.[r]?.[c];
    if (s === null || s === undefined) return null;
    const b = g.base[r][c];
    return g.layer === 've' ? (s / b - 1) * 100 : s - b;
}

/** The SIMULATION a reader sees: a computed VE cell, or BASE where the simulation said nothing. */
export function simOrBase(g: LayerGrid, r: number, c: number): number {
    const s = g.sim?.[r]?.[c];
    return s === null || s === undefined ? g.base[r][c] : s;
}

/** True when the simulation moves this cell (VE: it was computed; angles: it differs by > 0.05). */
export function cellChanges(g: LayerGrid, r: number, c: number): boolean {
    const d = changeOf(g, r, c);
    return d !== null && (g.layer === 've' || Math.abs(d) > 0.05);
}

// ---------------------------------------------------------------------------------------------
// What a tab draws of a layer: SIMULATION MAP's three views and DIFFERENCE's three pairs.
// ---------------------------------------------------------------------------------------------

/** SIMULATION MAP's views: the car's map, the simulation's, and what the simulation changes. */
export type SimView = 'base' | 'sim' | 'change';

/** What the grid and the surface draw: values, and for CHANGE the signed difference as the fill. */
export interface ViewData {
    grid: LayerGrid;
    map: VEMap;
    /** CHANGE only: the signed change, for MapEditor's diff fill and the surface's deviation scale. */
    diff: number[][] | null;
    /** SIMULATION only: the cells the simulation leaves as they are, drawn dimmed. */
    muted: boolean[][] | null;
    /** CHANGE only: the cells the simulation did not compute (VE), drawn empty rather than as 0. */
    blank: boolean[][] | null;
    /** Cells the simulation moves. */
    changed: number;
}

export function viewData(t: LayerTables, view: SimView): ViewData {
    const g = view === 'base' || !t.compared ? t.baseOnly : t.compared;
    const cells = (f: (r: number, c: number) => number) => g.y.map((_, r) => g.x.map((__, c) => f(r, c)));
    const changed = g.sim ? g.y.reduce((n, _, r) => n + g.x.filter((__, c) => cellChanges(g, r, c)).length, 0) : 0;
    if (view === 'change' && g.sim) {
        const d = cells((r, c) => changeOf(g, r, c) ?? 0);
        const blank = g.y.map((_, r) => g.x.map((__, c) => changeOf(g, r, c) === null));
        return { grid: g, map: { xAxis: g.x, yAxis: g.y, data: d }, diff: d, muted: null, blank: blank.some(r => r.some(Boolean)) ? blank : null, changed };
    }
    if (view === 'sim' && g.sim) {
        return {
            grid: g, map: { xAxis: g.x, yAxis: g.y, data: cells((r, c) => simOrBase(g, r, c)) }, diff: null,
            muted: g.y.map((_, r) => g.x.map((__, c) => !cellChanges(g, r, c))), blank: null, changed,
        };
    }
    return { grid: g, map: { xAxis: g.x, yAxis: g.y, data: g.base }, diff: null, muted: null, blank: null, changed };
}

/**
 * DIFFERENCE's pairs. ACTUAL is what the car did in the field test (lib/vanos/estimateV2.ts
 * compareTest): only the test cells have one, so the other cells of an ACTUAL pair are empty.
 */
export type DiffPair = 'simBase' | 'actualBase' | 'actualSim';

/**
 * What the car did at one test cell: the cam angle it held there and the air change the λ
 * integrator gave back, from the held step whose angle is nearest the simulation's angle at that
 * cell (the simulation is what is being checked, so its angle is the one to read the car at).
 */
export interface ActualPoint {
    rpm: number;
    /** The test cell's RO as the file names it (the table's), and on the VANOS maps (opening.ts). */
    ro: number;
    mapRo: number;
    cam: Cam;
    /** Display angle of the moved cam during the held step; the other cam stayed on the car's map. */
    angle: number;
    /** Measured air change, % (the λ integrator's mean over the held step against the reference). */
    airPct: number;
    runs: number;
}

export function actualPoints(est: VanosEstimateV2, f: RoFactor, compared: readonly { rpm: number; ro: number; cam: Cam; angle_display: number; meanPct: number | null; runs: number[] }[]): ActualPoint[] {
    const out: ActualPoint[] = [];
    for (const cell of est.test.cells) {
        const mapRo = mapRoAt(f, cell.rpm, cell.ro);
        const want = lookup(est.maps[cell.cam].proposal, cell.rpm, mapRo);
        // The cell's own steps: several cells share an rpm since the files for the daily range.
        const held = compared.filter(s => s.rpm === cell.rpm && Math.abs(s.ro - cell.ro) <= 0.1 && s.cam === cell.cam && s.meanPct !== null);
        if (!held.length) continue;
        const best = held.reduce((a, b) => (Math.abs(b.angle_display - want) < Math.abs(a.angle_display - want) ? b : a));
        out.push({ rpm: cell.rpm, ro: cell.ro, mapRo, cam: cell.cam, angle: best.angle_display, airPct: best.meanPct!, runs: best.runs.length });
    }
    return out;
}

/** The ACTUAL grid of a layer: a value only at a test cell that sits on one of the grid's breakpoints. */
export function actualGrid(g: LayerGrid, points: readonly ActualPoint[], carExhaust: Map16 | null, carIntake: Map16 | null): (number | null)[][] {
    const out: (number | null)[][] = g.y.map(() => g.x.map(() => null));
    for (const p of points) {
        // A cam's layer stands on the map's RO, VE and overlap on kf_rf_soll's.
        const c = g.x.indexOf(p.rpm), r = roIndex(g.y, g.layer === 'intake' || g.layer === 'exhaust' ? p.mapRo : p.ro);
        if (c < 0 || r < 0) continue;
        if (g.layer === 've') out[r][c] = g.base[r][c] * (1 + p.airPct / 100);
        else if (g.layer === p.cam) out[r][c] = p.angle;
        else if (g.layer === 'intake' || g.layer === 'exhaust') out[r][c] = g.base[r][c];
        else if (carIntake && carExhaust) {
            const i = p.cam === 'intake' ? p.angle : lookup(carIntake, p.rpm, p.mapRo);
            const e = p.cam === 'exhaust' ? p.angle : lookup(carExhaust, p.rpm, p.mapRo);
            out[r][c] = round1(260 - i - e);
        }
    }
    return out;
}

/** The difference a pair shows at one cell, in the layer's unit (VE in %), null where one side is empty. */
export function pairDiff(layer: Layer, a: number | null, b: number | null): number | null {
    if (a === null || b === null) return null;
    return layer === 've' ? (a / b - 1) * 100 : a - b;
}
