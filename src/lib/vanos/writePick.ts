/**
 * Which results go into a VANOS write, as ONE list that the DIFFERENCE screen shows and the write
 * is made from (Motion design §3.9.4; owner's flow of 2026-12-23: 「TUNER が、空気量が増えたセルを選び、
 * 同じ範囲の ALPHA-N の値を計算します」).
 *
 * Nobody names a cell or an angle — not the driver, not the assistant, not a press per cell — so the
 * app picks, by a rule that can be said in a sentence:
 *
 *   - only results the write rule lets in (writeGate.ts), of the follow form;
 *   - only a test cell that IS a point of the VANOS map the write leaves (`WRITE_PICK.onMap`). The
 *     measured angle is an angle at the cell where it was measured. Put into the nearest column
 *     instead, a result of 3,700 rpm became a change of −9° at 3,500 rpm, a direction nobody had
 *     measured (found by the screens on the real BIN, 2026-12-23). A cell between the map's points
 *     is written once an axis rebuild gives it a point, not before;
 *   - only where the car measured MORE air than at its own map's angle, by at least
 *     `WRITE_PICK.minAirPct` (less than that reads "+0 %" on the screen);
 *   - one angle per test cell: the one with the most air.
 *
 * The screen and the assistant's tool read this list and nothing else, so the number shown ("12
 * cells") is the number written. The write itself is a person's press.
 */
import type { VanosAxes } from './change';
import type { StepRatio } from './stepResult';
import type { WriteGate } from './writeGate';

type Cam = 'intake' | 'exhaust';

export const WRITE_PICK = {
    /** How near a test cell must be to a point of the map to be that point. The map's own RO axis
     *  holds 29.9988 for 30; the test's cells are 200 rpm and 10 % apart at the closest. */
    onMap: { rpm: 25, ro: 1 },
    /** The least measured air increase that is written, % (chosen with the screens, 2026-12-23). */
    minAirPct: 0.5,
};

/** The point of `axes` a test cell is, or null when it lies between the map's points. */
export function mapPointOf(axes: VanosAxes, rpm: number, ro: number): { row: number; col: number } | null {
    const row = nearest(axes.ro, ro), col = nearest(axes.rpm, rpm);
    return Math.abs(axes.rpm[col] - rpm) <= WRITE_PICK.onMap.rpm && Math.abs(axes.ro[row] - ro) <= WRITE_PICK.onMap.ro ? { row, col } : null;
}
export const NOT_ON_MAP = (rpm: number, ro: number) =>
    `VANOS マップに、このセルの点がありません（いちばん近い点は ${rpm.toLocaleString('en-US')} rpm、RO ${ro.toFixed(1)} %）。測定していない点には書き込みません`;

export interface WriteOffer { step: StepRatio; gate: WriteGate }

/** One test cell of one cam, and what the next write does with it. */
export interface WriteCell {
    cam: Cam;
    /** The test cell (the simulation's own grid). */
    rpm: number;
    ro: number;
    /** Goes into the write. */
    ok: boolean;
    /** Why not, in the screen's words; null when it does. */
    why: string | null;
    /** The measured air change at `angle`, % (the mean of the runs). Null when nothing was measured. */
    airPct: number | null;
    /** How many separate times it was measured at that angle. */
    runs: number;
    /** The angle the result was measured at and the write would store, °KW. Null with no result. */
    angle: number | null;
    /** The angle the car's map has at `map` now, °KW. */
    carAngle: number | null;
    /** The point of the VANOS map it writes: the nearest breakpoint on each axis. */
    map: { row: number; col: number; rpm: number; ro: number };
    /** The result behind it; what CHANGE takes. Null for a cell that goes into no write. */
    step: StepRatio | null;
}

const nearest = (axis: readonly number[], v: number) => axis.reduce((best, a, i) => (Math.abs(a - v) < Math.abs(axis[best] - v) ? i : best), 0);
const pct = (ratio: number) => (ratio - 1) * 100;
const angleOf = (o: WriteOffer, cam: Cam) => (cam === 'intake' ? o.step.intake : o.step.exhaust);

