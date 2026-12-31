/**
 * What a session made without signing in is, once it is published for every owner to read — and,
 * by that, the only things that can be: a public session is not a stored session with fields taken
 * out, it is a new object into which each allowed thing is copied by name. A field somebody adds to
 * a session, a sample or the settings tomorrow is not published until it is named here.
 *
 * `checkPublic` is that copy. The tab runs it on what it built before sending, and the server runs
 * the same function on what arrived and stores its result (functions/api/open/sessions), so a page
 * that was changed cannot put more in than this file allows.
 *
 * Never in here, by the operator's decisions of 2026-12-22/23 and the privacy policy (m3
 * `#open-sessions`; change one and the other must change):
 *   - the VIN, in any field or text; the DME's file (BASE, TUNED, the car's image) and any value in it
 *     that this session did not change — a changed cell goes with its new value only;
 *   - date and time (a year and month stand in; samples count seconds from the run's start), place
 *     (altitude is a place on a mountain road, so it is left out), the device's name;
 *   - the session's name, file names, and the owner's own words (CO-WORK's notes and answers).
 *
 * Pure, without DOM or Node types: the page, functions/ and the verify script read it alike.
 */
import { isSymptom, type SymptomId } from './symptoms';

export const PUBLIC_VERSION = 1;

/** Channels of an ordinary sample (LogDataPoint), by name. `altitude` is not one of them, on purpose. */
export const LOG_CHANNELS = [
    'rpm', 'rawLoad', 'correctedLoad', 'stft1', 'stft2', 'ltft1', 'ltft2', 'coolantTemp', 'exhaustTemp', 'rf', 'wdk1', 'pwg1', 'edkSoll',
    'tankVent', 'tankVentCheckState', 'tankVentDiag', 'lambdaFreeze', 'intakeTemp', 'ambientPressure', 'chargeTemp', 'ambientTemp', 'llsSt',
    'mdDynSt', 'mdFw', 'mdFwFilter', 'mdLsDelta', 'mdDpDelta', 'mdIndWunsch', 'mdIndWunschRedKorr', 'usv1', 'usv2', 'usn1', 'usn2', 'laStEin1',
    'laStEin2', 'baFTi', 'ignitionAngle1', 'ignitionAngle2', 'ignitionAngle3', 'ignitionAngle4', 'ignitionAngle5', 'ignitionAngle6', 'knockAge1',
    'knockAge2', 'knockAge3', 'knockAge4', 'knockAge5', 'knockAge6', 'gear', 'noiseSt', 'krDtzSum', 'krDtzSum1', 'kaDtzSum', 'kaDtzSum1', 'rfPSaug',
    'rfDiagF', 'rfKorrDme', 'pSaug', 'pSaugM', 'evan1Ist', 'evanSoll', 'avan1Ist', 'avanSoll', 'evan1St', 'avan1St', 'vanEdSt', 'vanAdapSt',
    'vehicleSpeed', 'frRegler', 'llsTv', 'mlSoll', 'mlSollLls', 'rfKorr', 'rfSoll', 'linkGapS',
] as const;
/** The three measurements with samples of their own (SessionLogRecord). */
export const RAW_CHANNELS = {
    inertia: ['rpm', 'coolantTemp', 'wdk1', 'rf', 'mdIndNe', 'mdDynSt'],
    idle: ['rpm', 'coolantTemp', 'wdk1', 'rf', 'nSoll', 'ub', 'mdLlri', 'mdLlra', 'mdLlraKo', 'llsTv', 'llrQvs', 'llrQsoll', 'engineState', 'kkosSt', 'llsSt', 'mlSoll', 'mlSollLls', 'mlSollMaxLls'],
    lls: ['rpm', 'rf', 'aqRelPct', 'speedKmH', 'frRegler', 'llsTvPct', 'mlSollLlsKgH', 'throttlePct'],
} as const;
export type RawKind = keyof typeof RAW_CHANNELS;

