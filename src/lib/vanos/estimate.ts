/**
 * The VANOS estimate file — what the OpenWAM calculation says about the cam angles, read here.
 *
 * Motion design 0.7 §4.3 (OpenWAM `CSL_Simulator/docs/MOTION_DESIGN.md`). The calculation stays on
 * the PC; TUNER gets one JSON file per version, never overwritten. This file reads it, checks it
 * against the schema both sides share, and checks that the tables it was computed on are the tables
 * in the binary that is loaded — an estimate made on other bytes describes another car.
 *
 * The schema is vendored byte for byte from OpenWAM (`Source/LightVE/estimate/
 * vanos_estimate.schema.json`; OpenWAM's checkout may give it CRLF line endings, which is git's
 * doing); `verify:vanos` fails the day the two copies differ in anything else.
 *
 * ## Angles
 *
 * Every angle in the file is stored twice: as the DS2 display value and in °KW. The two cams count
 * differently, and the exhaust one counts backwards:
 *
 *   intake  °KW = display − 70
 *   exhaust °KW = 128 − display
 *
 * Stored twice on purpose. A reader that converted one of them the wrong way round would put the
 * exhaust cam on the wrong side of the stock angle, and the second copy is how a reader catches it
 * (`anglesAgree`).
 */

import { scalingOf } from '@/lib/material/addresses';
import schema from './vanos_estimate.schema.json';
import { validate, type JsonSchema } from './jsonSchema';

export const ESTIMATE_SCHEMA_ID = 'vanos-estimate/1';

export type Cam = 'intake' | 'exhaust';

/** The display convention is the definitions' own, and turns the exhaust angle around. */
export function displayToDegKw(cam: Cam, display: number): number {
    return cam === 'intake' ? display - degKwToDisplay(cam, 0) : degKwToDisplay(cam, 0) - display;
}

export function degKwToDisplay(cam: Cam, degKw: number): number {
    return scalingOf(cam === 'intake' ? 'KF_EVAN1_SOLL' : 'KF_AVAN1_SOLL', 'z').toPhysical(degKw);
}

/** True when an angle's two copies say the same thing, to the rounding the file is written with. */
export function anglesAgree(cam: Cam, a: { display: number; degkw: number }): boolean {
    return Math.abs(displayToDegKw(cam, a.display) - a.degkw) < 0.011;
}

// ── The file's shape, as far as this app reads it ────────────────────────────────────────────────
// The schema is the whole contract; these types name only what the tab uses.

export interface TableBytes {
    address: number;
    length: number;
    axis_x_address: number;
    axis_y_address: number;
    axes_hex: string;
    bytes_hex: string;
    sha256: string;
    differs_from_vanos_source_cells?: number;
}

export type BaseTableName = 'KF_EVAN1_SOLL' | 'KF_AVAN1_SOLL' | 'kf_rf_soll';
export const BASE_TABLES: readonly BaseTableName[] = ['KF_EVAN1_SOLL', 'KF_AVAN1_SOLL', 'kf_rf_soll'];

export interface CamPair { intake: number; exhaust: number }

export interface FillCell {
    rpm: number;
    /** The table's RO: kf_rf_soll's row, as a simulation file names its points (opening.ts). */
    ro: number;
    /** The same point's RO on the VANOS maps (AQ_REL). Absent where the cell is named by the map's
     *  RO already (a point of the cam's map, checks.ts) or the file is version 1, whose points are
     *  all from 3,000 rpm, where the two are one number. */
    mapRo?: number;
    table_pct: number;
    angles: { stock: CamPair; proposal: CamPair; steps: CamPair[] };
    /** Per setting (C2, D2): the improvement in inlet air at the PROPOSAL's angles, per cent. The
     *  steps between are `not_computed` in version 1 (the top-level `pending` says how many). */
    estimate: {
        proposal: Record<string, { inlet_gain_pct: number; estimate_pct: number; converged: boolean; run_folder: string }>;
        steps: unknown[];
    };
    direction: 'up' | 'down' | 'split';
    write_candidate_pct: number | null;
}

export interface VanosEstimate {
    schema: typeof ESTIMATE_SCHEMA_ID;
    identity: {
        version: number;
        made: string;
        previous: { version: number; file_sha256: string } | null;
        changes_from_previous: string[];
        topology: string;
        proposal: { folder: string; decision: string; made: string };
    };
    base: {
        vanos_source: { file: string; sha256: string };
        fill_source: { file: string; sha256: string };
        tables: Record<BaseTableName, TableBytes>;
    };
    window_deg: number;
    vanos: { cells: unknown[]; step_count: number };
    fill: { cells: FillCell[] };
    reference_candidates: unknown[];
    transitions: unknown[];
    pending: { step_estimate_runs: number; note: string };
}

export type ParseResult =
    | { ok: true; estimate: VanosEstimate }
    | { ok: false; errors: string[] };

/** Text of the file → the estimate, or every reason it is not one. */
export function parseEstimate(text: string): ParseResult {
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch (e) {
        return { ok: false, errors: [`not JSON: ${(e as Error).message}`] };
    }
    const errors = validate(value, schema as JsonSchema);
    if (errors.length) return { ok: false, errors };
    return { ok: true, estimate: value as VanosEstimate };
}

// ── Against the loaded binary ────────────────────────────────────────────────────────────────────

function hexToBytes(hex: string): Uint8Array {
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
    return out;
}

export interface TableCheck {
    name: BaseTableName;
    /** The axes (breakpoints) are where the estimate thinks they are. */
    axesMatch: boolean;
    /** Data bytes that differ. 0 means the table is the one the estimate was computed on. */
    differingBytes: number;
    /** The table lies outside the image. */
    outOfImage: boolean;
}

/**
 * Each base table of the estimate against the same addresses of the image.
 *
 * Bytes, not values: the estimate states its base as the bytes it was computed on, and a byte
 * comparison has no rounding to argue about. The axes are compared separately because a moved
 * breakpoint means every cell of the table is read at another rpm or load — that is a different
 * table, even when the data bytes happen to agree.
 */
export function checkBase(estimate: VanosEstimate, image: Uint8Array): TableCheck[] {
    return BASE_TABLES.map(name => checkTable(name, estimate.base.tables[name], image));
}

/** One table's bytes and axes against the same addresses of the image (checkBase, and a study's one table). */
export function checkTable(name: BaseTableName, t: TableBytes, image: Uint8Array): TableCheck {
    const axes = hexToBytes(t.axes_hex);
    const data = hexToBytes(t.bytes_hex);
    const xLen = t.axis_y_address - t.axis_x_address;
    const end = Math.max(t.address + data.length, t.axis_x_address + xLen, t.axis_y_address + axes.length - xLen);
    if (end > image.length || xLen <= 0 || xLen >= axes.length) {
        return { name, axesMatch: false, differingBytes: data.length, outOfImage: true };
    }
    let axesMatch = true;
    for (let i = 0; i < xLen; i++) if (image[t.axis_x_address + i] !== axes[i]) axesMatch = false;
    for (let i = xLen; i < axes.length; i++) if (image[t.axis_y_address + i - xLen] !== axes[i]) axesMatch = false;
    let differingBytes = 0;
    for (let i = 0; i < data.length; i++) if (image[t.address + i] !== data[i]) differingBytes++;
    return { name, axesMatch, differingBytes, outOfImage: false };
}

/** The estimate describes the loaded binary: every base table, axes and data, byte for byte. */
export function baseMatches(checks: readonly TableCheck[]): boolean {
    return checks.every(c => !c.outOfImage && c.axesMatch && c.differingBytes === 0);
}
