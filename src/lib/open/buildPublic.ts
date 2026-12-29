/**
 * Makes the public session (publicSession.ts) out of what this device holds of one: its record, its
 * log, its images and its CO-WORK entries. What leaves is what `checkPublic` copies; this only puts
 * the pieces where it reads them. The images are read here for the cells this session changed and go
 * nowhere.
 *
 * Kept apart from the page and the database so verify:open-session can hold it.
 */
import type { SessionBinariesRecord, SessionLogRecord, TuningSession } from '@/lib/db/schema';
import type { LogDataPoint, VEMap } from '@/lib/types';
import type { CalParamDef } from '@/lib/calibration/types';
import type { AdaptationSnapshot } from '@/ported/ds2-tool/adaptationBlocks';
import type { NotebookEntry } from '@/lib/notebook/rules';
import { decodeRun } from '@/lib/calibration/decode';
import { marksOf } from '@/lib/log-engine/observe';
import {
    LOG_CHANNELS, PUBLIC_VERSION, RAW_CHANNELS, SETTING_FLAGS, FILTER_SETTINGS, checkPublic,
    type PublicChange, type PublicFinding, type PublicRun, type PublicSession, type RawKind, type Samples,
} from './publicSession';
import type { SymptomId } from './symptoms';

/** One run, as the store or the page holds it. */
export interface RunSamples { data: readonly LogDataPoint[]; inertia?: readonly unknown[]; idle?: readonly unknown[]; lls?: readonly unknown[] }

/**
 * The runs of the stored log, with the one on the page in its place: a log just stopped is on the page
 * and not in the store until SAVE. `run` is its number, as page and store count them.
 */
export function runsWith(log: SessionLogRecord | null, page: { run: number; data: readonly LogDataPoint[] } | null): RunSamples[] {
    const runs: RunSamples[] = log ? [...(log.runs ?? []), log] : [];
    if (page?.data.length) {
        const at = Math.min(page.run - 1, runs.length);
        runs[at] = { ...runs[at], data: page.data };
    }
    return runs;
}

export interface PublicInput {
    session: TuningSession;
    /** The sessions this one descends from, nearest first: its BASE may have come from one of them. */
    ancestors?: readonly TuningSession[];
    runs: readonly RunSamples[];
    binaries: SessionBinariesRecord | null;
    entries: readonly NotebookEntry[];
    params: readonly CalParamDef[];
    symptoms: readonly SymptomId[];
    app: string | null;
}

type Row = Record<string, unknown>;

/** `t0`: the run's first sample, so that every table of a run counts from the same zero. */
function table(rows: readonly Row[] | undefined, allowed: readonly string[], timeKey: string, scale: number, t0: number): Samples | undefined {
    if (!rows?.length) return undefined;
    const held = allowed.filter(c => rows.some(r => typeof r[c] === 'number' && Number.isFinite(r[c])));
    if (!held.length) return undefined;
    let last = 0;
    return {
        channels: ['t', ...held],
        rows: rows.map(r => {
            const t = typeof r[timeKey] === 'number' ? (r[timeKey] * scale) - t0 : last;
            last = Math.max(last, t);
            return [last, ...held.map(c => { const v = r[c]; return typeof v === 'number' && Number.isFinite(v) ? v : null; })];
        }),
    };
}

function publicRun(run: RunSamples, labels: Map<string, string>): PublicRun {
    const data = run.data as unknown as readonly Row[];
    // A Testo CSV counts milliseconds: seconds apart by the hundred is no sample rate of this app's.
    const step = data.length > 1 ? (Number(data[data.length - 1].time) - Number(data[0].time)) / (data.length - 1) : 0;
    const scale = step > 5 ? 0.001 : 1;
    const t0 = data.length ? Number(data[0].time) * scale : 0;
    const out: PublicRun = {};
    const log = table(data, LOG_CHANNELS, 'time', scale, t0);
    if (log) out.log = log;
    for (const k of Object.keys(RAW_CHANNELS) as RawKind[]) {
        const rows = run[k] as readonly Row[] | undefined;
        const key = k === 'lls' ? 'tS' : 'time';
        const x = table(rows, RAW_CHANNELS[k], key, 1, rows?.length ? Number(rows[0][key]) : 0);
        if (x) out[k] = x;
    }
    const watch = new Map<string, [number, string][]>();
    const steps: [number, number][] = [];
    for (const p of data) {
        const t = Math.max(0, Number(p.time) * scale - t0);
        for (const [address, hex] of Object.entries((p.watch as Record<string, string> | undefined) ?? {})) {
            const seen = watch.get(address);
            if (seen) seen.push([t, hex]); else watch.set(address, [[t, hex]]);
        }
        for (const m of marksOf(p.mark as string | undefined)) {
            const n = /^step (\d+):/.exec(m);
            if (n) steps.push([t, Number(n[1])]);   // The number: a mark's words can be the driver's.
        }
    }
    if (watch.size) out.watch = [...watch].map(([address, values]) => ({ address, label: labels.get(address) ?? null, values }));
    if (steps.length) out.steps = steps;
    return out;
}