/** How the values were calculated (TuneSettings): switches, and the log filter's numbers. */
export const SETTING_FLAGS = [
    'applyPatch', 'applyWotDisable', 'applyTankVentDisable', 'applyRfKorrHold', 'applyDs2Vmax', 'applyRfKorrGateDrop', 'writeWarmup', 'writeWot', 'restoreWotFuel',
    'restoreVe', 'restoreWarmup', 'writeRfKorr', 'writeVe', 'writeIdle', 'writeLls',
] as const;
export const FILTER_SETTINGS = [
    'enableCorrection', 'enableMinTemp', 'minTemp', 'enableTransient', 'transientWindow', 'rpmStableThreshold', 'tpsStableThreshold',
    'transientSettleSec', 'enableOpenLoopExclusion', 'katsTabgOn', 'katsTabgOff', 'katsTailSec',
] as const;

export const PUBLIC_MODES = ['VE', 'EGT', 'INERTIA', 'IDLE', 'LLS', 'OBSERVE', 'VANOS'] as const;
export type PublicMode = (typeof PUBLIC_MODES)[number];

export const LIMITS = {
    runs: 12, rows: 60_000, watch: 4, changes: 400, cells: 1200, findings: 60, steps: 12, text: 1000, word: 160, learned: 6, readings: 80,
    /** The whole, as JSON and gzipped: what the store takes. */
    json: 24_000_000, gz: 3_000_000,
} as const;

/** One table of samples: `t` is seconds from the run's start. */
export interface Samples { channels: string[]; rows: (number | null)[][] }
export interface PublicRun extends Partial<Record<RawKind, Samples>> {
    log?: Samples;
    /** OBSERVE's raw bytes, by address: [t, hex] each. */
    watch?: { address: string; label: string | null; values: [number, string][] }[];
    /** Plan steps marked done: [t, number]. */
    steps?: [number, number][];
}
/** A calibration item this session changed: the changed cells, each with its new value. */
/** `calculated`: worked out from the log and shown on the screen, but not in the file the session saved. */
export interface PublicChange { name: string; ja: string; en: string; units: string; cells: number; rows?: number; cols?: number; calculated?: true; now: [number, number][] }
export type PublicFinding =
    | { kind: 'plan'; purpose: string; hypothesis?: string; criteria?: string; steps: string[] }
    | { kind: 'fact'; text: string; run?: number; from?: number; to?: number }
    | { kind: 'read'; text: string; sure: 'low' | 'mid' | 'high'; run?: number; from?: number; to?: number };
export interface PublicLearned { before: [string, number][]; after: [string, number][] }

export interface PublicSession {
    v: typeof PUBLIC_VERSION;
    mode: PublicMode;
    /** The DME's program number ('0401'), when it is known. */
    software: string | null;
    app: string | null;
    /** '2026-12': as near to a date as it gets. */
    month: string;
    symptoms: SymptomId[];
    runs: PublicRun[];
    changes: PublicChange[];
    settings: Record<string, number | boolean>;
    /** The load correction the VE calculation used: [rpm, factor]. */
    correction: [number, number][];
    /** How many times it was written to the car; PRACTICE writes are not counted. */
    writes: number;
    learned: PublicLearned[];
    findings: PublicFinding[];
}

/** A calibration symbol as the catalog writes it, its remark in brackets left off (buildPublic's `symbol`). */
export const CAL_NAME = /^[A-Za-z0-9_.?[\]]{1,60}$/;

// ── text ──────────────────────────────────────────────────────────────────────────────────────────

/** A VIN: 17 of its letters in a row, whatever separates them from the rest, at least four of them digits. */
const VIN = /[A-HJ-NPR-Z0-9]{17}/gi;
const looksVin = (s: string) => (s.match(/\d/g)?.length ?? 0) >= 4;
const HIDDEN = '…';

/**
 * A plan's or a finding's words, with what is never published taken out: a VIN and this car's own last
 * seven, addresses of mail and web, telephone and other long numbers, dates and clock times.
 * `secrets`: the texts of this session that must not appear (its VIN, its name).
 */
