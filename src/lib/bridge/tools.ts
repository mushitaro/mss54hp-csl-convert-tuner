/**
 * What this tab answers when its owner's assistant asks — the tab's half of the assistant bridge.
 *
 * The bridge (TSUNAGI///Matrix, matrix-tsunagi/bridge) relays the tools in TOOL_NAMES to here and
 * nothing else; any other name is refused. Each answer is built from what the page ALREADY holds — the samples the
 * run recorded, the link's state, the census — so a question never adds a request to the K-line and
 * a log in progress never waits on one. The page supplies a facade (page.tsx) and this file holds
 * the rules that do not depend on React, so verify:assistant-bridge can hold them.
 *
 * What the assistant can do here, and what it cannot, is the owner's decision (2026-10-19):
 *
 *   read          state, the run, a moment of the log
 *   start a log   only from where START TUNE itself would start without asking anything
 *   stop the log  only with `confirmed: true` — the assistant must read it back to the driver first
 *   show a view   the tabs this build has
 *   notebook      the session's experiment notebook (2026-10-23): read it (the plan, the runs, the
 *                 driver's words, findings, open questions); write the plan for the next drive —
 *                 with OBSERVE addresses it is also the OBSERVE plan, and switches the session to
 *                 OBSERVE while its mode is still open; keep the driver's own words, on the log's
 *                 clock; add a fact (with its evidence), a reading, a question, an answer. Plans and
 *                 findings are written parked; the driver's words and step marks while a log records.
 *   mark          put a label on the recording log: a step done, a "mark that" from the driver
 *   sessions      list the sessions saved on this device, and open one (2026-10-21) — the same
 *                 open the session list's row does, refused while anything is in flight on the link
 *                 or the workspace holds work that is not saved, because opening replaces it
 *   calibration   read a calibration parameter of the open session's BIN, and stage a change to one
 *                 (2026-10-21) — the CALIBRATION tab's own edit, made in front of whoever is at the
 *                 screen and only after the owner heard the old and new value read back. Staging is
 *                 not writing: the BIN changes when a person saves, and the car when a person
 *                 WRITEs, on the screen.
 *   sessions too  a new session, or a copy of one (NEXT: the car's bytes, the settings), and
 *                 throwing away unsaved edits — the owner could not start a clean session by voice
 *                 (driving test, 2026-10-21)
 *   RAM           look a RAM symbol up by name or address, so an OBSERVE plan is the assistant's to make
 *   save & sync   SAVE the open session, send what changed to the cloud store, list the cloud's
 *                 sessions and bring one back into this device (2026-10-21, the owner's request) —
 *                 the screen's own SAVE, SYNC and the store panel's restore, each only after the
 *                 owner heard it read back. The bytes go between the tab and the store directly;
 *                 the bridge carries counts and names. SAVE changes this device's record, never the
 *                 car: WRITE stays a person's, on the screen.
 *   evidence      with each parameter, how the DME code tests it, the XDF's own choices, and the
 *                 known recipes that touch it; and the recipes themselves, compared with the open
 *                 BIN (tuner_recipes) — so "what value makes it manual?" is answered from sources,
 *                 with how sure, instead of from the parameter's name.
 *   the whole     the whole VE map — what this drive's derivation writes in each cell, what it
 *                 refused and why, where nothing was driven (tuner_ve_map) — and the whole run —
 *                 where the drive spent its time on the map, the trims there, the events
 *                 (tuner_run_overview) — one answer each, while driving too (2026-10-24, #984:
 *                 tuner_moment's two minutes could not answer "where is the map still short?").
 *                 Read off what the page already computed (veOverview.ts, runOverview.ts).
 *
 *   VANOS       the cam work (2026-12-18, Motion M3, vanosTools.ts): step 0's counts and today's
 *                 checks, step 3's grade, leaving a run out by the driver's words, and — on a plan a
 *                 person armed on the screen — the next step when the driver says "next", and stop.
 *
 *   NOT connect, write, flash or arm a write. A person does those on the screen. There is no tool,
 *   and the facade has no method that could reach them.
 */
import type { InterpolationPoint, LogDataPoint } from '@/lib/types';
import type { LambdaRampParams } from '@/lib/ve-calculator/rampState';
import type { CodeUses, ParamChoice, RamHit } from '@/lib/calibration/evidence';
import { findRecipes, recipeParams, type Recipe, type RecipeStep, type Words } from '@/lib/calibration/recipes';
import { cutMoment } from './moment';
import { veOverview, type VeOverviewInput } from './veOverview';
import { runOverview } from './runOverview';
import { vanosCoverage, vanosNext, vanosPrepare, vanosRuns, vanosStart, vanosStatus, vanosStop, vanosSummary, vanosUndo, type VanosBridge } from './vanosTools';
import { adaptationsReset, prepareWrite, type WritePrepBridge } from './writePrep';
import {
    OBSERVE_MAX_READS, OBSERVE_MAX_STEPS, activeSteps, observeHz, parseAddress, planProblems,
    stepMark, watchKey, type ObservePlan,
} from '@/lib/log-engine/observe';
import {
    currentPlan, nextPlanVersion, openAsks, statusOf,
    type Evidence, type NotebookAuthor, type NotebookBody, type NotebookEntry, type PlanStep, type PlanWatch,
} from '@/lib/notebook/rules';
import { observeFromPlanEntry } from '@/lib/notebook/observePlan';
import { stepCounts, stepDone, stepHolds } from '@/lib/notebook/steps';

export const TOOL_NAMES = [
    'tuner_status', 'tuner_moment', 'tuner_start_log', 'tuner_stop_log', 'tuner_show', 'tuner_plan', 'tuner_mark',
    'tuner_note', 'tuner_finding', 'tuner_cowork', 'tuner_display',
    'tuner_sessions', 'tuner_open_session', 'tuner_calibration', 'tuner_calibration_edit', 'tuner_recipes',
    'tuner_save', 'tuner_sync_upload', 'tuner_cloud_sessions', 'tuner_cloud_restore',
    'tuner_new_session', 'tuner_discard_edits', 'tuner_ram', 'tuner_ve_map', 'tuner_run_overview',
    'tuner_connect', 'tuner_disconnect', 'tuner_open_monitoring',
    'tuner_vanos_coverage', 'tuner_vanos_summary', 'tuner_vanos_runs', 'tuner_vanos_next', 'tuner_vanos_stop',
    'tuner_vanos_prepare', 'tuner_vanos_start', 'tuner_vanos_undo',
    'tuner_prepare_write', 'tuner_reset_adaptations',
] as const;

/** A calibration parameter as the tab reads it off the open session's BASE and its edits. */
export interface CalibrationItem {
    name: string;
    kind: 'constant' | 'curve' | 'map';
    bank: string;
    address: number;
    units: string;
    description: string;
    /** Why it cannot be edited, in words; null when it can. */
    locked: string | null;
    count: number;
    /** Width of one cell in the bytes, so a raw value is written at its width (0x01, 0x0032). */
    bits: number;
    dims: { rows: number; cols: number } | null;
    /** Physical values as loaded (BASE), and with this session's edits. Null cells did not scale. */
    base: readonly (number | null)[];
    current: readonly (number | null)[];
    /** The integers in the bytes, loaded and now. A switch byte (cfg_m.getriebetyp = 0x40) is
     *  talked about in hex, and its scaled value alone hides that. */
    baseRaw: readonly number[];
    raw: readonly number[];
    /** The XDF's own list of what each value selects, when it has one. */
    choices: readonly ParamChoice[] | null;
    /** Which DME functions read it, and the conditions they test it in. */
    code: CodeUses | null;
}

export interface CalibrationChange {
    name: string;
    cell: number;
    from: number | null;
    to: number;
    raw: number;
    /** False when the value asked for was rounded to the nearest one the bytes can hold. */
    exact: boolean;
    /** What else writes these bytes on every build (a PATCH toggle), when one does: the edit is
     *  kept on the tab but not written while that is on. */
    conflict: string | null;
    /** True when the parameter's edits are switched OFF on the tab (kept, not written). */
    held: boolean;
    /** How many cells this change set: 1, or the whole run for a fill. */
    cells: number;
}
/** What SAVE would keep, said before it is pressed. */
export interface SaveSummary {
    session: string;
    name: string;
    /** Each thing that is only in memory now: "7 calibration edits (cfg_m.getriebetyp, …)". */
    items: string[];
}

/** A session in the cloud store, as the assistant hears it. No VIN and no file names: the store's
 *  listing carries a VIN, and the privacy policy says the assistant never gets one. */
export interface CloudSessionSummary {
    ref: string;
    name: string;
    createdAt: number;
    syncedAt: number;
    status: string | null;
    hasTune: boolean;
    logPoints: number;
    /** This device's number for it, when this device has it too. */
    local: number | null;
}
export type ToolName = (typeof TOOL_NAMES)[number];

/** A saved session as the assistant hears it. No file names: a BIN's name can carry a VIN, and the
 *  privacy policy says the VIN is never sent. */
export interface SessionSummary {
    id: string;
    seq: number;
    label: string;
    status: 'draft' | 'archived';
    createdAt: number;
    hasBase: boolean;
    hasLog: boolean;
    logPoints: number;
    /** Runs the stored log holds; `logPoints` is the last one's. */
    logRuns?: number;
    mode: string;
    open: boolean;
}

