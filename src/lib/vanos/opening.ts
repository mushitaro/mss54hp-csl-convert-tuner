/**
 * The two openings the DME reads its maps with, and the way from one to the other.
 *
 *     AQ_REL                                   the VANOS maps' rows (KF_EVAN1_SOLL, KF_AVAN1_SOLL),
 *                                              and what the log records as `rawLoad`
 *     aq_rel_rf = AQ_REL / kl_aq_rel_rf_fakt(N)   kf_rf_soll's rows, the log's `correctedLoad`, and
 *                                              the RO a simulation file names its rows and cells by
 *
 * `kl_aq_rel_rf_fakt` is 1.0 from 2,400 rpm up and falls to 0.7 at idle (0.85 at 1,600 rpm, 0.95 at
 * 2,100), so below 2,400 rpm the same point of the engine has two RO numbers up to 15 % apart
 * (docs/ecu-logic/70-max-power-methodology.md §11, §12; ve-calculator/modelGate.ts).
 *
 * Until 2026-12-27 the VANOS code read both as one number. Nothing showed while a simulation had
 * points from 3,000 rpm only. With the files for the daily range (1,600 rpm and up) the car's angle
 * at a file point was read at the wrong row of its map (a point the file left at the car's angle
 * looked moved by up to 3 degrees, and the map point under it was listed neither as measured nor as
 * not measured), a sample of the test was counted for the cell one row away, and the driven cells
 * were found by the VE table's RO on the VANOS map's rows.
 *
 * So every RO in the VANOS code is one of the two, and says which:
 *
 *   - a simulation file's `ro` (rows, test cells), a drive's `ro` as BASELINE bins it
 *     (`TieredSample.ro`) and kf_rf_soll's axis are aq_rel_rf: here, the **table's RO**;
 *   - a VANOS map's rows, a driven cell's `ro`, a live sample's `rawLoad` and `rawRo` are AQ_REL:
 *     the **map's RO**.
 *
 * The factor is the car's own curve, read from the image the VANOS maps are read from. A simulation
 * does not carry it: the desk computes with the same curve (OpenWAM `sweep.py` `ro_factor`).
 */

import type { TestCell } from './estimateV2';
import { addressOf, scalingOf } from '@/lib/material/addresses';

/** `kl_aq_rel_rf_fakt`: rpm breakpoints and the divisor at each. */
export interface RoFactor { rpm: number[]; values: number[] }

/** 0401 master: 12 rpm breakpoints and 12 values, both u16, as the catalog has it
 *  (ecu-items/catalog/egt.ts `kl_aq_rel_rf_fakt`). */
export const RO_FACTOR_LAYOUT = { get x() { return addressOf('kl_aq_rel_rf_fakt', 'x'); }, get values() { return addressOf('kl_aq_rel_rf_fakt', 'y'); }, n: 12 } as const;

const u16 = (b: Uint8Array, a: number) => (b[a] << 8) | b[a + 1];

/** Null when the image is not 64 KiB, the rpm axis does not rise or a value is not a usable divisor. */
export function readRoFactor(image: Uint8Array): RoFactor | null {
    if (image.length !== 65536) return null;
    const L = RO_FACTOR_LAYOUT;
    const { toPhysical } = scalingOf('kl_aq_rel_rf_fakt', 'y');
    const rpm = Array.from({ length: L.n }, (_, i) => u16(image, L.x + 2 * i));
    const values = Array.from({ length: L.n }, (_, i) => toPhysical(u16(image, L.values + 2 * i)));
    if (!rpm.every((v, i) => i === 0 || v > rpm[i - 1])) return null;
    if (!values.every(v => v > 0 && v <= 1.99)) return null;
    return { rpm, values };
}

/** The curve at an rpm: linear between breakpoints, held at the ends, as the DME reads a curve. */
export function factorAt(f: RoFactor, rpm: number): number {
    const last = f.rpm.length - 1;
    if (rpm <= f.rpm[0]) return f.values[0];
    if (rpm >= f.rpm[last]) return f.values[last];
    let i = 0;
    while (f.rpm[i + 1] < rpm) i++;
    const t = (rpm - f.rpm[i]) / (f.rpm[i + 1] - f.rpm[i]);
    return f.values[i] + (f.values[i + 1] - f.values[i]) * t;
}

/** The table's RO (aq_rel_rf) → the map's RO (AQ_REL) at an rpm. */
export const mapRoAt = (f: RoFactor, rpm: number, tableRo: number) => tableRo * factorAt(f, rpm);

/** The map's RO (AQ_REL) → the table's RO (aq_rel_rf) at an rpm. */
export const tableRoAt = (f: RoFactor, rpm: number, mapRo: number) => mapRo / factorAt(f, rpm);

/** A factor of 1 at every rpm: the two openings are one. Only for a car whose image cannot be read
 *  (nothing is tested or written then) and for the checks of the arithmetic. */
export const ONE_OPENING: RoFactor = { rpm: [0, 10000], values: [1, 1] };

/** Where a point is, in both openings. */
export interface Openings { mapRo: number; tableRo: number }

/**
 * A test cell's two openings. A cell of a simulation file is named by the table's RO; a driven
 * cell (drivenCells.ts) is a point of the cam's own map, named by the map's RO.
 */
export function openingsOf(f: RoFactor, cell: Pick<TestCell, 'rpm' | 'ro' | 'source'>): Openings {
    return cell.source === 'driving'
        ? { mapRo: cell.ro, tableRo: tableRoAt(f, cell.rpm, cell.ro) }
        : { mapRo: mapRoAt(f, cell.rpm, cell.ro), tableRo: cell.ro };
}