export function cleanText(text: unknown, max: number, secrets: readonly string[] = []): string {
    if (typeof text !== 'string') return '';
    let t = text.normalize('NFKC').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]+/g, ' ');
    for (const s of secrets) {
        const parts = s.length === 17 ? [s, s.slice(-7)] : [s];
        for (const p of parts) if (p.length >= 5) t = t.replace(new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), HIDDEN);
    }
    t = t.replace(VIN, m => (looksVin(m) ? HIDDEN : m))
        .replace(/[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/gi, HIDDEN)
        .replace(/\b(?:https?:\/\/|www\.)\S+/gi, HIDDEN)
        .replace(/\b(?:19|20)\d\d\s*[-/.年]\s*\d{1,2}(?:\s*[-/.月]\s*\d{1,2}\s*日?)?/g, HIDDEN)
        .replace(/\d{1,2}\s*月\s*\d{1,2}\s*日/g, HIDDEN)
        // A clock's time; a length written the same way goes with it, and seconds stay.
        .replace(/(?<![\d:])\d{1,2}\s*(?::\s*\d{2}(?::\s*\d{2})?(?!\d)|時(?!間)(?:\s*\d{1,2}\s*分|半)?)/g, HIDDEN)
        .replace(/\+?\d(?:[-\s()]?\d){8,}/g, HIDDEN);
    return t.replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Whether a VIN is anywhere in it: the last look, over everything, on both sides. */
export const holdsVin = (json: string): boolean => (json.match(/(?<![A-Za-z0-9])[A-HJ-NPR-Z0-9]{17}(?![A-Za-z0-9])/g) ?? []).some(m => looksVin(m) && /[A-Z]/.test(m));

// ── the copy ──────────────────────────────────────────────────────────────────────────────────────

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Obj : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** Four decimals: finer than any channel, and a sample row stays short. */
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : null);
const int = (v: unknown, lo: number, hi: number): number | null => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? v as number : null);

class Problem extends Error { }
const need = (ok: unknown, what: string): void => { if (!ok) throw new Problem(what); };

function samples(v: unknown, allowed: readonly string[], what: string): Samples | undefined {
    const o = obj(v);
    if (!o) return undefined;
    const channels = list(o.channels);
    need(channels[0] === 't' && channels.length > 1, `${what}: the first channel is t.`);
    need(channels.slice(1).every(c => typeof c === 'string' && allowed.includes(c)) && new Set(channels).size === channels.length, `${what}: a channel that is not published.`);
    const rows = list(o.rows);
    need(rows.length > 0 && rows.length <= LIMITS.rows, `${what}: too many samples, or none.`);
    let last = -Infinity;
    return {
        channels: channels as string[],
        rows: rows.map(r => {
            need(Array.isArray(r) && r.length === channels.length, `${what}: a row that does not fit its channels.`);
            const row = (r as unknown[]).map(num);
            // From the start of the run: a clock's own time would be a date in another dress.
            need(row[0] !== null && row[0] >= 0 && row[0] < 86_400 && row[0] >= last, `${what}: time runs in seconds from the start.`);
            last = row[0]!;
            return row;
        }),
    };
}

const readings = (v: unknown): [string, number][] => list(v).slice(0, LIMITS.readings).flatMap((r): [string, number][] => {
    const [name, value] = list(r);
    const n = num(value);
    return typeof name === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(name) && n !== null ? [[name, n]] : [];
});