export interface TabFacade {
    /** The tab right now, as the assistant should hear it. */
    status(): Record<string, unknown>;
    /** The live run's samples if one is recording, else the loaded log's; null when neither exists. */
    samples(): { points: readonly LogDataPoint[]; live: boolean; nowLogTime: number } | null;
    /** Why START TUNE would not start right now without asking, or null when it would. */
    startRefusal(): string | null;
    /** Presses START TUNE. Only called after startRefusal() said null. */
    startLog(): void;
    /** Whether a log is recording. */
    running(): boolean;
    /** Presses STOP. Does not wait for the "log finished" dialog the owner reads afterwards. */
    stopLog(): void;
    /** Why reconnecting the cable by voice is refused now, or null when it may: only from idle, and
     *  only a cable this page was allowed on the screen before (operator, 2026-10-28). */
    connectRefusal?(): Promise<string | null>;
    /** CONNECTION on that cable; null once connected, else why it is not. */
    connect?(): Promise<string | null>;
    /** Why releasing the cable is refused now (a log recording, a busy link), or null. */
    disconnectRefusal?(): string | null;
    /** Releases the cable, as disconnecting on the screen does. */
    disconnect?(): Promise<void>;
    /** The switches a WRITE reads, for making it ready by voice (bridge/writePrep.ts). No write. */
    writePrep?(): WritePrepBridge | null;
    /** Why switching to MONITORING ACW is refused now (a log, a busy link, unsaved work), or null. */
    switchRefusal?(): string | null;
    /** Releases the cable and opens MONITORING ACW in this window. */
    switchToMonitoring?(): Promise<void>;
    /** The views this build can show. */
    views(): readonly string[];
    /** Views this build has that are closed for now, because nothing they show is loaded yet. */
    closedViews?(): readonly string[];
    /** Brings a view to the front. */
    show(view: string): void;
    /** The sessions saved on this device. */
    sessions?(): readonly SessionSummary[];
    /** Why opening another session would lose or break something right now, or null when it is safe.
     *  `discard`: the owner chose to drop the unsaved work, so that alone no longer refuses. */
    openRefusal?(discard?: boolean): string | null;
    /** Opens a saved session as its row's OPEN does. Resolves true when its BASE is now the workspace. */
    openSession?(id: string): Promise<boolean>;
    /** NEW SESSION (no parent), or NEXT on a session's row (a draft that starts from that session's
     *  car bytes and settings), in `mode` when one is given. Resolves with the new session, or why it
     *  could not. */
    newSession?(parentId: string | null, mode?: string): Promise<{ seq: number; label: string; inherited: boolean } | { refused: string }>;
    /** Drops every staged calibration edit, as one step the tab's Undo takes back. Returns how many. */
    discardEdits?(): number;
    /** RAM symbols by name or address (evidence.ts ramFind). */
    ramFind?(query: string, limit: number): Promise<readonly RamHit[]>;
    /** Why the calibration cannot be read or edited right now (no BIN, archived, link busy), or null. */
    calibrationRefusal?(forEdit: boolean): string | null;
    /** Parameters whose name (or, failing that, description) matches, best first. */
    calibrationFind?(query: string, limit: number): Promise<readonly CalibrationItem[]>;
    /** Stages a change on the CALIBRATION tab, as typing it there would, and shows it: one cell, or
     *  every cell of the run set to one value ('all'). */
    calibrationEdit?(name: string, cell: number | 'all', value: number): Promise<CalibrationChange>;
    /** The language the tab's dialogs speak, for answers written in both. */
    lang?(): 'ja' | 'en';
    /** Why SAVE cannot be pressed now (recording, archived, nothing open, busy link), or null. */
    saveRefusal?(): string | null;
    /** What SAVE would keep; empty items when everything is already on the device. */
    saveSummary?(): SaveSummary | null;
    /** What opening another session would lose: nothing when it is as saved, or as it was opened. */
    unsavedWork?(): string[];
    /** Presses SAVE without its dialogs. */
    save?(): Promise<'saved' | 'nothing' | 'no-base'>;
    /** Why the cloud cannot be reached now (no store in this build, offline, busy), or null. */
    syncRefusal?(): string | null;
    /** The sessions SYNC would send: changed since they were last sent. */
    syncPending?(): readonly SessionSummary[];
    /** Presses SYNC. `overwrite`: session ids the owner chose to send over a newer cloud copy. */
    syncUpload?(overwrite?: readonly string[]): Promise<
        | { sent: number; failed: number; firstError: string | null; stale?: readonly { id: string; seq: number; label: string; storeSyncedAt?: number }[] }
        | { skipped: 'signed-out' | 'nothing' }>;
    /** The cloud store's sessions, newest first. */
    cloudSessions?(): Promise<readonly CloudSessionSummary[]>;
    /** Why bringing that one back would lose or break something now, or null. */
    cloudRestoreRefusal?(ref: string): string | null;
    /** The store panel's restore: the cloud copy replaces this device's copy of the same session. */
    cloudRestore?(ref: string): Promise<void>;
    /** What a value becomes in a parameter's bytes, without changing anything — so a read-back
     *  says the value the bytes will hold, in the same two forms as the value they hold now. */
    calibrationQuantise?(name: string, value: number): Promise<{ raw: number; value: number; exact: boolean; bits: number } | null>;
    /** The OBSERVE plan as the page holds it. */
    observePlan(): ObservePlan;
    /** Replaces it. Only called with a plan that has no problems, or with the empty plan. */
    setObservePlan(plan: ObservePlan): void;
    /** Switches the open session to OBSERVE if its mode is still open; else why not, in words. */
    enterObserve(): string | null;
    /** Puts a label on the log at the next sample. Only called while a log records. */
    mark(label: string): void;
    /**
     * The open session's notebook, and which run is on screen (null when no log is) out of how many.
     * `fetch`: bring in what the store has first (the desk's questions and plans) — slow, so not for
     * what is written while driving.
     */
    notebook?(opts?: { fetch?: boolean }): Promise<{ entries: readonly NotebookEntry[]; run: number | null; runs: number }>;
    /** Adds entries to the open session's notebook. Throws the rule's own sentence when one is refused. */
    notebookAdd?(items: { by: NotebookAuthor; body: NotebookBody }[]): Promise<readonly NotebookEntry[]>;
    /** The samples of one run of the open session, read from the device; null when there is no such run. */
    runSamples?(run: number): Promise<readonly LogDataPoint[] | null>;
    /** The run on screen as the analysis reads it (filtered, with the corrected RO), for where a
     *  step's conditions held; null when no log is on screen. */
    runRows?(): readonly LogDataPoint[] | null;
    /** Puts a view on DASH's upper area — what the assistant chose to show the driver — or ('off')
     *  gives it back to the tab. Null when done, else why not. */
    display?(view: 'target' | 'steps' | 'values' | 'graph' | 'off', opts?: { step?: number; channels?: string[] }): string | null;
    /** The VE map as the page holds it — the BASE, the derived map, the calculation's per-cell maps
     *  and what WRITE would take — for tuner_ve_map. */
    veOverviewInput?(): VeOverviewInput;
    /** What a whole run is read with besides its samples: the session's opening table (null when the
     *  filter's correction is off), the as-run BIN's lambda ramps, and the VE map's axes to bin on
     *  when a BIN is open — so a grid row of tuner_run_overview is a cell of tuner_ve_map. */
    /** The VANOS mode's half while the open session is in it; null otherwise (vanosTools.ts). */
    vanos?(): VanosBridge | null;
    runOverviewContext?(): {
        interpolationTable: InterpolationPoint[] | null;
        rampParams: LambdaRampParams | null;
        axes: { rpm: readonly number[]; ro: readonly number[] } | null;
    };
}

export type Handler = (args: Record<string, unknown>) => Promise<unknown>;

