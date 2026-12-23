/**
 * Is this simulation this car's? — by the two VANOS maps, the VE table (`kf_rf_soll`) and the VIN,
 * and by nothing else (owner, 2026-12-23: 「僕は、VANOSとVEテーブルの値、VINで見ればいいと思ってるけど。」).
 *
 * Until then a simulation was used only where the WHOLE car image was the one it was computed on
 * (sha256), so turning a PATCH item on and writing it — the first thing the preparation does —
 * dropped the simulation, and only the two VANOS maps were compared byte for byte, shown and never
 * enforced. Now:
 *
 *   - the three tables are compared, axes and cells, and what differs is listed cell by cell
 *     (table, rpm, RO, the car's value, the simulation's), for the screen and the assistant;
 *   - what TUNER itself wrote does not count: when the tables before one of its own VANOS writes
 *     (the snapshots CHANGE keeps, lib/vanos/earlier.ts, D11) are the simulation's, the simulation
 *     is this car's, compared against that table;
 *   - the VIN is compared INSIDE this app: the one the connected DME says against the one the open
 *     session's chain was read from. Only same / different / not known leaves this file — never the
 *     number, to a file, the assistant or a screen line made here;
 *   - a difference stops a test from being started (useVanosFlow), not only a line on the screen.
 *
 * The VE table's bytes are in the simulation file from the version the PC writes them
 * (`base.tables.kf_rf_soll`). A file without them (version 5 and before) is compared through the
 * image it was computed on when this device still has it (the session's BASE); with neither, the
 * VE table cannot be compared and the simulation is not used for a test — said so, in words that
 * tell the owner to make it again at home.
 */

import { checkTable, type TableBytes } from './estimate';
import type { VanosEstimateV2 } from './estimateV2';
import { CHANGE_TABLES, readRfAxes, readRfGrid, withTables, type TablesSnapshot } from './change';
import { readVanosMap, VANOS_MAP_LAYOUT, type CamName } from './vanosMaps';

export type MatchTable = 'intake' | 'exhaust' | 've';

/** One cell that differs. Angles in °KW as the cams are commanded and logged (vanosMaps.ts); the
 *  VE table in its own unit (change.ts `readRfGrid`). */
export interface MismatchCell {
    table: MatchTable;
    rpm: number;
    ro: number;
    car: number;
    simulation: number;
}

export interface SimMatch {
    /** The connected DME's VIN against the session chain's: same, different, or not known (no link
     *  yet, or a session whose BIN came from a file). */
    vin: boolean | null;
    vanos: MismatchCell[];
    ve: MismatchCell[];
    /** Tables whose breakpoints are not the simulation's: every cell is then read at another rpm or
     *  RO, so no list of cells is made for them. */
    axes: MatchTable[];
    /** False: the file holds no VE table and no image on this device stands in for it. */
    veKnown: boolean;
    /** The tables compared are the ones before TUNER's own VANOS write (D11); null otherwise. */
    earlier: { at: string | null } | null;
    /** The simulation may be used for a test on this car. */
    matches: boolean;
}

export interface MatchInput {
    est: VanosEstimateV2;
    /** What the car holds now. */
    image: Uint8Array;
    /** The tables before TUNER's own VANOS writes, oldest first (useVanosChange). */
    snaps?: readonly TablesSnapshot[];
    /** The image the simulation was computed on, when this device has it. */
    baseImage?: Uint8Array | null;
    vin?: { car: string | null; session: string | null };
}

const CAM_TABLE: Record<CamName, 'KF_EVAN1_SOLL' | 'KF_AVAN1_SOLL'> = { intake: 'KF_EVAN1_SOLL', exhaust: 'KF_AVAN1_SOLL' };

const hexToBytes = (hex: string) => Uint8Array.from({ length: hex.length / 2 }, (_, i) => parseInt(hex.slice(2 * i, 2 * i + 2), 16));

/** `image` with one table of the file written over it, so the app's own readers decode the file's
 *  cells; null when the file's table is not where this layout has it. */
function withFileTable(image: Uint8Array, t: TableBytes, at: { x: number; y: number; data: number }): Uint8Array | null {
    if (t.axis_x_address !== at.x || t.axis_y_address !== at.y || t.address !== at.data) return null;
    const axes = hexToBytes(t.axes_hex);
    const data = hexToBytes(t.bytes_hex);
    const xLen = at.y - at.x;
    if (xLen <= 0 || xLen >= axes.length || at.data + data.length > image.length) return null;
    const out = image.slice();
    out.set(axes.subarray(0, xLen), at.x);
    out.set(axes.subarray(xLen), at.y);
    out.set(data, at.data);
    return out;
}

interface Tables { vanos: MismatchCell[]; ve: MismatchCell[]; axes: MatchTable[]; veKnown: boolean }