/** 'kf_rf_soll (CSL Alpha-N)' → 'kf_rf_soll': the catalog's own remark is in the description already. */
export const symbol = (name: string): string => name.replace(/\s*\(.*$/, '');

/** Where the catalog has only the tool's own stamp ("HW:211 … Created by find routine V0."), there is nothing to read. */
const said = (def: CalParamDef): { ja: string; en: string; units: string } => {
    const text = (d: string | undefined) => (!d || /^HW:\d/.test(d) ? '' : d);
    return { ja: text(def.desc.ja), en: text(def.desc.en), units: (def.run?.units ?? '').replace(/^"|"$/g, '') };
};

/** The VE map the session worked out, where the file it saved does not carry it (VE not chosen under WRITE). */
export function calculatedVe(base: ArrayBuffer, ve: VEMap | undefined, params: readonly CalParamDef[]): PublicChange[] {
    const def = params.find(p => symbol(p.name) === 'kf_rf_soll');
    const cells = ve?.data.flat() ?? [];
    if (!def?.run || !def.runMathOk || cells.length !== def.run.count) return [];
    const before = decodeRun(new DataView(base), def.run).phys;
    // Stored in thousandths: less than half a step is the same number.
    const now = cells.flatMap((v, i): [number, number][] => (before[i] !== null && Math.abs(v - before[i]!) >= 0.0005 ? [[i, Number(v.toFixed(3))]] : []));
    return now.length ? [{ name: 'kf_rf_soll', ...said(def), cells: def.run.count, ...(def.rows && def.cols ? { rows: def.rows, cols: def.cols } : {}), calculated: true, now }] : [];
}

/** Every calibration item whose bytes the session changed, with the new value of each changed cell. */
export function changedItems(base: ArrayBuffer, tuned: ArrayBuffer, params: readonly CalParamDef[]): PublicChange[] {
    if (base.byteLength !== tuned.byteLength) return [];
    const a = new DataView(base);
    const b = new DataView(tuned);
    const out: PublicChange[] = [];
    for (const def of params) {
        const run = def.run;
        // A checksum changes with everything and says nothing.
        if (!run || !def.runMathOk || (def.lock.locked && def.lock.reason === 'checksum-slot')) continue;
        if (run.address < 0 || run.address + run.count * (run.bits / 8) > base.byteLength) continue;
        const before = decodeRun(a, run).raw;
        const after = decodeRun(b, run);
        const now = after.raw.flatMap((r, i): [number, number][] => {
            const p = after.phys[i];
            return r !== before[i] && p !== null ? [[i, p]] : [];
        });
        if (now.length) out.push({ name: symbol(def.name), ...said(def), cells: run.count, ...(def.rows && def.cols ? { rows: def.rows, cols: def.cols } : {}), now });
    }
    return out;
}

const readings = (s: AdaptationSnapshot | undefined): [string, number][] =>
    (s?.readings ?? []).flatMap((r): [string, number][] => (r.value === null ? [] : [[r.symbol.replace(/[^A-Za-z0-9_]/g, '_').replace(/_+$/, ''), r.value]]));

/** The plans, facts and readings; the owner's and the driver's own words stay, and so does what was withdrawn. */
function findings(entries: readonly NotebookEntry[]): PublicFinding[] {
    const withdrawn = new Set(entries.flatMap(e => (e.body.kind === 'status' && e.body.to === 'withdrawn' ? [e.body.re] : [])));
    return entries.filter(e => !withdrawn.has(e.id)).flatMap((e): PublicFinding[] => {
        const b = e.body;
        if (b.kind === 'plan') return [{ kind: 'plan', purpose: b.purpose, hypothesis: b.hypothesis, criteria: b.criteria, steps: b.steps.map(s => s.do) }];
        if (b.kind === 'fact') return [{ kind: 'fact', text: b.text, run: b.evidence.run, from: b.evidence.from, to: b.evidence.to }];
        if (b.kind === 'read') return [{ kind: 'read', text: b.text, sure: b.sure, ...(b.evidence ? { run: b.evidence.run, from: b.evidence.from, to: b.evidence.to } : {}) }];
        return [];
    });
}

const vinOf = (s: TuningSession): string | null => (s.baseOrigin?.kind === 'dme' ? s.baseOrigin.vin ?? null : null);

/**
 * PRACTICE is a simulated car, and a public session of it would be read as a real one: a log recorded
 * there marks the session (`practiceLog`), its reads carry the mock's VIN, and its writes say so.
 */
export const isPracticeSession = (s: TuningSession, ancestors: readonly TuningSession[] = []): boolean =>
    s.practiceLog === true || s.flashHistory.some(f => f.practice === true)
    || [s, ...ancestors].some(x => /^MOCK/i.test(vinOf(x) ?? ''));

/** The sessions `s` descends from, nearest first. */
export function ancestorsOf(s: TuningSession, all: readonly TuningSession[]): TuningSession[] {
    const out: TuningSession[] = [];
    for (let id = s.parentSessionId; id && out.length < 200;) {
        const p = all.find(x => x.id === id);
        if (!p || out.includes(p)) break;
        out.push(p);
        id = p.parentSessionId;
    }
    return out;
}

export function buildPublic(i: PublicInput): { ok: true; session: PublicSession } | { ok: false; problem: string } {
    const { session: s, binaries, ancestors = [] } = i;
    if (isPracticeSession(s, ancestors)) return { ok: false, problem: 'practice' };
    const labels = new Map(i.entries.flatMap(e => (e.body.kind === 'plan' ? e.body.watch ?? [] : []))
        .flatMap(w => (w.label ? [[w.address.toUpperCase(), w.label] as const] : [])));
    const runs = i.runs.map(r => publicRun(r, labels));
    const settings: Record<string, unknown> = {};
    if (s.tuneSettings) {
        const t = s.tuneSettings as unknown as Row;
        const f = s.tuneSettings.filterConfig as unknown as Row;
        for (const k of SETTING_FLAGS) settings[k] = t[k];
        for (const k of FILTER_SETTINGS) settings[k] = f?.[k];
    }
    const family = [s, ...ancestors];
    const software = family.map(x => (x.baseOrigin?.kind === 'dme' ? x.baseOrigin.softwareVersion : undefined)).find(Boolean) ?? null;
    const secrets = family.flatMap(x => {
        const vin = vinOf(x);
        return [...(vin ? [vin] : []), ...(x.label && x.label !== `Session #${x.seq}` ? [x.label] : [])];
    });
    const changes = binaries?.tunedBinaryBuffer ? changedItems(binaries.baseBinaryBuffer, binaries.tunedBinaryBuffer, i.params) : [];
    if (binaries?.tunedBinaryBuffer && !changes.some(c => c.name === 'kf_rf_soll')) changes.unshift(...calculatedVe(binaries.baseBinaryBuffer, s.veMapSnapshot, i.params));
    return checkPublic({
        v: PUBLIC_VERSION,
        mode: s.process ?? 'VE',
        software,
        app: i.app,
        month: new Date(s.createdAt).toISOString().slice(0, 7),
        symptoms: i.symptoms,
        runs,
        changes,
        settings,
        correction: s.tuneSettings?.interpolationTable.map(p => [p.rpm, p.factor]) ?? [],
        writes: s.flashHistory.filter(f => !f.practice).length,
        learned: (s.adaptationResets ?? []).map(r => ({ before: readings(r.before), after: readings(r.after) })),
        findings: findings(i.entries),
    }, secrets);
}