function finding(v: unknown, secrets: readonly string[]): PublicFinding | null {
    const o = obj(v);
    if (!o) return null;
    const text = (x: unknown, max: number = LIMITS.text) => cleanText(x, max, secrets);
    if (o.kind === 'plan') {
        const purpose = text(o.purpose);
        const hypothesis = text(o.hypothesis);
        const criteria = text(o.criteria);
        const steps = list(o.steps).slice(0, LIMITS.steps).map(s => text(s, LIMITS.word)).filter(Boolean);
        if (!purpose && !steps.length) return null;
        return { kind: 'plan', purpose, ...(hypothesis ? { hypothesis } : {}), ...(criteria ? { criteria } : {}), steps };
    }
    if (o.kind !== 'fact' && o.kind !== 'read') return null;
    const said = text(o.text);
    if (!said) return null;
    const run = int(o.run, 1, LIMITS.runs);
    const from = num(o.from);
    const to = num(o.to);
    const where = run !== null && from !== null && to !== null ? { run, from, to } : {};
    if (o.kind === 'fact') return { kind: 'fact', text: said, ...where };
    const sure = o.sure === 'low' || o.sure === 'mid' || o.sure === 'high' ? o.sure : 'low';
    return { kind: 'read', text: said, sure, ...where };
}

/** Bytes that spell letters and digits are how a VIN would travel in a watched address. */
const spells = (hex: string) => hex.length >= 6 && (hex.match(/../g) ?? []).every(b => /^[0-9A-Z]$/i.test(String.fromCharCode(parseInt(b, 16))));

/**
 * The public session in `raw`, copied by name, or why it is not one. What is not named is dropped;
 * what is named and wrong refuses the whole.
 */
export function checkPublic(raw: unknown, secrets: readonly string[] = []): { ok: true; session: PublicSession } | { ok: false; problem: string } {
    try {
        const o = obj(raw);
        need(o && o.v === PUBLIC_VERSION, 'Not a public session of this version.');
        const s = o!;
        const mode = PUBLIC_MODES.find(m => m === s.mode);
        need(mode, 'mode is not one of the app\'s.');
        need(typeof s.month === 'string' && /^20\d\d-(0[1-9]|1[0-2])$/.test(s.month), 'month is a year and a month.');
        const symptoms = [...new Set(list(s.symptoms).filter(isSymptom))].slice(0, 3);

        const runsIn = list(s.runs);
        need(runsIn.length <= LIMITS.runs, 'Too many runs.');
        const runs = runsIn.map((r, i): PublicRun => {
            const v = obj(r) ?? {};
            const run: PublicRun = {};
            const log = samples(v.log, LOG_CHANNELS, `run ${i + 1}`);
            if (log) run.log = log;
            for (const k of Object.keys(RAW_CHANNELS) as RawKind[]) {
                const x = samples(v[k], RAW_CHANNELS[k], `run ${i + 1}, ${k}`);
                if (x) run[k] = x;
            }
            const watch = list(v.watch).slice(0, LIMITS.watch).flatMap(w => {
                const x = obj(w);
                if (!x || typeof x.address !== 'string' || !/^[0-9A-F]{6}$/.test(x.address)) return [];
                const values = list(x.values).slice(0, LIMITS.rows).flatMap((p): [number, string][] => {
                    const [t, hex] = list(p);
                    const at = num(t);
                    return at !== null && at >= 0 && at < 86_400 && typeof hex === 'string' && /^([0-9A-F]{2}){1,4}$/.test(hex) && !spells(hex) ? [[at, hex]] : [];
                });
                return values.length ? [{ address: x.address, label: cleanText(x.label, 60, secrets) || null, values }] : [];
            });
            if (watch.length) run.watch = watch;
            const steps = list(v.steps).slice(0, 200).flatMap((p): [number, number][] => {
                const [t, n] = list(p);
                const at = num(t);
                const step = int(n, 1, LIMITS.steps);
                return at !== null && at >= 0 && at < 86_400 && step !== null ? [[at, step]] : [];
            });
            if (steps.length) run.steps = steps;
            return run;
        }).filter(r => Object.keys(r).length > 0);

        const changes = list(s.changes).slice(0, LIMITS.changes).flatMap((c): PublicChange[] => {
            const x = obj(c);
            if (!x || typeof x.name !== 'string' || !CAL_NAME.test(x.name)) return [];
            const cells = int(x.cells, 1, 4096) ?? 1;
            const now = list(x.now).slice(0, LIMITS.cells).flatMap((p): [number, number][] => {
                const [i, value] = list(p);
                const at = int(i, 0, cells - 1);
                const n = typeof value === 'number' && Number.isFinite(value) ? Number(value.toPrecision(7)) : null;
                return at !== null && n !== null ? [[at, n]] : [];
            });
            if (!now.length) return [];
            const rows = int(x.rows, 1, 64);
            const cols = int(x.cols, 1, 64);
            return [{ name: x.name, ja: cleanText(x.ja, 200), en: cleanText(x.en, 200), units: cleanText(x.units, 20), cells, ...(rows && cols ? { rows, cols } : {}), ...(x.calculated === true ? { calculated: true as const } : {}), now }];
        });

        const settings: Record<string, number | boolean> = {};
        const set = obj(s.settings) ?? {};
        for (const k of SETTING_FLAGS) if (typeof set[k] === 'boolean') settings[k] = set[k];
        for (const k of FILTER_SETTINGS) {
            const v = set[k];
            const n = num(v);
            if (typeof v === 'boolean') settings[k] = v; else if (n !== null) settings[k] = n;
        }
        const correction = list(s.correction).slice(0, 40).flatMap((p): [number, number][] => {
            const [a, b] = list(p).map(num);
            return a !== null && a !== undefined && b !== null && b !== undefined ? [[a, b]] : [];
        });
        const session: PublicSession = {
            v: PUBLIC_VERSION, mode: mode!,
            software: typeof s.software === 'string' && /^[0-9A-Za-z]{2,12}$/.test(s.software) ? s.software : null,
            app: typeof s.app === 'string' && /^\d{1,6}(\.[0-9a-z]{1,12}){1,3}$/.test(s.app) ? s.app : null,
            month: s.month as string, symptoms, runs, changes, settings, correction,
            writes: int(s.writes, 0, 999) ?? 0,
            learned: list(s.learned).slice(0, LIMITS.learned).flatMap(l => {
                const x = obj(l);
                const before = readings(x?.before);
                const after = readings(x?.after);
                return before.length || after.length ? [{ before, after }] : [];
            }),
            findings: list(s.findings).slice(-LIMITS.findings).map(f => finding(f, secrets)).filter((f): f is PublicFinding => f !== null),
        };
        need(session.runs.length || session.changes.length, 'Nothing to publish: no log and no change.');
        need(!holdsVin(JSON.stringify(session)), 'It holds what looks like a VIN.');
        return { ok: true, session };
    } catch (e) {
        if (e instanceof Problem) return { ok: false, problem: e.message };
        throw e;
    }
}

