import { addressOf, scalingOf } from '@/lib/material/addresses';

/**
 * The two VANOS target maps of a 64 KiB MSS54HP 0401 calibration image, in the angle the cams are
 * commanded and logged in (live °KW), and the target the DME's own lookup gives at an rpm and RO.
 *
 * Layout (the estimate's `base.tables`, OpenWAM `calibration_maps.extract_vanos`):
 *
 *     KF_EVAN1_SOLL  x 0x18D0  y 0x18F0  data 0x1910   16 × 16 signed bytes
 *     KF_AVAN1_SOLL  x 0x1BF6  y 0x1C16  data 0x1C36   16 × 16 signed bytes
 *
 * x is rpm (u16), y is AQ_REL (u16 × 100 / 32768 = %), the cell is whole °KW before the
 * K_*_SOLL_OFFSET the slave adds. The DS2 command and EVAN1_IST / AVAN1_IST are the live angle,
 * which on this car is the cell itself for the intake and the cell for the exhaust as stored — the
 * display convention (intake 70 + live, exhaust 128 − live) is the map editor's, not the DME's.
 *
 * The lookup is bilinear and clamped at the axis ends, which is what the slave's 2-D interpolation
 * does with these tables. Used by PRACTICE to give its simulated cams a target and by the CHANGE
 * step (M6) to know what the map holds before it is edited.
 */

export type CamName = 'intake' | 'exhaust';

export interface VanosMap {
    cam: CamName;
    /** rpm, ascending. */
    rpm: number[];
    /** AQ_REL %, ascending. */
    load: number[];
    /** values[loadIndex][rpmIndex], °KW as stored (signed byte). */
    values: number[][];
}

export const VANOS_MAP_LAYOUT: Record<CamName, { name: string; x: number; y: number; data: number; n: 16 }> = {
    intake: { name: 'KF_EVAN1_SOLL', get x() { return addressOf('KF_EVAN1_SOLL', 'x'); }, get y() { return addressOf('KF_EVAN1_SOLL', 'y'); }, get data() { return addressOf('KF_EVAN1_SOLL', 'z'); }, n: 16 },
    exhaust: { name: 'KF_AVAN1_SOLL', get x() { return addressOf('KF_AVAN1_SOLL', 'x'); }, get y() { return addressOf('KF_AVAN1_SOLL', 'y'); }, get data() { return addressOf('KF_AVAN1_SOLL', 'z'); }, n: 16 },
};

const u16 = (b: Uint8Array, a: number) => (b[a] << 8) | b[a + 1];
const s8 = (v: number) => (v > 127 ? v - 256 : v);

/** AQ_REL %, from and to the count every load axis here stores it as. */
export const roPct = (raw: number) => scalingOf('KF_EVAN1_SOLL', 'y').toPhysical(raw);
export const roRaw = (pct: number) => Math.round(scalingOf('KF_EVAN1_SOLL', 'y').toRaw(pct));

/** Null when the image is not 64 KiB or an axis is not strictly ascending — not this layout. */
export function readVanosMap(image: Uint8Array, cam: CamName): VanosMap | null {
    if (image.length !== 65536) return null;
    const L = VANOS_MAP_LAYOUT[cam];
    const rpm = Array.from({ length: L.n }, (_, i) => u16(image, L.x + 2 * i));
    const load = Array.from({ length: L.n }, (_, i) => roPct(u16(image, L.y + 2 * i)));
    const up = (a: number[]) => a.every((v, i) => i === 0 || v > a[i - 1]);
    if (!up(rpm) || !up(load)) return null;
    const values = Array.from({ length: L.n }, (_, yi) =>
        Array.from({ length: L.n }, (_, xi) => s8(image[L.data + yi * L.n + xi])));
    return { cam, rpm, load, values };
}

function bracket(axis: number[], v: number): [number, number, number] {
    if (v <= axis[0]) return [0, 0, 0];
    const last = axis.length - 1;
    if (v >= axis[last]) return [last, last, 0];
    let i = 0;
    while (axis[i + 1] < v) i++;
    return [i, i + 1, (v - axis[i]) / (axis[i + 1] - axis[i])];
}

/** The map's target at (rpm, RO %), bilinear, clamped at the axis ends. */
export function vanosMapTarget(map: VanosMap, rpm: number, load: number): number {
    const [x0, x1, fx] = bracket(map.rpm, rpm);
    const [y0, y1, fy] = bracket(map.load, load);
    const a = map.values[y0][x0] + (map.values[y0][x1] - map.values[y0][x0]) * fx;
    const b = map.values[y1][x0] + (map.values[y1][x1] - map.values[y1][x0]) * fx;
    return a + (b - a) * fy;
}
