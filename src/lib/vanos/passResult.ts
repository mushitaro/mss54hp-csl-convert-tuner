/**
 * What part load measured, read by VISITS (Motion design 0.13 §3.5 and §9, D14).
 *
 * The follow form has no step that is "held at a point": the driver passes through the range, the
 * app follows the copy, and each sample that counts was assigned to the cell it is nearest on the
 * test's grid (follow.ts; the controller says which, sample by sample). So a cell's result at an
 * angle is read the way VE mode reads a cell — by how many separate times the car came through:
 *
 *     visit    counted samples in a row at one cell and one angle, in one stretch of following; a
 *              gap longer than `maxGapMs`, another cell, or a new stretch starts the next visit
 *     ratio    mean λ integrator over the visits at the angle
 *              ÷ mean λ integrator over the visits at the car's own angle (the reference stages of
 *              the same cam's plans: the same place, see follow.ts)
 *     needs    three visits on each side, on the same three tables
 *
 * The air ratio is the integrator's for the same reason as a held step's (stepResult.ts): the DME
 * fuels from the table, so more air shows as a leaner mixture the integrator corrects.
 *
 * ## Settled
 *
 * A stretch of following begins with the cam moving to the copy, and the integrator needs about a
 * second to find the new mixture (it ramps ~5 % a second and says only rich or lean). Its samples
 * count from the integrator's first turn after the cam reached the copy (`turnIndex`, the rule a
 * held step uses), and the same after a stage change inside a stretch. The reference stretches are
 * treated the same way, so both sides lose the same first second.
 *
 * Each visit gives one value (its mean ÷ the reference), which is what the grade's spread and the
 * write rule's "the runs agree" are computed from — never one value per step.
 *
 * ## The angle the engine really had
 *
 * Every sample carries the change the car measured (its cam minus what its own map asks for). The
 * ratio is read over the difference of that between the two sides and said for the cell's own
 * change (`atCellAngle`): the cam's lag behind the copy is on both sides and drops out.
 */

import type { Cam } from './camCommand';
import { STEP_RESULT_DEFAULTS, turnIndex, type PassVisit, type StepRatio } from './stepResult';

/** One sample taken while the app was following (useCamTest tags them from the controller's tick). */
export interface PassSample {
    atMs: number;
    rpm: number;
    ro: number;
    /** Mean of the banks' λ integrators, and each bank's. */
    stft: number;
    banks?: number[];
    /** The car's three tables when the sample was taken (change.ts tablesFingerprint). */
    table?: string | null;
    cam: Cam;
    /** The stretch of following it belongs to, unique over all plans. */
    stretch: string;
    step: number;
    stage: number;
    /** The command was at the copy and the car said the cam was at the command. */
    tracking: boolean;
    /** The change the car measured in the sample (its cam minus its own map's target), °KW. */
    delta?: number | null;
    /** The cell the sample counts for, with the cell's angle at this stage and the car's own there
     *  (°KW); null when it counts for none. */
    cell: { rpm: number; ro: number; mapRo?: number; angle: number; car: number } | null;
}

export const PASS_RESULT_DEFAULTS = {
    minVisits: 3,
    /** A visit of one sample is one reading of an integrator that swings ±1 %: not a visit. */
    minVisitSamples: 2,
    maxGapMs: 1500,
    settleMs: STEP_RESULT_DEFAULTS.settleMs,
    turn: STEP_RESULT_DEFAULTS.turn,
    angleDeg: 0.75,
    /** The measured change of the cam (test − reference) may differ from the cell's by this factor
     *  either way; beyond it the cam was not at the angle (see `atCellAngle`). */
    maxScale: 1.5,
};

type Opts = typeof PASS_RESULT_DEFAULTS;
const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;

/** The samples of each stretch from where the integrator had settled (see the header). */
function settled(samples: readonly PassSample[], o: Opts): PassSample[] {
    const out: PassSample[] = [];
    let key = '';
    let seen: PassSample[] = [];
    let startMs: number | null = null;
    let turned = false;
    for (const s of samples) {
        const k = `${s.stretch}:${s.stage}`;
        if (k !== key) { key = k; seen = []; startMs = null; turned = false; }
        if (!s.tracking) continue;
        if (startMs === null) startMs = s.atMs;
        if (s.atMs - startMs < o.settleMs) continue;
        if (turned) { out.push(s); continue; }
        seen.push(s);
        const from = turnIndex(seen.map(x => x.stft), o.turn);
        if (from !== null) { turned = true; out.push(...seen.slice(from)); }
    }
    return out;
}

interface Visit { samples: PassSample[] }