/** The simulation's three tables against one image. */
function tablesAgainst(est: VanosEstimateV2, image: Uint8Array, baseImage: Uint8Array | null, veByCustody = false): Tables {
    const out: Tables = { vanos: [], ve: [], axes: [], veKnown: true };
    for (const cam of ['intake', 'exhaust'] as const) {
        const t = est.base.tables[CAM_TABLE[cam]];
        const c = checkTable(CAM_TABLE[cam], t, image);
        if (!c.outOfImage && c.axesMatch && c.differingBytes === 0) continue;
        const file = withFileTable(image, t, VANOS_MAP_LAYOUT[cam]);
        const sim = file ? readVanosMap(file, cam) : null;
        const car = readVanosMap(image, cam);
        if (!sim || !car || !c.axesMatch) { out.axes.push(cam); continue; }
        car.values.forEach((row, y) => row.forEach((v, x) => {
            if (v !== sim.values[y][x]) out.vanos.push({ table: cam, rpm: car.rpm[x], ro: car.load[y], car: v, simulation: sim.values[y][x] });
        }));
    }
    const rf = est.base.tables.kf_rf_soll;
    const g = CHANGE_TABLES.kf_rf_soll;
    // The simulation's VE table: the file's bytes, else the image it was computed on.
    const simImage = rf ? withFileTable(image, rf, g) : baseImage;
    if (rf && !simImage) { out.axes.push('ve'); return out; }
    if (!simImage) { out.veKnown = veByCustody; return out; }
    const a = readRfAxes(image), b = readRfAxes(simImage);
    if (a.rpm.some((v, i) => v !== b.rpm[i]) || a.ro.some((v, i) => v !== b.ro[i])) { out.axes.push('ve'); return out; }
    const car = readRfGrid(image), sim = readRfGrid(simImage);
    car.forEach((row, y) => row.forEach((v, x) => {
        if (v !== sim[y][x]) out.ve.push({ table: 've', rpm: a.rpm[x], ro: a.ro[y], car: v, simulation: sim[y][x] });
    }));
    return out;
}

const same = (t: Tables) => t.vanos.length === 0 && t.ve.length === 0 && t.axes.length === 0 && t.veKnown;

export function simMatch({ est, image, snaps = [], baseImage = null, vin }: MatchInput): SimMatch {
    const vinSame = vin && vin.car && vin.session ? vin.car === vin.session : null;
    const now = tablesAgainst(est, image, baseImage);
    let earlier: SimMatch['earlier'] = null;
    let t = now;
    if (!same(now)) {
        // TUNER's own write: the tables before it are the simulation's. A file with no VE table is
        // taken through the snapshot there — it was taken from the image the simulation matched
        // when the test that led to the write was started.
        for (const snap of [...snaps].reverse()) {
            const img = withTables(image, snap);
            const before = img ? tablesAgainst(est, img, baseImage, true) : null;
            if (before && same(before)) { earlier = { at: snap.at }; t = before; break; }
        }
    }
    return { vin: vinSame, ...t, earlier, matches: vinSame !== false && same(t) };
}

/** The table before TUNER's own write that the simulation was computed on, as a whole image; null
 *  when the simulation is on today's tables or on none this device knows. */
export function earlierImage(m: SimMatch | null, image: Uint8Array, snaps: readonly TablesSnapshot[]): { snap: TablesSnapshot; image: Uint8Array } | null {
    if (!m?.earlier) return null;
    const snap = [...snaps].reverse().find(s => s.at === m.earlier!.at);
    const img = snap ? withTables(image, snap) : null;
    return snap && img ? { snap, image: img } : null;
}

const TABLE_JA: Record<MatchTable, string> = { intake: '吸気の VANOS マップ', exhaust: '排気の VANOS マップ', ve: 'VE テーブル' };

/** What differs, as one sentence the screen and the assistant both say. Empty when it matches. */
export function mismatchWords(m: SimMatch): string {
    if (m.matches) return '';
    const said: string[] = [];
    if (m.vin === false) said.push('車の VIN が、シミュレーションをしたときの車と違います');
    for (const table of ['intake', 'exhaust', 've'] as const) {
        const n = (table === 've' ? m.ve : m.vanos).filter(c => c.table === table).length;
        if (m.axes.includes(table)) said.push(`${TABLE_JA[table]}の軸が、シミュレーションをしたときと違います`);
        else if (n) said.push(`${TABLE_JA[table]}の ${n} セルが、シミュレーションをしたときと違います`);
    }
    if (!m.veKnown) said.push('シミュレーションのファイルが古く、VE テーブルを比べられません');
    return `${said.join('。')}。測定は始められません。家の PC でシミュレーションをやり直してください。`;
}

/**
 * The simulation the tabs use, out of the notebook's version 2 files (newest first): the newest
 * that is this car's (on today's tables, then on the tables before TUNER's own write), else the
 * newest of all — shown with what differs, and not used for a test.
 */
export function pickSimulation<T extends { estimate: VanosEstimateV2 }>(list: readonly T[], image: Uint8Array | null, snaps: readonly TablesSnapshot[] = []): T | null {
    if (!list.length || !image) return list[0] ?? null;
    const judged = list.map(e => ({ e, m: simMatch({ est: e.estimate, image, snaps }) }));
    // Without the base image a file with no VE table is "not known" here; it is still this car's
    // by its VANOS maps, which is what picks it (the VE table is settled by `simMatch` with the base).
    const mine = (j: { m: SimMatch }) => j.m.vanos.length === 0 && j.m.ve.length === 0 && j.m.axes.length === 0;
    return (judged.find(j => mine(j) && !j.m.earlier) ?? judged.find(mine) ?? judged[0]).e;
}

/** The VIN the open session's chain was read from the car with: the nearest session, going up the
 *  chain, whose BASE was read from a DME that said one. Null for a chain that began with a file. */
export function chainVin(
    sessions: readonly { id: string; parentSessionId?: string; baseOrigin?: { kind: string; vin?: string } | null }[],
    openId: string | null,
): string | null {
    let node = openId ? sessions.find(x => x.id === openId) : undefined;
    for (let hops = 0; node && hops < 500; hops++) {
        const o = node.baseOrigin;
        if (o?.kind === 'dme' && o.vin && o.vin !== 'UNKNOWN') return o.vin;
        const up = node.parentSessionId;
        node = up ? sessions.find(x => x.id === up) : undefined;
    }
    return null;
}