/**
 * @param offers  every result measured on the table the car holds now, with the write rule's answer
 * @param axes    the axes a cam's cells are on in the next write (change.ts `axesFor`)
 * @param carAt   the car's map now, °KW, at a point of those axes
 */
export function writeList(
    offers: readonly WriteOffer[],
    axes: (cam: Cam) => VanosAxes | null,
    carAt: (cam: Cam, row: number, col: number) => number | null,
): WriteCell[] {
    const byCell = new Map<string, WriteOffer[]>();
    for (const o of offers) {
        const p = o.step.pass;
        if (!p || angleOf(o, p.cam) === null) continue;   // the car's own angle: nothing to write
        const key = `${p.cam}:${p.cell.rpm}:${p.cell.ro}`;
        byCell.set(key, [...(byCell.get(key) ?? []), o]);
    }
    const out: WriteCell[] = [];
    for (const group of byCell.values()) {
        const { cam, cell } = group[0].step.pass!;
        const ax = axes(cam);
        if (!ax) continue;
        // The point of the map under the cell: by the cell's RO on the map, not by the RO it is
        // named by (a simulation's cell is named by the table's — opening.ts).
        const at = cell.mapRo ?? cell.ro;
        const row = nearest(ax.ro, at), col = nearest(ax.rpm, cell.rpm);
        const base = { cam, rpm: cell.rpm, ro: cell.ro, map: { row, col, rpm: ax.rpm[col], ro: ax.ro[row] }, carAngle: carAt(cam, row, col) };
        const allowed = group.filter(o => o.gate.ok && o.gate.ratio !== null);
        const more = allowed.filter(o => pct(o.gate.ratio!) >= WRITE_PICK.minAirPct).sort((a, b) => b.gate.ratio! - a.gate.ratio!)[0];
        if (!mapPointOf(ax, cell.rpm, at)) {
            const seen = more ?? [...group].sort((a, b) => b.gate.runs - a.gate.runs)[0];
            out.push({
                ...base, ok: false, why: NOT_ON_MAP(base.map.rpm, base.map.ro), airPct: seen.gate.ratio !== null ? pct(seen.gate.ratio) : seen.step.ratio === null ? null : pct(seen.step.ratio),
                runs: seen.gate.runs, angle: angleOf(seen, cam), step: null,
            });
            continue;
        }
        if (more) {
            out.push({ ...base, ok: true, why: null, airPct: pct(more.gate.ratio!), runs: more.gate.runs, angle: angleOf(more, cam), step: more.step });
            continue;
        }
        if (allowed.length) {
            // Measured, and allowed by the rule, but no angle gave more air than the car's own.
            const best = allowed.sort((a, b) => b.gate.ratio! - a.gate.ratio!)[0];
            out.push({ ...base, ok: false, why: '空気量が増えた角度がありません。いまの角度のままにします', airPct: pct(best.gate.ratio!), runs: best.gate.runs, angle: angleOf(best, cam), step: null });
            continue;
        }
        // Not allowed: the angle measured most often says why.
        const told = [...group].sort((a, b) => b.gate.runs - a.gate.runs)[0];
        out.push({
            ...base, ok: false, why: told.gate.why ?? '書き込めません', airPct: told.step.ratio === null ? null : pct(told.step.ratio),
            runs: told.gate.runs, angle: angleOf(told, cam), step: null,
        });
    }
    const camOrder = (c: Cam) => (c === 'intake' ? 0 : 1);
    return out.sort((a, b) => camOrder(a.cam) - camOrder(b.cam) || a.rpm - b.rpm || a.ro - b.ro);
}

/** The cams that have something to write, intake first. */
export function camsToWrite(list: readonly WriteCell[]): Cam[] {
    return (['intake', 'exhaust'] as const).filter(cam => list.some(c => c.ok && c.cam === cam));
}