/** One cell's counted samples in time order, split into visits. A sample or two at the neighbouring
 *  cell on the way (the engine sits on the line between them) does not make two visits of one. */
function visitsOf(list: readonly PassSample[], o: Opts): Visit[] {
    const out: Visit[] = [];
    let cur: Visit | null = null;
    let prev: PassSample | null = null;
    for (const s of list) {
        if (!cur || !prev || prev.stretch !== s.stretch || s.atMs - prev.atMs > o.maxGapMs) { cur = { samples: [] }; out.push(cur); }
        cur.samples.push(s);
        prev = s;
    }
    return out.filter(v => v.samples.length >= o.minVisitSamples);
}

const cellKey = (c: { rpm: number; ro: number }) => `${Math.round(c.rpm)}:${Math.round(c.ro * 100) / 100}`;

/** The mean of the change the car measured over these samples, °KW; null when one lacks it. */
function meanDelta(samples: readonly PassSample[]): number | null {
    const got = samples.map(s => s.delta).filter((v): v is number => typeof v === 'number');
    return got.length === samples.length && got.length ? mean(got) : null;
}

/**
 * The air ratio for the cell's own change, from what the car measured on both sides.
 *
 * The cam is never exactly on the copy: the command is whole degrees and late, and in a pass the
 * car's own map moves under it. At the reference stage the measured change is that lag alone, at a
 * test stage the lag plus the stage's change — the same lag when the passes are driven alike. So
 * the mixture's change `raw` belongs to (test − reference) degrees of cam, and is said for the
 * cell's `want` degrees along a straight line. When the two differ by more than `maxScale` the cam
 * was not at the angle here, and there is no value (null).
 */
function atCellAngle(raw: number, want: number, test: number | null, ref: number | null, o: Opts): number | null {
    if (test === null || ref === null) return raw;      // samples without the measured change (older records)
    const got = test - ref;
    if (Math.abs(want) < 1e-6) return raw;
    const scale = got === 0 ? Infinity : want / got;
    if (!(scale > 0) || scale > o.maxScale || scale < 1 / o.maxScale) return null;
    return 1 + (raw - 1) * scale;
}

/**
 * Every (cell, angle) the car was followed at, as a result: the ratio when both sides have their
 * visits, else why not, in the screen's words. A cell's reference visits are the ones at the car's
 * own angle with the same cam's plan on the same tables — this plan's reference stages, an earlier
 * plan's, or the first road run (which follows the car's map and changes nothing). The same cam,
 * because a cell's place is the plan's (follow.ts): both sides are read in the same place.
 */