/** The VANOS mode's half, or why there is none. */
function vanosOf(f: TabFacade): VanosBridge {
    const v = f.vanos?.() ?? null;
    if (!v) throw new Error('The open session is not in the VANOS mode (or this build has none). Choose MODE → VANOS on the screen.');
    return v;
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
/** A [from, to] range as the assistant sends it, low end first; undefined unless both are numbers. */
const pair = (v: unknown): [number, number] | undefined => {
    if (!Array.isArray(v) || v.length !== 2) return undefined;
    const a = num(v[0]);
    const b = num(v[1]);
    return a === undefined || b === undefined ? undefined : [Math.min(a, b), Math.max(a, b)];
};

const fmt = (v: number | null | undefined) => (v === null || v === undefined ? 'unreadable' : String(Math.round(v * 1e6) / 1e6));
const hex = (v: number) => `0x${v.toString(16).toUpperCase()}`;
/** A raw cell at its width: 0x01 for a byte, 0x0032 for a word. Negative raws stay decimal. */
const rawHex = (v: number | undefined, bits = 8) =>
    (v === undefined ? null : v >= 0 ? `0x${v.toString(16).toUpperCase().padStart(Math.max(2, Math.ceil(bits / 4)), '0')}` : String(v));
/** A run's raws as the bytes read: "06 01 0A … FF", each cell at its width. */
const cellsHex = (vs: readonly number[], bits = 8) => vs.map(v => rawHex(v, bits)!.replace(/^0x/, '')).join(' ');
/** A value as the owner hears it and as the bytes hold it: "64 (0x40)", "5 s (0x0032)". */
const both = (phys: number | null | undefined, raw: number | undefined, bits: number, units: string) =>
    `${fmt(phys)}${units ? ` ${units}` : ''}${raw === undefined ? '' : ` (${rawHex(raw, bits)})`}`;

/** A parameter as the assistant hears it: every value of a constant or a small run, and only the
 *  range and the edited cells of a large one — a 20×24 map read out cell by cell is not an answer. */
function calBrief(i: CalibrationItem) {
    const changed = i.current.flatMap((v, k) => (v !== i.base[k] ? [k] : []));
    const finite = (xs: readonly (number | null)[]) => xs.filter((v): v is number => v !== null);
    const small = i.count <= 32;
    const cur = finite(i.current);
    return {
        name: i.name,
        kind: i.kind,
        where: `${i.bank} ${hex(i.address)}`,
        units: i.units || null,
        description: i.description || null,
        editable: i.locked ? `no: ${i.locked}` : 'yes',
        cells: i.count,
        dims: i.dims,
        ...(i.count === 1
            ? { value: i.current[0], raw: rawHex(i.raw[0], i.bits), loaded: i.base[0], loadedRaw: rawHex(i.baseRaw[0], i.bits) }
            : small
                ? { values: i.current, loaded: changed.length ? i.base : 'same as values' }
                : { min: cur.length ? Math.min(...cur) : null, max: cur.length ? Math.max(...cur) : null }),
        edited: changed.length ? changed.slice(0, 40).map(k => ({ cell: k, loaded: i.base[k], now: i.current[k] })) : [],
        ...(i.choices ? { choices: i.choices.map(c => `${c.value === 'else' ? 'else' : rawHex(c.value, i.bits)} = ${c.label}`) } : {}),
        ...(i.code ? { code: codeBrief(i.code) } : {}),
        ...(recipesFor(i.name).length ? { recipes: recipesFor(i.name) } : {}),
    };
}

/** How the DME code uses it. None found is said as none found: a table reached through a pointer or
 *  an index (the fault-code rows are) has no direct reference, and is not unused for it. */
function codeBrief(c: CodeUses) {
    if (c.readBy.count === 0 && c.conditions.length === 0) {
        return { readBy: 0, note: 'No direct reference found in the decompiled code. That does not make it unused: a table can be reached through a pointer or an index.' };
    }
    return { readBy: c.readBy.count, tested: c.conditions.map(x => `${x.when}  (${x.in.join(', ')})`) };
}

const recipesFor = (name: string) => findRecipes('').filter(r => recipeParams(r).includes(name)).map(r => r.id);

const say = (w: Words, lang: 'ja' | 'en') => w[lang];

type Quantised = { raw: number; value: number; exact: boolean; bits: number } | null;

/**
 * One recipe step against the open BIN: what it changes, what the BIN holds now, whether it is done.
 * Before and after are written the same way — the value and the raw at its width, "64 (0x40) → 3
 * (0x03)" — because "0x40 → 3" read out loud is two numbers in two notations.
 */
function stepNow(s: RecipeStep, item: CalibrationItem | undefined, q: Quantised, lang: 'ja' | 'en') {
    const target = s.set ?? s.fill!;
    const bits = item?.bits ?? q?.bits ?? 8;
    const units = item?.units ?? '';
    const now = item?.current ?? [];
    const done = !!item && now.length > 0 && now.every(v => v !== null && Math.abs(v - target) < 1e-9);
    const asLoaded = !!item && item.baseRaw.length === s.from.length && item.baseRaw.every((r, k) => r === s.from[k]);
    // The recipe's "before" in physical terms is known only where this BIN holds exactly those raws.
    const fromPhys = item && item.count === 1 && item.baseRaw[0] === s.from[0] ? item.base[0] : undefined;
    const before = s.from.length === 1
        ? (fromPhys === undefined ? rawHex(s.from[0], bits)! : both(fromPhys, s.from[0], bits, units))
        : cellsHex(s.from, bits);
    const after = both(q?.value ?? target, q?.raw, bits, units);
    // Where the BIN differs from what the recipe's sources saw, cell by cell, so the owner hears what
    // is different rather than only that something is.
    const differsAt = item && !asLoaded && item.baseRaw.length === s.from.length
        ? item.baseRaw.flatMap((r, k) => (r === s.from[k] ? [] : [{ cell: k, expected: rawHex(s.from[k], bits), loaded: rawHex(r, bits) }])).slice(0, 8)
        : undefined;
    return {
        param: s.param,
        change: s.fill !== undefined ? `every cell (${before}) → ${after}` : `${before} → ${after}`,
        edit: s.fill !== undefined ? { name: s.param, fill: s.fill } : { name: s.param, value: s.set },
        now: !item ? 'not in this BIN' : item.count === 1 ? both(now[0], item.raw[0], bits, units) : cellsHex(item.raw, bits),
        done,
        // False means the open BIN did not hold, when loaded, what the recipe's sources saw before the
        // change: a different software, an earlier change, or a different car. Say so before going on.
        loadedAsExpected: asLoaded,
        ...(differsAt?.length ? { differsAt } : {}),
        ...(q && !q.exact ? { note: `The bytes cannot hold ${fmt(target)} exactly; the nearest is ${fmt(q.value)}.` } : {}),
        why: say(s.why, lang),
    };
}

/**
 * What an assistant is told when it called a change without `confirmed`. Two kinds of change:
 *
 *   asked     SAVE, a send, a new session, dropping staged edits (the tab's Undo takes them back).
 *             The owner's own words asking for exactly this ARE the yes — "保存して" is not asked
 *             again (driving test, 2026-10-21: two yeses for one save is what made it unusable by
 *             voice). Read back only when the assistant is the one offering it.
 *   read back Anything that loses something nobody can take back: unsaved work dropped by opening or
 *             starting another session, another device's newer cloud copy, the copy on this device
 *             replaced by the cloud's, the log stopped. The owner hears it and says yes, always.
 */
function askedOrReadBack(action: string, line: string): Error {
    return new Error(`Not ${action}. If the owner asked for exactly this in their own words, that is the yes: call again with confirmed: true. If you are the one offering it, read it back first — "${line}" — and call with confirmed: true after a clear yes.`);
}
function readBackFirst(action: string, line: string): Error {
    return new Error(`Not ${action}. This loses something, so read it back to the owner first — "${line}" — and call again with confirmed: true only after a clear yes.`);
}

/** A moment as the session list writes it: the tab's local day and minute. */
function localTime(ms: number): string {
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A session in a line: what the owner calls it and what it holds. The date is the tab's local day,
 *  the way the session list writes it. */
function brief(s: SessionSummary) {
    const d = new Date(s.createdAt);
    const pad = (n: number) => String(n).padStart(2, '0');
    return {
        session: `#${s.seq}`,
        name: s.label,
        state: s.status === 'archived' ? 'archived (read-only: look and flash)' : 'draft (can be tuned)',
        created: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`,
        mode: s.mode,
        bin: s.hasBase,
        log: s.hasLog ? s.logPoints : null,
        // Said only when there is more than one, so the answer for every other session is unchanged.
        ...((s.logRuns ?? 0) > 1 ? { runs: `${s.logRuns} runs; log is the last one's sample count` } : {}),
    };
}

/** A plan out of the assistant's arguments — addresses as the strings it will have read off the
 *  disassembly (`DAT_00ffd1a2`, `0xFFD1A2`), anything unreadable kept as NaN so planProblems names it. */
export function planFromArgs(args: Record<string, unknown>): ObservePlan {
    const reads = Array.isArray(args.reads) ? args.reads.slice(0, OBSERVE_MAX_READS + 1) : [];
    return {
        title: text(args.title, 120),
        reads: reads.map(r => {
            const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
            const address = typeof o.address === 'number' ? o.address : parseAddress(String(o.address ?? '')) ?? NaN;
            return { address, count: num(o.bytes) ?? 2, every: (num(o.every) ?? 2) as ObservePlan['reads'][number]['every'], label: text(o.label, 60) };
        }),
        steps: Array.isArray(args.steps) ? args.steps.slice(0, OBSERVE_MAX_STEPS + 1).map(x => text(x, 160)).filter(Boolean) : [],
    };
}

/** Evidence as the assistant sends it: { run, from, to, channels, decode }. Undefined when absent. */
function evidenceFromArgs(v: unknown): Evidence | undefined {
    if (!v || typeof v !== 'object') return undefined;
    const o = v as Record<string, unknown>;
    const channels = Array.isArray(o.channels) ? o.channels.map(c => text(c, 40)).filter(Boolean) : [];
    return {
        run: num(o.run) ?? NaN, from: num(o.from) ?? NaN, to: num(o.to) ?? NaN, channels,
        ...(text(o.decode, 200) ? { decode: text(o.decode, 200) } : {}),
    };
}
const evidenceLine = (e: Evidence) =>
    `run ${e.run}, ${e.from}–${e.to} s, ${e.channels.join(', ')}${e.decode ? `, read as ${e.decode}` : ''}`;

/** A moment with the driver's words and the steps done that fall in its window, on its clock. */
function withNotes(m: ReturnType<typeof cutMoment>, entries: readonly NotebookEntry[], run: number | null) {
    if (run === null) return m;
    const from = m.at - m.windowS / 2, to = m.at + m.windowS / 2;
    const said = entries.flatMap((e): { t: number; driver?: string; stepDone?: number }[] => {
        const b = e.body;
        if (b.kind === 'note' && b.run === run && b.t !== null && b.t >= from && b.t <= to) return [{ t: Math.round((b.t - m.at) * 100) / 100, driver: b.text }];
        if (b.kind === 'step' && b.run === run && b.t >= from && b.t <= to) return [{ t: Math.round((b.t - m.at) * 100) / 100, stepDone: b.n }];
        return [];
    });
    return said.length ? { ...m, notebook: said } : m;
}

const range = (v: unknown): [number, number] | undefined =>
    Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'number' ? [v[0], v[1]] : undefined;

/** Plan steps as the assistant sends them: a string each, or { do, gear, rpm, ro, hold_s, times }. */
function stepsFromArgs(v: unknown): PlanStep[] {
    if (!Array.isArray(v)) return [];
    return v.slice(0, OBSERVE_MAX_STEPS + 1).map((x): PlanStep | null => {
        if (typeof x === 'string') return text(x, 160) ? { n: 0, do: text(x, 160) } : null;
        if (!x || typeof x !== 'object') return null;
        const o = x as Record<string, unknown>;
        const d = text(o.do, 160);
        if (!d) return null;
        const rpm = range(o.rpm), ro = range(o.ro), hold = num(o.hold_s), times = num(o.times);
        return {
            n: 0, do: d,
            ...(text(o.gear, 20) ? { gear: text(o.gear, 20) } : {}),
            ...(rpm ? { rpm } : {}),
            ...(ro ? { ro } : {}),
            ...(hold !== undefined ? { holdS: hold } : {}),
            ...(times !== undefined ? { times: Math.trunc(times) } : {}),
        };
    }).filter((x): x is PlanStep => x !== null).map((x, i) => ({ ...x, n: i + 1 }));
}

/** A plan entry as the assistant hears it. */
function planBrief(e: NotebookEntry) {
    if (e.body.kind !== 'plan') return null;
    const b = e.body;
    return {
        id: e.id, version: b.v, by: e.by, written: localTime(e.at), purpose: b.purpose,
        ...(b.hypothesis ? { hypothesis: b.hypothesis } : {}),
        ...(b.criteria ? { criteria: b.criteria } : {}),
        steps: b.steps,
        ...(b.watch?.length ? { watch: b.watch } : {}),
        ...(b.carriedFrom ? { carriedFrom: 'the parent session\'s plan (NEXT)' } : {}),
    };
}

/** Which run an entry belongs to, when it belongs to one. */
function entryRun(e: NotebookEntry): number | null {
    const b = e.body;
    if (b.kind === 'step') return b.run;
    if (b.kind === 'note') return b.run;
    if (b.kind === 'fact') return b.evidence.run;
    if (b.kind === 'read') return b.evidence?.run ?? null;
    if (b.kind === 'ask') return b.about?.run ?? null;
    return null;
}

/** One entry, said compactly: who, when, what, and where it stands. */
function entryBrief(e: NotebookEntry, all: readonly NotebookEntry[]) {
    const b = e.body;
    const status = statusOf(all, e.id);
    const base = { id: e.id, by: e.by, written: localTime(e.at), ...(status ? { status } : {}) };
    switch (b.kind) {
        case 'note': return { ...base, kind: e.by === 'driver' ? 'driver said' : 'owner wrote', text: b.text, ...(b.run !== null ? { at: `run ${b.run}, ${b.t} s` } : {}) };
        case 'step': return { ...base, kind: 'step done', step: b.n, at: `run ${b.run}, ${b.t} s` };
        case 'fact': return { ...base, kind: 'fact', text: b.text, evidence: evidenceLine(b.evidence) };
        case 'read': return { ...base, kind: 'reading', text: b.text, sure: b.sure, ...(b.evidence ? { evidence: evidenceLine(b.evidence) } : {}), ...(b.re ? { disagreesWith: b.re } : {}) };
        case 'ask': return { ...base, kind: 'question', to: b.to, text: b.text, ...(b.about ? { about: evidenceLine(b.about) } : {}) };
        case 'answer': return { ...base, kind: 'answer', to: b.re, text: b.text };
        case 'status': return { ...base, kind: 'status', of: b.re, to: b.to };
        case 'plan': return { ...base, kind: 'plan', version: b.v };
    }
}

export function bridgeHandlers(f: TabFacade, latest: () => TabFacade = () => f): Record<ToolName, Handler> {
    return {
        tuner_status: async () => {
            const s = f.status();
            const v = f.vanos?.() ?? null;
            return v ? { ...s, vanos: vanosStatus(v) } : s;
        },

        tuner_vanos_coverage: async (args) => vanosCoverage(vanosOf(f), { maxRows: num(args.max_rows) }),
        tuner_vanos_summary: async () => vanosSummary(vanosOf(f)),
        tuner_vanos_runs: async (args) => vanosRuns(vanosOf(f), {
            exclude: num(args.exclude), restore: num(args.restore),
            reason: text(args.reason, 200), confirmed: args.confirmed === true,
        }),
        tuner_vanos_next: async (args) => {
            const step = num(args.step);
            if (step === undefined || step < 1) throw new Error('Which step? Give its number, as the screen shows it (the driver said "next": the step after the one held).');
            return vanosNext(vanosOf(f), Math.trunc(step));
        },
        tuner_vanos_stop: async () => vanosStop(vanosOf(f)),
        // A test by voice (owner, 2026-12-23): made ready and read out, then started on the yes.
        tuner_vanos_prepare: async (args) => vanosPrepare(vanosOf(f), { what: text(args.what, 20) || undefined, cam: text(args.cam, 10) || undefined }),
        tuner_vanos_start: async (args) => vanosStart(vanosOf(f), { confirmed: args.confirmed === true, cancel: args.cancel === true }),
        tuner_vanos_undo: async (args) => vanosUndo(vanosOf(f), { restore: args.restore === true }),
        // A write made ready by voice, and RESET ADAPT after it (owner, 2026-12-23). Neither writes.
        // `latest`: the plan made from the rows just added is read after the page has rendered again.
        tuner_prepare_write: async (args) => prepareWrite(f.writePrep?.() ?? null, () => latest().vanos?.()?.change?.() ?? null,
            { what: text(args.what, 20) || undefined, cam: text(args.cam, 10) || undefined, confirmed: args.confirmed === true }),
        tuner_reset_adaptations: async (args) => adaptationsReset(f.writePrep?.() ?? null, { confirmed: args.confirmed === true }),

        tuner_moment: async (args) => {
            const book = f.notebook ? await f.notebook().catch(() => null) : null;
            const want = num(args.run);
            // An earlier run of the session, read from the device — when one is asked for by number
            // and it is not the one on screen.
            if (want !== undefined && want !== (book?.run ?? null)) {
                const points = f.runSamples ? await f.runSamples(Math.trunc(want)) : null;
                if (!points?.length) throw new Error(`No run ${want} in this session${book ? ` (it holds ${book.runs})` : ''}.`);
                const m = cutMoment({
                    samples: points, nowLogTime: points[points.length - 1].time,
                    secondsAgo: num(args.seconds_ago), windowS: num(args.window_s), atLogTime: num(args.at_log_time),
                    source: `stored run ${Math.trunc(want)}`,
                });
                return book ? withNotes(m, book.entries, Math.trunc(want)) : m;
            }
            const s = f.samples();
            if (!s) throw new Error('There is no log on this tab: no run is recording and none is loaded.');
            const m = cutMoment({
                samples: s.points,
                nowLogTime: s.nowLogTime,
                secondsAgo: num(args.seconds_ago),
                windowS: num(args.window_s),
                atLogTime: num(args.at_log_time),
                source: s.live ? 'live run' : 'loaded log',
            });
            return book ? withNotes(m, book.entries, book.run) : m;
        },

        tuner_ve_map: async (args) => {
            if (!f.veOverviewInput) throw new Error('This build cannot read its VE map for the assistant.');
            const band = { ...(pair(args.rpm) ? { rpm: pair(args.rpm)! } : {}), ...(pair(args.ro) ? { ro: pair(args.ro)! } : {}) };
            const maxRows = num(args.max_rows);
            return veOverview(f.veOverviewInput(), {
                ...(band.rpm || band.ro ? { band } : {}),
                includeEmpty: args.include_empty === true,
                ...(maxRows !== undefined ? { maxRows: Math.max(1, Math.min(400, Math.trunc(maxRows))) } : {}),
            });
        },

        tuner_run_overview: async (args) => {
            const book = f.notebook ? await f.notebook().catch(() => null) : null;
            const want = num(args.run);
            let samples: readonly LogDataPoint[];
            let source: 'live run' | 'loaded log' | `stored run ${number}`;
            // Which run, as tuner_moment chooses it: one asked for by number that is not on screen is
            // read back from the device.
            if (want !== undefined && want !== (book?.run ?? null)) {
                const points = f.runSamples ? await f.runSamples(Math.trunc(want)) : null;
                if (!points?.length) throw new Error(`No run ${want} in this session${book ? ` (it holds ${book.runs})` : ''}.`);
                samples = points;
                source = `stored run ${Math.trunc(want)}`;
            } else {
                const s = f.samples();
                if (!s?.points.length) throw new Error('There is no log on this tab: no run is recording and none is loaded.');
                samples = s.points;
                source = s.live ? 'live run' : 'loaded log';
            }
            const ctx = f.runOverviewContext?.() ?? { interpolationTable: null, rampParams: null, axes: null };
            const stepS = num(args.step_s);
            const from = num(args.from);
            const to = num(args.to);
            return runOverview({ samples, interpolationTable: ctx.interpolationTable, source, rampParams: ctx.rampParams }, {
                ...(stepS !== undefined ? { stepS } : {}),
                ...(from !== undefined ? { from } : {}),
                ...(to !== undefined ? { to } : {}),
                ...(ctx.axes ? { axes: ctx.axes } : {}),
            });
        },

        tuner_start_log: async () => {
            if (f.running()) return { started: false, reason: 'A log is already recording.' };
            const refusal = f.startRefusal();
            if (refusal) throw new Error(refusal);
            f.startLog();
            return { started: true, note: 'START TUNE pressed. The first samples arrive within a second or two; ask tuner_status to confirm.' };
        },

        tuner_stop_log: async (args) => {
            if (!f.running()) return { stopped: false, reason: 'No log is recording.' };
            if (args.confirmed !== true) {
                throw new Error('Not stopped. Read it back to the driver ("stop the log?") and call again with confirmed: true only after a clear yes.');
            }
            const observing = (f.status() as { mode?: unknown }).mode === 'OBSERVE';
            f.stopLog();
            return {
                stopped: true,
                note: observing
                    ? 'STOP pressed. The observation run is kept: tuner_status has its marks and what each watched address did, and tuner_moment reads any part of it. It made nothing to write.'
                    : 'STOP pressed. The run is kept; the screen shows the result and how to write it, which is done by a person.',
            };
        },

        // The cable and the other app, by voice (operator, 2026-10-28). Reconnecting is only to a cable
        // allowed on the screen before; choosing a new one, writing and flashing stay on the screen.
        tuner_connect: async () => {
            if (!f.connect || !f.connectRefusal) throw new Error('This build cannot reconnect the cable for the assistant.');
            const refused = await f.connectRefusal();
            if (refused) throw new Error(refused);
            const failed = await f.connect();
            if (failed) throw new Error(`Not connected: ${failed}`);
            return { connected: true, note: 'Connected to the cable allowed on this device before. Logging and reading can go on from here; writing and flashing stay on the screen.' };
        },

        tuner_disconnect: async (args) => {
            if (!f.disconnect || !f.disconnectRefusal) throw new Error('This build cannot release the cable for the assistant.');
            const refused = f.disconnectRefusal();
            if (refused) throw new Error(refused);
            if (args.confirmed !== true) throw new Error('Not released. The owner\'s own words asking for it ("切って") are the yes: call again with confirmed: true.');
            await f.disconnect();
            return { disconnected: true, note: 'The cable is free for MONITORING ACW or the launcher. tuner_connect takes it back.' };
        },

        tuner_open_monitoring: async (args) => {
            if (!f.switchToMonitoring || !f.switchRefusal) throw new Error('This build cannot switch to MONITORING ACW.');
            const refused = f.switchRefusal();
            if (refused) throw new Error(refused);
            if (args.confirmed !== true) throw new Error('Not switched. The owner\'s own words asking for it ("モニタリングにして") are the yes: call again with confirmed: true.');
            // After this answer has gone back: the page it leaves is the one answering.
            const go = f.switchToMonitoring;
            setTimeout(() => { void go(); }, 400);
            return {
                switching: true,
                note: 'MONITORING ACW opens in this window, the cable released first. This connector stops answering; the monitoring-works connector answers once MONITORING\'s ASSISTANT is on, and monitoring_connect takes the cable there.',
            };
        },

        tuner_show: async (args) => {
            const view = typeof args.view === 'string' ? args.view.trim().toLowerCase() : '';
            const views = f.views();
            if (!views.includes(view)) {
                // Two different answers: a view the build has that waits for a session, and one it
                // does not have at all. "No view calibration" over a closed tab sent an assistant
                // looking for a build that would have it.
                if (f.closedViews?.().includes(view)) {
                    throw new Error(`"${view}" opens once a session with a BIN is open. Find one with tuner_sessions and open it with tuner_open_session. Open now: ${views.join(', ')}.`);
                }
                throw new Error(`No view "${view}" in this build. Views: ${views.join(', ')}.`);
            }
            f.show(view);
            return { shown: view };
        },

        tuner_sessions: async (args) => {
            if (!f.sessions) throw new Error('This build cannot list its sessions to the assistant.');
            const all = [...f.sessions()].sort((a, b) => b.seq - a.seq);
            const query = text(args.query, 60).toLowerCase();
            const limit = Math.min(Math.max(Math.trunc(num(args.limit) ?? 15), 1), 50);
            const hits = query ? all.filter(s => String(s.seq) === query.replace(/^#/, '') || s.label.toLowerCase().includes(query)) : all;
            const open = all.find(s => s.open);
            return {
                open: open ? brief(open) : null,
                total: all.length,
                shown: Math.min(hits.length, limit),
                sessions: hits.slice(0, limit).map(brief),
            };
        },

        tuner_calibration: async (args) => {
            if (!f.calibrationFind) throw new Error('This build cannot read its calibration to the assistant.');
            const refusal = f.calibrationRefusal?.(false) ?? null;
            if (refusal) throw new Error(refusal);
            const query = text(args.name, 80) || text(args.query, 80);
            if (!query) throw new Error('Say which parameter: its name (K_PWG_SOLL_ANF_2_FAK, cfg_m.getriebetyp) or words to look for.');
            const limit = Math.min(Math.max(Math.trunc(num(args.limit) ?? 8), 1), 20);
            const items = await f.calibrationFind(query, limit);
            if (!items.length) return { found: 0, note: `Nothing named or described as "${query}". Try part of the name.` };
            return { found: items.length, parameters: items.map(calBrief) };
        },

        tuner_calibration_edit: async (args) => {
            if (!f.calibrationFind || !f.calibrationEdit) throw new Error('This build cannot change its calibration for the assistant.');
            // A recording log means the car is likely moving, and this brings the CALIBRATION tab to
            // the front: parked, with the log stopped, like every other look at the screen.
            if (f.running()) throw new Error('A log is recording. Calibration is changed parked, with the log stopped (read the stop back to the driver first).');
            const refusal = f.calibrationRefusal?.(true) ?? null;
            if (refusal) throw new Error(refusal);
            const name = text(args.name, 80);
            const fill = num(args.fill);
            const value = fill ?? num(args.value);
            if (!name) throw new Error('Say which parameter, by its exact name.');
            if (value === undefined) throw new Error('Say the new value (value, or fill for every cell), as a number in the parameter\'s units.');
            const [item] = (await f.calibrationFind(name, 1)).filter(i => i.name.toLowerCase() === name.toLowerCase());
            if (!item) throw new Error(`No parameter named "${name}". tuner_calibration finds it.`);
            if (item.locked) throw new Error(`${item.name} cannot be edited: ${item.locked}`);
            const whole = fill !== undefined && item.count > 1;
            const cell = item.count === 1 ? 0 : whole ? 0 : num(args.cell);
            if (cell === undefined || !Number.isInteger(cell) || cell < 0 || cell >= item.count) {
                throw new Error(`${item.name} is a ${item.kind} of ${item.count} cells: say which one with cell (0 to ${item.count - 1}${item.dims ? `, row-major, ${item.dims.cols} per row` : ''}), or fill to set every cell.`);
            }
            const from = item.current[cell];
            // The same rule as stopping the log: the owner hears the change before it is made — one
            // read-back per parameter, a whole row included.
            if (args.confirmed !== true) {
                // The value the bytes will hold, in the same two forms as the one they hold now.
                const q = await f.calibrationQuantise?.(item.name, value) ?? null;
                const after = both(q?.value ?? value, q?.raw, item.bits, item.units);
                const line = whole
                    ? `${item.name}: every one of its ${item.count} cells (${cellsHex(item.raw, item.bits)}) → ${after}`
                    : `${item.name}${item.count > 1 ? ` cell ${cell}` : ''}: ${both(from, item.raw[cell], item.bits, item.units)} → ${after}`;
                throw new Error(`Not changed. Read it back to the owner first — "${line}" — and call again with confirmed: true only after a clear yes.`);
            }
            const change = await f.calibrationEdit(item.name, whole ? 'all' : cell, value);
            return {
                staged: true,
                ...change,
                units: item.units,
                note: (change.exact ? '' : `The bytes cannot hold ${value} exactly; the nearest is ${change.to}. `)
                    + 'It is on the CALIBRATION tab now, marked as edited. Nothing is written: the BIN changes when a person presses SAVE, and the car when a person WRITEs, on the screen. Undo on that tab takes it back.'
                    + (change.conflict ? ` It will not be written as it stands: ${change.conflict} writes the same bytes on every build. Say so; the owner settles it on the screen.` : '')
                    + (change.held ? ' Its edits are switched OFF on the tab, so it is kept but not written until a person turns it back on.' : ''),
            };
        },

        tuner_recipes: async (args) => {
            const query = text(args.query, 80);
            const found = findRecipes(query);
            const lang = f.lang?.() ?? 'en';
            if (!found.length) {
                return {
                    found: 0,
                    note: `No known recipe for "${query}". Work it out from tuner_calibration (code, choices, description) and say how sure that is — never a value from a name alone.`,
                };
            }
            // The open BIN's values for every step, when one is open; the recipe alone otherwise.
            const refusal = f.calibrationRefusal?.(false) ?? null;
            const items = new Map<string, CalibrationItem>();
            if (!refusal && f.calibrationFind) {
                for (const name of new Set(found.flatMap(recipeParams))) {
                    const [it] = (await f.calibrationFind(name, 1)).filter(i => i.name === name);
                    if (it) items.set(name, it);
                }
            }
            const quantised = new Map<string, Quantised>();
            for (const s of found.flatMap(r => [...r.steps, ...(r.choose?.options.flatMap(o => o.steps) ?? [])])) {
                const key = `${s.param}=${s.set ?? s.fill}`;
                if (!quantised.has(key)) quantised.set(key, (await f.calibrationQuantise?.(s.param, (s.set ?? s.fill)!)) ?? null);
            }
            const at = (s: RecipeStep) => stepNow(s, items.get(s.param), quantised.get(`${s.param}=${s.set ?? s.fill}`) ?? null, lang);
            return {
                found: found.length,
                openBin: refusal ? `Not compared: ${refusal}` : 'Compared with the open session\'s BIN.',
                recipes: found.map((r: Recipe) => ({
                    id: r.id,
                    title: say(r.title, lang),
                    summary: say(r.summary, lang),
                    checkedOn: r.software,
                    grade: r.grade,
                    gradeWhy: say(r.gradeWhy, lang),
                    steps: r.steps.map(at),
                    ...(r.choose ? {
                        ask: say(r.choose.question, lang),
                        options: r.choose.options.map(o => ({ when: say(o.when, lang), steps: o.steps.map(at) })),
                    } : {}),
                    sources: r.sources.map(s => say(s, lang)),
                    unverified: say(r.unverified, lang),
                })),
                note: 'Each step is staged with tuner_calibration_edit (its `edit` arguments), one read-back and yes per step. Ask the owner the `ask` question; never pick an option for them. Say the grade and what is unverified with the recipe.',
            };
        },

        tuner_save: async (args) => {
            if (!f.save || !f.saveSummary) throw new Error('This build cannot save for the assistant.');
            const refusal = f.saveRefusal?.() ?? null;
            if (refusal) throw new Error(refusal);
            const what = f.saveSummary();
            if (!what) throw new Error('No session is open. tuner_sessions and tuner_open_session open one.');
            if (!what.items.length) return { saved: false, session: what.session, reason: 'Nothing to save: everything in this session is already on this device.' };
            if (args.confirmed !== true) {
                throw askedOrReadBack('saved', `Save ${what.session}${what.name && what.name !== `Session ${what.session}` ? ` (${what.name})` : ''}: ${what.items.join('; ')}?`);
            }
            const outcome = await f.save();
            if (outcome === 'no-base') throw new Error(`${what.session} has no BASE, so there is nothing to save a tune against. A BASE is read off the car or picked on the session's row, on the screen.`);
            if (outcome === 'nothing') return { saved: false, session: what.session, reason: 'The screen had nothing to write after all; nothing changed.' };
            return {
                saved: true, session: what.session, kept: what.items,
                note: 'Saved on this device. Say what was kept. The car is unchanged — WRITE is done by a person on the screen. tuner_sync_upload sends it to the cloud.',
            };
        },

        tuner_sync_upload: async (args) => {
            if (!f.syncUpload || !f.syncPending) throw new Error('This build has no cloud to send to.');
            if (f.running()) throw new Error('A log is recording. Send to the cloud parked, with the log stopped (read the stop back to the driver first).');
            const refusal = f.syncRefusal?.() ?? null;
            if (refusal) throw new Error(refusal);
            const pending = f.syncPending();
            if (!pending.length) return { sent: 0, note: 'Nothing to send: every session on this device matches its cloud copy.' };
            const label = (s: SessionSummary) => `#${s.seq}${s.label !== `Session #${s.seq}` ? ` ${s.label}` : ''}`;
            const list = pending.slice(0, 6).map(label).join(', ');
            // Sessions the owner chose to send over another device's newer copy, by number.
            const wanted = Array.isArray(args.overwrite) ? args.overwrite.map(x => String(x).replace(/^#/, '').trim()) : [];
            const overwrite = pending.filter(s => wanted.includes(String(s.seq)));
            if (wanted.length && overwrite.length !== wanted.length) {
                throw new Error(`overwrite names a session that is not waiting to be sent: ${wanted.filter(w => !overwrite.some(s => String(s.seq) === w)).map(w => `#${w}`).join(', ')}.`);
            }
            if (args.confirmed !== true) {
                const line = `Send ${pending.length} session${pending.length > 1 ? 's' : ''} to the cloud: ${list}${pending.length > 6 ? ', …' : ''}?`;
                throw overwrite.length
                    ? readBackFirst('sent', `${line} ${overwrite.map(label).join(', ')} replace${overwrite.length === 1 ? 's' : ''} the newer cloud copy another device sent, and that copy is gone.`)
                    : askedOrReadBack('sent', line);
            }
            const r = await f.syncUpload(overwrite.map(s => s.id));
            if ('skipped' in r) {
                return r.skipped === 'signed-out'
                    ? { sent: 0, note: 'Not sent: the sign-in for the cloud has expired on this device. On the screen, SYNC offers to sign in on m3 again.' }
                    : { sent: 0, note: 'Nothing to send: every session on this device matches its cloud copy.' };
            }
            const stale = r.stale ?? [];
            return {
                sent: r.sent, failed: r.failed,
                ...(r.firstError ? { error: r.firstError } : {}),
                ...(stale.length ? {
                    notSent: stale.map(s => ({ session: `#${s.seq}`, name: s.label, newerCopySent: s.storeSyncedAt ? localTime(s.storeSyncedAt) : 'since' })),
                } : {}),
                note: stale.length
                    ? 'Some were not sent: another device sent a newer copy since. Ask the owner which to keep — bring the cloud copy back (tuner_cloud_restore), or send this one over it (overwrite with its number, read back first).'
                    : r.failed ? 'Some did not land; they stay marked to send, and SYNC (or this tool) tries them again.' : 'Sent. The copies on this device are unchanged.',
            };
        },

        tuner_cloud_sessions: async (args) => {
            if (!f.cloudSessions) throw new Error('This build has no cloud.');
            const refusal = f.syncRefusal?.() ?? null;
            if (refusal) throw new Error(refusal);
            const all = [...await f.cloudSessions()].sort((a, b) => b.syncedAt - a.syncedAt);
            const query = text(args.query, 60).toLowerCase().replace(/^#/, '');
            const hits = query ? all.filter(s => s.name.toLowerCase().includes(query) || (s.local !== null && String(s.local) === query)) : all;
            const limit = Math.min(Math.max(Math.trunc(num(args.limit) ?? 15), 1), 50);
            return {
                total: all.length, shown: Math.min(hits.length, limit),
                sessions: hits.slice(0, limit).map(s => ({
                    ref: s.ref, name: s.name,
                    created: localTime(s.createdAt), synced: localTime(s.syncedAt),
                    state: s.status ?? 'unknown', tune: s.hasTune, log: s.logPoints,
                    onThisDevice: s.local !== null ? `#${s.local}` : false,
                })),
            };
        },

        tuner_cloud_restore: async (args) => {
            if (!f.cloudRestore || !f.cloudSessions) throw new Error('This build has no cloud.');
            if (f.running()) throw new Error('A log is recording. Bring a session back parked, with the log stopped.');
            const refusal = f.syncRefusal?.() ?? null;
            if (refusal) throw new Error(refusal);
            const ref = text(args.ref, 80);
            if (!ref) throw new Error('Say which cloud session: its ref from tuner_cloud_sessions.');
            const target = (await f.cloudSessions()).find(s => s.ref === ref);
            if (!target) throw new Error(`No cloud session with ref "${ref}". tuner_cloud_sessions lists them.`);
            const blocked = f.cloudRestoreRefusal?.(ref) ?? null;
            if (blocked) throw new Error(blocked);
            if (args.confirmed !== true) {
                const replaces = target.local !== null ? ` It replaces #${target.local} on this device with the cloud copy.` : ' This device does not have it yet.';
                throw new Error(`Not brought back. Read it back to the owner first — "Bring ${target.name} (sent ${localTime(target.syncedAt)}) from the cloud into this device?${replaces}" — and call again with confirmed: true only after a clear yes.`);
            }
            await f.cloudRestore(ref);
            return {
                restored: true, name: target.name,
                note: 'On this device now. tuner_sessions finds it and tuner_open_session opens it.',
            };
        },

        tuner_new_session: async (args) => {
            if (!f.newSession || !f.sessions) throw new Error('This build cannot start a session for the assistant.');
            if (f.running()) throw new Error('A log is recording. A new session comes after it stops (read the stop back to the driver first).');
            const all = f.sessions();
            const from = args.from === undefined || args.from === null || args.from === '' ? null
                : String(args.from).replace(/^#/, '').trim();
            const parent = from === null ? null : all.find(s => String(s.seq) === from) ?? null;
            if (from !== null && !parent) throw new Error(`No session #${from} on this device. tuner_sessions lists them.`);
            if (parent && !parent.hasBase) throw new Error(`#${parent.seq} has no BIN to start from. Without one, a new session starts empty (no from).`);
            const discard = args.discard === true;
            const refusal = f.openRefusal?.(discard) ?? null;
            if (refusal) throw new Error(refusal);
            const lost = discard ? (f.unsavedWork?.() ?? f.saveSummary?.()?.items ?? []) : [];
            const mode = text(args.mode, 12).toUpperCase() || null;
            const what = (parent
                ? `Start a new session from #${parent.seq} (NEXT: the bytes in the car and its settings, none of its unsaved edits)`
                : 'Start a new, empty session (it needs a BIN: read off the car or picked, on the screen)')
                + (mode ? ` in ${mode} mode` : '');
            if (args.confirmed !== true) {
                throw lost.length
                    ? readBackFirst('started', `${what}? This drops what is not saved in the open session: ${lost.join('; ')}.`)
                    : askedOrReadBack('started', `${what}?`);
            }
            if (lost.length && !discard) throw new Error('The open session has unsaved work. Say discard: true (read back what is lost first), or save it first.');
            const r = await f.newSession(parent?.id ?? null, mode ?? undefined);
            if ('refused' in r) throw new Error(r.refused);
            return {
                started: true, session: `#${r.seq}`, name: r.label, from: parent ? `#${parent.seq}` : null, ...(mode ? { mode } : {}),
                note: r.inherited
                    ? 'Open on the screen, starting from that session: nothing of its unsaved work came with it. Changes made now are this session\'s.'
                    : 'Open on the screen, empty. Its BIN is read off the car or picked on the screen.',
            };
        },

        tuner_discard_edits: async (args) => {
            if (!f.discardEdits || !f.calibrationFind) throw new Error('This build cannot drop edits for the assistant.');
            if (f.running()) throw new Error('A log is recording. Edits are dropped parked, with the log stopped.');
            const refusal = f.calibrationRefusal?.(true) ?? null;
            if (refusal) throw new Error(refusal);
            const unsaved = f.saveSummary?.()?.items.filter(i => /calibration edit/.test(i)) ?? [];
            if (!unsaved.length) return { discarded: 0, note: 'No calibration edits are staged.' };
            if (args.confirmed !== true) throw askedOrReadBack('dropped', `Drop ${unsaved.join('; ')}?`);
            const n = f.discardEdits();
            return {
                discarded: n,
                note: 'Dropped from the CALIBRATION tab. Undo on that tab brings them back while this session stays open; the BIN was never changed by them.',
            };
        },

        tuner_ram: async (args) => {
            if (!f.ramFind) throw new Error('This build cannot look RAM up for the assistant.');
            const query = text(args.query, 60);
            if (!query) throw new Error('Say what to look for: part of a name (evan, p_saug) or an address (DAT_00ffd1a2, 0xFFD1A2).');
            const limit = Math.min(Math.max(Math.trunc(num(args.limit) ?? 10), 1), 30);
            const hits = await f.ramFind(query, limit);
            if (!hits.length) return { found: 0, note: `No RAM symbol named or at "${query}". Try part of the name.` };
            return {
                found: hits.length,
                ram: hits.map(h => ({
                    name: h.name,
                    address: `${h.bank} 0x${h.address.toString(16).toUpperCase()}`,
                    observe: h.observable
                        ? `DAT_00${h.address.toString(16).padStart(6, '0')}`
                        : (h.bank === 'slave' ? 'no: slave RAM cannot be read over DS2 on this calibration' : 'no: outside the RAM the DME serves (0xFF8000-0xFF8FFF, 0xFFD000-0xFFEFFF)'),
                    readers: h.readers,
                    ...(h.writes.length ? { setBy: h.writes.map(w => `${w.in}: ${w.value}`) } : {}),
                })),
                note: 'observe is the address to give tuner_plan in watch. How wide it is (1, 2 or 4 bytes) comes from the code that sets it; when unsure, read 2 and say the reading is a guess.',
            };
        },

        tuner_open_session: async (args) => {
            if (!f.sessions || !f.openSession) throw new Error('This build cannot open a session for the assistant.');
            const all = f.sessions();
            const wanted = typeof args.session === 'number' ? String(args.session) : text(args.session, 60);
            const key = wanted.replace(/^#/, '').trim();
            if (!key) throw new Error('Say which session: its number (978 or #978) or its name.');
            const bySeq = /^\d+$/.test(key) ? all.find(s => s.seq === Number(key)) : undefined;
            const byLabel = bySeq ? [] : all.filter(s => s.label.toLowerCase() === key.toLowerCase());
            if (!bySeq && byLabel.length > 1) throw new Error(`${byLabel.length} sessions are named "${key}": #${byLabel.map(s => s.seq).join(', #')}. Say the number.`);
            const target = bySeq ?? byLabel[0];
            if (!target) throw new Error(`No session ${/^\d+$/.test(key) ? `#${key}` : `"${key}"`} on this device. tuner_sessions lists them.`);
            if (target.open) return { opened: false, reason: 'It is already the open session.', session: brief(target) };
            const discard = args.discard === true;
            const refusal = f.openRefusal?.(discard) ?? null;
            if (refusal) throw new Error(refusal);
            const lost = discard ? (f.unsavedWork?.() ?? f.saveSummary?.()?.items ?? []) : [];
            if (lost.length && args.confirmed !== true) {
                throw readBackFirst('opened', `Open #${target.seq} without saving? This drops what is not saved in the open session: ${lost.join('; ')}.`);
            }
            const withBase = await f.openSession(target.id);
            return {
                opened: true,
                session: brief(target),
                note: withBase
                    ? 'Open on the screen, its BASE loaded (and its log, if it has one). The tabs that need a BIN are open now; tuner_show brings one forward, tuner_status says which.'
                    : 'Open on the screen, but it has no BASE yet, so only STARTUP is open. A BIN is picked on its row, on the screen.',
            };
        },

        tuner_plan: async (args) => {
            if (!f.notebook || !f.notebookAdd) throw new Error('This build has no notebook.');
            const book = await f.notebook({ fetch: true });
            const { plan, heads, forked } = currentPlan(book.entries);
            const purpose = text(args.purpose, 300);
            // No purpose: a read.
            if (!purpose) {
                return {
                    plan: plan ? planBrief(plan) : null,
                    ...(forked ? { fork: heads.map(planBrief), note: 'Two rewrites of one plan are open. Put both to the driver and let them choose (tuner_finding kind status, to withdrawn, on the other); never pick.' } : {}),
                    stepsDone: Object.fromEntries(stepCounts(book.entries, book.run)),
                    ...(plan ? {} : { note: 'No plan yet. Write one with purpose and steps once the owner agrees to it.' }),
                };
            }
            // A plan is what a run is OF, so it is frozen for as long as one records.
            if (f.running()) throw new Error('A log is recording, and the plan it runs to cannot change under it. Stop it first (read it back to the driver), then write the plan.');
            if (forked) throw new Error('Two rewrites of the current plan are open. Ask the driver which to drive by, set the other aside (tuner_finding kind status, to withdrawn), then rewrite.');
            const steps = stepsFromArgs(args.steps);
            // Addresses, checked as the OBSERVE panel checks them. Omitted: the current plan's stay.
            let watch: PlanWatch[] | undefined = plan?.body.kind === 'plan' ? plan.body.watch : undefined;
            if (Array.isArray(args.watch)) {
                const probe: ObservePlan = {
                    title: purpose,
                    reads: args.watch.slice(0, OBSERVE_MAX_READS + 1).map(r => {
                        const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
                        const address = typeof o.address === 'number' ? o.address : parseAddress(String(o.address ?? '')) ?? NaN;
                        return { address, count: num(o.bytes) ?? 2, every: (num(o.every) ?? 2) as ObservePlan['reads'][number]['every'], label: text(o.label, 60) };
                    }),
                    steps: steps.map(x => x.do),
                };
                const problems = probe.reads.length ? planProblems(probe) : [];
                if (problems.length) throw new Error(`The plan was not written: ${problems.join(' ')}`);
                watch = probe.reads.map(r => ({ address: watchKey(r.address), bytes: r.count, every: r.every, ...(r.label ? { label: r.label } : {}) }));
            }
            const body: NotebookBody = {
                kind: 'plan', v: nextPlanVersion(book.entries),
                ...(plan ? { re: plan.id } : {}),
                purpose,
                ...(text(args.hypothesis, 2000) ? { hypothesis: text(args.hypothesis, 2000) } : {}),
                ...(text(args.criteria, 2000) ? { criteria: text(args.criteria, 2000) } : {}),
                steps,
                ...(watch?.length ? { watch } : {}),
            };
            const [entry] = await f.notebookAdd([{ by: 'chat', body }]);
            // With addresses, it is also the plan on the OBSERVE screen, and asks for OBSERVE.
            let modeRefusal: string | null = null;
            const onScreen = watch?.length && entry ? observeFromPlanEntry(entry) : null;
            if (onScreen) {
                f.setObservePlan(onScreen);
                modeRefusal = f.enterObserve();
            }
            return {
                written: `plan v${(body as { v: number }).v}`,
                ...(plan?.body.kind === 'plan' ? { rewrites: `v${plan.body.v}` } : {}),
                steps: steps.length,
                ...(onScreen ? {
                    watch: watch!.map(w => w.address),
                    expectedHz: Number(observeHz(onScreen).toFixed(2)),
                    mode: modeRefusal ? 'not OBSERVE' : 'OBSERVE',
                    ...(modeRefusal ? { modeNote: `The plan is on the OBSERVE tab, but the session is not in OBSERVE mode: ${modeRefusal}` } : {}),
                } : {}),
                next: 'Read it back to the driver before the drive: whose plan it is, its version, its steps. Ask whether they are ready before tuner_start_log.',
            };
        },

        tuner_note: async (args) => {
            if (!f.notebook || !f.notebookAdd) throw new Error('This build has no notebook.');
            const words = text(args.text, 2000);
            if (!words) throw new Error('Say the driver\'s words, as they said them.');
            const book = await f.notebook();
            const s = f.samples();
            // On the log's clock: now, while a log records; or a moment of the run on screen, parked.
            let run: number | null = null;
            let t: number | null = null;
            const at = num(args.at_log_time);
            if (f.running() && s?.live && book.run !== null) { run = book.run; t = Math.max(0, s.nowLogTime); }
            else if (at !== undefined && book.run !== null) { run = book.run; t = Math.max(0, at); }
            await f.notebookAdd([{ by: 'driver', body: { kind: 'note', run, t, text: words, via: 'voice' } }]);
            return { kept: true, at: run === null || t === null ? 'not tied to a moment of a run' : `run ${run}, ${Math.round(t * 10) / 10} s` };
        },

        tuner_finding: async (args) => {
            if (!f.notebook || !f.notebookAdd) throw new Error('This build has no notebook.');
            if (f.running()) throw new Error('A log is recording. Findings are written parked; keep the driver\'s words now with tuner_note, and write this after STOP.');
            const kind = text(args.kind, 10);
            const words = text(args.text, 2000);
            const re = text(args.re, 64);
            let by: NotebookAuthor = 'chat';
            let body: NotebookBody;
            switch (kind) {
                case 'fact':
                    body = { kind: 'fact', text: words, evidence: evidenceFromArgs(args.evidence) as Evidence };
                    break;
                case 'read': {
                    const ev = evidenceFromArgs(args.evidence);
                    body = { kind: 'read', text: words, sure: text(args.sure, 4) as 'low', ...(ev ? { evidence: ev } : {}), ...(re ? { re } : {}) };
                    break;
                }
                case 'ask': {
                    const about = evidenceFromArgs(args.about);
                    body = { kind: 'ask', to: (text(args.to, 10) || 'driver') as NotebookAuthor, text: words, ...(about ? { about } : {}) };
                    break;
                }
                case 'answer': {
                    // An answer to a question put to the driver is the driver's words, relayed.
                    const book = await f.notebook();
                    const ask = book.entries.find(e => e.id === re);
                    if (!ask || ask.body.kind !== 'ask') throw new Error(`No question with id "${re}". tuner_cowork lists the open ones.`);
                    if (ask.body.to === 'driver' || ask.body.to === 'owner') by = 'driver';
                    body = { kind: 'answer', re, text: words };
                    break;
                }
                case 'status':
                    body = { kind: 'status', re, to: text(args.status, 10) as 'withdrawn' };
                    break;
                default:
                    throw new Error('kind must be fact, read, ask, answer or status.');
            }
            const [entry] = await f.notebookAdd([{ by, body }]);
            return {
                written: kind, id: entry?.id,
                ...(kind === 'read' && re ? { note: 'The entry it disagrees with stays, and now reads DISPUTED. Nothing was overwritten.' } : {}),
                ...(kind === 'ask' ? { note: 'Put it to the driver when they are parked, or before the next drive.' } : {}),
            };
        },

        tuner_cowork: async (args) => {
            if (!f.notebook) throw new Error('This build has no CO-WORK.');
            const book = await f.notebook({ fetch: true });
            const { plan, heads, forked } = currentPlan(book.entries);
            // Each step of the plan against the run on screen: how often it is marked done (any order),
            // and where the log shows its conditions held — candidates for the assistant to judge and
            // mark (tuner_mark with at_log_time), never marked by the tab itself.
            const counts = stepCounts(book.entries, book.run);
            const rows = f.runRows?.() ?? null;
            const steps = plan?.body.kind === 'plan' ? plan.body.steps.map(st => {
                const holds = rows ? stepHolds(rows, st) : [];
                return {
                    n: st.n, do: st.do, done: counts.get(st.n) ?? 0, of: st.times ?? 1, complete: stepDone(st, counts),
                    ...(holds.length ? { candidates: holds.slice(-8) } : {}),
                };
            }) : [];
            const only = num(args.run);
            const limit = Math.min(Math.max(Math.trunc(num(args.limit) ?? 60), 1), 200);
            const shown = book.entries
                .filter(e => e.body.kind !== 'plan')
                .filter(e => only === undefined || entryRun(e) === only);
            return {
                runOnScreen: book.run,
                runs: book.runs,
                plan: plan ? planBrief(plan) : null,
                ...(forked ? { fork: heads.map(planBrief), forkNote: 'Two rewrites of one plan are open: put both to the driver, never pick.' } : {}),
                steps,
                openQuestions: openAsks(book.entries).map(e => entryBrief(e, book.entries)),
                entries: shown.slice(-limit).map(e => entryBrief(e, book.entries)),
                ...(book.entries.length === 0 ? { note: 'Nothing written in this session\'s CO-WORK yet.' } : {}),
            };
        },

        tuner_display: async (args) => {
            if (!f.display) throw new Error('This build cannot show CO-WORK.');
            const view = typeof args.view === 'string' ? args.view.trim().toLowerCase() : '';
            if (!['target', 'steps', 'values', 'graph', 'off'].includes(view)) throw new Error('view is target, steps, values, graph or off.');
            const step = num(args.step);
            const channels = Array.isArray(args.channels) ? args.channels.map(c => text(c, 40)).filter((c): c is string => !!c).slice(0, 6) : undefined;
            const refused = f.display(view as 'target' | 'steps' | 'values' | 'graph' | 'off', { ...(step !== undefined ? { step } : {}), ...(channels ? { channels } : {}) });
            if (refused) throw new Error(refused);
            return { showing: view === 'off' ? 'the tab\'s own picture' : view, ...(step !== undefined ? { step } : {}), ...(channels ? { channels } : {}) };
        },

        tuner_mark: async (args) => {
            // A step done earlier — found afterwards in the data (tuner_cowork's candidates) or in the
            // driver's words — goes into CO-WORK on the run's clock. No mark goes into the log for it:
            // the sample is past. Steps are marked in any order, as often as they happen.
            const at = num(args.at_log_time);
            if (at !== undefined) {
                if (!f.notebook || !f.notebookAdd) throw new Error('This build has no CO-WORK.');
                const n = num(args.step);
                if (n === undefined) throw new Error('at_log_time marks a step done: give step as well.');
                const book = await f.notebook();
                const { plan } = currentPlan(book.entries);
                if (!plan || plan.body.kind !== 'plan') throw new Error('There is no plan in CO-WORK to mark a step of.');
                const st = plan.body.steps.find(x => x.n === n);
                if (!st) throw new Error(`No step ${n}: the plan has steps 1 to ${plan.body.steps.length}.`);
                if (book.run === null) throw new Error('No run is on screen to mark a step in.');
                const added = await f.notebookAdd([{ by: 'chat', body: { kind: 'step', run: book.run, t: Math.max(0, at), n } }]);
                const counts = stepCounts([...book.entries, ...added], book.run);
                return { marked: true, step: n, run: book.run, at_log_time: at, done: counts.get(n) ?? 0, of: st.times ?? 1, complete: stepDone(st, counts) };
            }
            if (!f.running()) return { marked: false, reason: 'No log is recording. To mark a step done after the fact, give step and at_log_time.' };
            // The steps of the notebook's plan when there is one — a VE drive has a plan too — and the
            // OBSERVE screen's otherwise. They are the same steps when the plan has addresses.
            const book = f.notebook ? await f.notebook().catch(() => null) : null;
            const noted = book ? currentPlan(book.entries).plan : null;
            const plan: ObservePlan = noted?.body.kind === 'plan'
                ? { title: noted.body.purpose, reads: [], steps: noted.body.steps.map(x => x.do) }
                : f.observePlan();
            const step = num(args.step);
            const steps = activeSteps(plan);
            let label: string;
            if (step !== undefined) {
                if (!Number.isInteger(step) || step < 1 || step > steps.length) {
                    throw new Error(steps.length ? `No step ${step}: the plan has steps 1 to ${steps.length}.` : 'The plan has no steps; mark with a label instead.');
                }
                // The panel's own mark for that step, so its checklist ticks the step off.
                label = stepMark(plan, step - 1);
            } else {
                label = text(args.label, 120);
                if (!label) throw new Error('Say what to mark: a label, or step with the step number.');
            }
            f.mark(label);
            return { marked: true, label, note: 'On the next sample, which arrives within a quarter of a second.' };
        },
    };
}