// ── what the list says of one ─────────────────────────────────────────────────────────────────────

/** The channels a list row and the published dialog name, the measurement's own first. */
export function measuredOf(s: PublicSession): string[] {
    const out: string[] = [];
    for (const r of s.runs) {
        for (const w of r.watch ?? []) out.push(w.label ?? w.address);
        for (const k of Object.keys(RAW_CHANNELS) as RawKind[]) out.push(...(r[k]?.channels.slice(1) ?? []));
        const log = r.log;
        // A channel that never held a value was not measured.
        if (log) out.push(...log.channels.slice(1).filter((_, i) => log.rows.some(row => row[i + 1] !== null)));
    }
    return [...new Set(out)];
}
/** Seconds recorded, all runs together. */
export function secondsOf(s: PublicSession): number {
    return Math.round(s.runs.reduce((n, r) => {
        const t = [r.log, r.inertia, r.idle, r.lls].filter((x): x is Samples => !!x).map(x => x.rows[x.rows.length - 1][0] ?? 0);
        return n + Math.max(0, ...t);
    }, 0));
}

/** A row of the public list, as the server answers it. */
export interface PublicRow {
    id: string; seq: number; month: string; mode: PublicMode; software: string | null; app: string | null;
    symptoms: SymptomId[]; seconds: number; measured: string[]; changes: number; writes: number;
}