export function passResults(samples: readonly PassSample[], opts: Partial<Opts> = {}): StepRatio[] {
    const o: Opts = { ...PASS_RESULT_DEFAULTS, ...opts };
    const ok = settled(samples, o).filter(s => s.cell !== null);
    // Cells that changed between visits are separate visits: group first, then split in time.
    const ref = new Map<string, PassSample[]>();       // table | cam | cell
    const test = new Map<string, PassSample[]>();      // table | cam | cell | angle
    for (const s of ok) {
        const c = s.cell!;
        const table = s.table ?? '';
        if (Math.abs(c.angle - c.car) <= o.angleDeg) {
            const k = `${table}|${s.cam}|${cellKey(c)}`;
            (ref.get(k) ?? ref.set(k, []).get(k)!).push(s);
        } else {
            const k = `${table}|${s.cam}|${cellKey(c)}|${Math.round(c.angle * 10) / 10}`;
            (test.get(k) ?? test.set(k, []).get(k)!).push(s);
        }
    }
    const out: StepRatio[] = [];
    for (const list of test.values()) {
        const first = list[0], c = first.cell!;
        const table = first.table ?? null;
        const base = visitsOf(ref.get(`${table ?? ''}|${first.cam}|${cellKey(c)}`) ?? [], o);
        const vis = visitsOf(list, o);
        const heldN = vis.reduce((n, v) => n + v.samples.length, 0);
        const baseN = base.reduce((n, v) => n + v.samples.length, 0);
        const r: StepRatio = {
            n: list[list.length - 1].step,
            intake: first.cam === 'intake' ? c.angle : null,
            exhaust: first.cam === 'exhaust' ? c.angle : null,
            rpm: c.rpm, ro: c.ro, heldN, baseN, ratio: null, missing: null,
            ...(table ? { table } : {}),
            pass: { cam: first.cam, cell: { rpm: c.rpm, ro: c.ro, ...(c.mapRo !== undefined ? { mapRo: c.mapRo } : {}) }, visits: [], baseVisits: base.length, car: c.car },
        };
        const where = `${Math.round(c.rpm).toLocaleString('en-US')} rpm・RO ${c.ro}`;
        let offAngle = 0;
        if (base.length) {
            const all = (vs: Visit[]) => vs.flatMap(v => v.samples);
            const baseMean = mean(all(base).map(s => s.stft));
            const baseDelta = meanDelta(all(base));
            const want = c.angle - c.car;
            const nBanks = Math.min(...[...all(base), ...all(vis)].map(s => s.banks?.length ?? 0));
            const baseBank = nBanks >= 2 ? Array.from({ length: nBanks }, (_, b) => mean(all(base).map(s => s.banks![b]))) : null;
            const value = (xs: PassSample[], pick: (s: PassSample) => number, m: number) => atCellAngle(mean(xs.map(pick)) / m, want, meanDelta(xs), baseDelta, o);
            // A visit where the cam was not at the angle is not a visit of this angle.
            const good = vis.filter(v => value(v.samples, s => s.stft, baseMean) !== null);
            offAngle = vis.length - good.length;
            r.heldN = good.reduce((n, v) => n + v.samples.length, 0);
            r.pass!.visits = good.map((v): PassVisit => ({
                ratio: value(v.samples, s => s.stft, baseMean)!,
                samples: v.samples.length,
                ...(baseBank ? { bankRatios: baseBank.map((m, b) => value(v.samples, s => s.banks![b], m)!) } : {}),
            }));
            if (good.length >= o.minVisits && base.length >= o.minVisits) {
                r.ratio = value(all(good), s => s.stft, baseMean);
                if (baseBank && r.ratio !== null) r.bankRatios = baseBank.map((m, b) => value(all(good), s => s.banks![b], m)!);
            }
        }
        if (r.ratio === null) {
            r.missing = base.length < o.minVisits
                ? `${where} を、車のマップの角度のまま（基準のステップ）で通ったのが ${base.length} 回です。${o.minVisits} 回そろうと比べられます`
                : `${where} を、この角度で通ったのが ${r.pass!.visits.length} 回です。${o.minVisits} 回そろうと比べられます`
                    + (offAngle ? `（ほかに ${offAngle} 回通りましたが、カムがこの角度に届いていませんでした）` : '');
        }
        out.push(r);
    }
    return out.sort((a, b) => (a.rpm! - b.rpm!) || (a.ro! - b.ro!) || ((a.intake ?? a.exhaust ?? 0) - (b.intake ?? b.exhaust ?? 0)));
}

/**
 * How many separate visits each cell has at one step of one plan (`stretchPrefix` is the plan's part
 * of `PassSample.stretch`): what the driver is told while a stage runs — which places have their
 * three, which still need a pass. Counted exactly as a result counts them.
 */
export function stepVisits(samples: readonly PassSample[], stretchPrefix: string, step: number, opts: Partial<Opts> = {}): { rpm: number; ro: number; visits: number }[] {
    const o: Opts = { ...PASS_RESULT_DEFAULTS, ...opts };
    const by = new Map<string, PassSample[]>();
    for (const s of settled(samples.filter(x => x.step === step && x.stretch.startsWith(stretchPrefix)), o)) {
        if (!s.cell) continue;
        const k = cellKey(s.cell);
        (by.get(k) ?? by.set(k, []).get(k)!).push(s);
    }
    return [...by.values()].map(list => ({ rpm: list[0].cell!.rpm, ro: list[0].cell!.ro, visits: visitsOf(list, o).length }));
}

/** How often each cell was visited at the car's own angle (the reference), for the screen. */
export function referenceVisits(samples: readonly PassSample[], opts: Partial<Opts> = {}): { cam: Cam; rpm: number; ro: number; table: string | null; visits: number; samples: number }[] {
    const o: Opts = { ...PASS_RESULT_DEFAULTS, ...opts };
    const by = new Map<string, PassSample[]>();
    for (const s of settled(samples, o)) {
        if (!s.cell || Math.abs(s.cell.angle - s.cell.car) > o.angleDeg) continue;
        const k = `${s.table ?? ''}|${s.cam}|${cellKey(s.cell)}`;
        (by.get(k) ?? by.set(k, []).get(k)!).push(s);
    }
    return [...by.values()].map(list => {
        const v = visitsOf(list, o);
        return { cam: list[0].cam, rpm: list[0].cell!.rpm, ro: list[0].cell!.ro, table: list[0].table ?? null, visits: v.length, samples: v.reduce((n, x) => n + x.samples.length, 0) };
    });
}
