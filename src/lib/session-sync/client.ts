// `import type` throughout for the types: Node's type stripping cannot tell a type-only named
// import from a value one, and `verify:session-wire` loads this module. Same reason as
// rfKorrTuner.ts:3.
import type { LogDataPoint } from '@/lib/types';
import type { TuningSession, SessionBinariesRecord, SessionLogRecord } from '@/lib/db/schema';
import { getSessionLogRecord, getSessionBinaries, putSessionRaw } from '@/lib/db/sessionRepository';
import { isPreviewBuild } from './owner-sync';
import { ownerApi, signedInBefore } from './ownerApi';
import { addEntries, markSent, unsentEntries } from '@/lib/notebook/store';
import type { NotebookEntry } from '@/lib/notebook/rules';
import { previewNoticeAcknowledged } from './preview-notice';

/**
 * Syncing a session to the deployment's store, and back.
 *
 * ## Why a server at all
 *
 * A log is recorded on a phone, in a car. Every way of getting it onto a desk afterwards runs
 * through a share sheet and a cable. IndexedDB keeps it safe on the phone; it does not get it
 * anywhere else. A browser cannot write to a server without an HTTP request, so there is an
 * endpoint — but that is the whole of the API's job, and it should be nothing more.
 *
 * ## Why the session, and not a "run"
 *
 * The first version of this invented a second data model: a session re-encoded into a CSV plus a
 * dozen hand-picked metadata columns, with a mapping between the two to keep in step forever. That
 * was work in exchange for a downgrade. A CSV is a log and nothing else — not the BASE it was
 * recorded against, not the tune, not the filter settings that produced it — so what came back was
 * strictly less than what went up.
 *
 * This sends the three IndexedDB stores as they are: the TuningSession record, its LogDataPoint[],
 * and its two binaries. Nothing is re-encoded and nothing is dropped, so a session can come BACK —
 * which is the thing that makes a server copy worth having. Record on the phone, finish at the desk.
 *
 * ## What it is not
 *
 * Not automatic, and not a replacement for the local copy. A session is synced when the driver says
 * so, which means the failure mode of a garage with no signal is a button that reports an error
 * rather than a background task that quietly gave up. Nothing here deletes anything locally.
 */

/**
 * Whether this build talks to a store at all — a fact about the build, not a setting.
 *
 * True on ACW and nowhere else. Production is local-complete (its privacy policy says so,
 * and `sessionSync` is `preview-only` in the registry for that reason); staging is main unmodified
 * and has no `/api`; the dev server has no backend. So every network function below returns early
 * on anything but ACW, and those builds make no sync request of any kind.
 *
 * There is no token and nothing to configure. ACW sits behind the owner gate, which put a
 * session cookie on this origin when the owner arrived from m3; every request here is same-origin
 * and carries it (owner-sync.ts). The shared token that used to be baked into the ACW HTML, and
 * the `localStorage` override a bench rig wrote by hand, are gone — the first was readable by
 * anyone who could load the page, and the second pointed a device at a store by hand-typed secret.
 */
export const canSync = (): boolean => isPreviewBuild();

/**
 * Why a store request did not land, in the words the SYNC controls show.
 *
 * A kind as well as a message, because the kinds want different responses: `expired` is fixed by
 * signing in again, `signIn` by signing in at all (nobody ever has on this device — the ACW build is
 * open to everyone, and these controls are for those who have bought MOROMI: AI features), `tooLarge` by nothing short of a shorter drive, `offline`/`unreachable`/`failed`
 * by trying again — which is what the controls offer — and `notice` by confirming the first-run
 * dialog, which is modal, so no control should ever show it.
 */
export class SyncError extends Error {
    // Declared and assigned rather than a `readonly kind` parameter property: `verify:session-wire`
    // loads this module through Node's type stripping, which cannot erase that syntax.
    readonly kind: 'expired' | 'signIn' | 'unreachable' | 'tooLarge' | 'conflict' | 'stale' | 'offline' | 'failed' | 'notice';
    /** `stale`: when the store's newer copy was sent. */
    readonly storeSyncedAt?: number;
    constructor(kind: SyncError['kind'], message: string, storeSyncedAt?: number) {
        super(message);
        this.kind = kind;
        this.storeSyncedAt = storeSyncedAt;
    }
}

/**
 * Why nothing may go to the store from this page yet, or null when it may.
 *
 * Two answers. A build with no store; and, on ACW, a notice not yet confirmed — the first-run
 * dialog says what is sent and why, and until it has been pressed nothing is (preview-notice.ts).
 * Asked before every request below, so no path in this file reaches the network first.
 */
function refusal(): SyncError | null {
    if (!canSync()) return new SyncError('failed', 'This build has no store.');
    if (!previewNoticeAcknowledged()) {
        return new SyncError('notice', 'Nothing is sent until the notice in the first-run dialog is confirmed. Nothing here was lost.');
    }
    return null;
}

/**
 * One same-origin call to this deployment's API. Resolves with the data or throws a SyncError.
 *
 * Built on owner-sync's `api()`, which never throws; this is the half that turns its result into
 * the sentence a control can show. The server's own message is kept where it has one — it is the
 * useful half of a per-part 413, which knows which part was too big.
 */
export async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const refused = refusal();
    if (refused) throw refused;
    // Through the gate's question first (ownerApi.ts): without a sign-in, no request leaves at all.
    const r = await ownerApi<T & { error?: string }>(path, init);
    if (r.ok) return r.data as T;
    if (r.refused === 'signed-out' && !signedInBefore()) {
        throw new SyncError('signIn', 'Sign in to use SYNC. When you are not signed in, nothing is sent. Nothing here was lost.');
    }
    if (r.refused === 'unknown') {
        markGate('unknown');
        throw new SyncError('unreachable', 'This device could not be confirmed just now — the sign-in service did not answer. Nothing was sent, and nothing here was lost.');
    }
    // Told apart from a status, not from `data`: a 204 and a proxy's HTML both come back null.
    const detail = typeof r.data?.error === 'string' ? r.data.error : null;
    if (r.expired) {
        markGate('expired');
        throw new SyncError('expired', 'Signed out of the ACW build — sign in again to sync. Nothing here was lost.');
    }
    // The gate's own refusal: it could not ask m3 who this is (m3 down, or the gate's client secret
    // no longer matching m3's). Not this device's fault and not fixed by signing in, so it is not
    // `expired` — and "unavailable", the gate's word for it, told the driver nothing.
    if (r.status === 503) {
        markGate('unknown');
        throw new SyncError('unreachable', 'The store could not confirm this device just now — the sign-in service did not answer. Nothing here was lost.');
    }
    if (r.tooLarge) {
        throw new SyncError('tooLarge', detail && detail !== 'too_large' ? detail : 'Too large to send — the store takes rows up to 1.9 MB.');
    }
    if (r.status === 409 && detail === 'newer_in_store') {
        const at = (r.data as { syncedAt?: unknown } | null)?.syncedAt;
        const when = typeof at === 'number' ? new Date(at).toLocaleString() : 'since';
        throw new SyncError('stale', `A newer copy was sent from another device (${when}). Not sent: bring that copy back, or send this one over it.`, typeof at === 'number' ? at : undefined);
    }
    if (r.status === 409) throw new SyncError('conflict', 'That id belongs to another account’s record and cannot be replaced.');
    if (r.status === 0) throw new SyncError('offline', 'No connection to the store.');
    throw new SyncError('failed', detail ?? `Request failed (HTTP ${r.status}).`);
}

/**
 * Listeners for what a store request found out about the gate — signed out (401), or unable to
 * confirm anyone (503) — so the SYNC control and the re-auth chip change the moment a request finds
 * out rather than on the next status poll. See useGateStatus.
 */
type GateNews = 'expired' | 'unknown';
const gateListeners = new Set<(state: GateNews) => void>();
export function onGateState(listener: (state: GateNews) => void): () => void {
    gateListeners.add(listener);
    return () => { gateListeners.delete(listener); };
}
export function markGate(state: GateNews): void {
    for (const listener of gateListeners) listener(state);
}

// --- What is outstanding -------------------------------------------------------------------------

/**
 * What a stored copy would have to match to still be current.
 *
 * Not a hash of the whole session: `TuningSession` has no `updatedAt`, and half its fields change
 * for reasons a stored copy does not care about (a rename is not a reason to re-send 128 KB over
 * cellular). These are the ones that mean the stored copy is now describing something else — a BASE
 * was chosen or re-read, a log was recorded, a tune was produced, it reached the ECU, or it stopped
 * being a draft.
 *
 * `baseSha256` is in here for a reason that only shows up on a second read: it is hashed from the
 * bytes on every `setSessionBase`, so re-reading the ECU into the same session changes it. Without
 * it, a session synced once with BASE #1 would never be offered again after BASE #2 replaced it.
 */
/**
 * Whether a stored log is worth sending: any sample of any kind, in the current run or an earlier one.
 *
 * Sent when there is EITHER kind of sample, matching `saveResearchRun`'s own rule: a run whose
 * projection came out empty must not take its raw samples down with it. Every sample kind has to be
 * named here. This mirrors the rule in `nextLogRecord`, which decides what a record HOLDS, and it
 * has already gone wrong twice by copying an incomplete enumeration: an idle run whose projection
 * came out empty would have uploaded a session with no log, and so would a micro-throttle one.
 * Exported so verify:session-wire tests this rule rather than a copy of it.
 */
export const logWorthSending = (log: SessionLogRecord | null | undefined): boolean =>
    !!log && ((log.data?.length ?? 0) > 0
        || (log.inertia?.length ?? 0) > 0 || (log.idle?.length ?? 0) > 0 || (log.lls?.length ?? 0) > 0
        || (log.runs?.length ?? 0) > 0);

export const sessionFingerprint = (s: TuningSession): string =>
    `${s.baseSha256 ?? '-'}|${s.sha256 ?? '-'}|${s.logPointCount}|${s.flashHistory.length}|${s.status}`
    // Only when there is more than one run, so every session sent before runs existed keeps the
    // fingerprint it was sent with and is not offered again for nothing.
    + ((s.logRuns ?? 0) > 1 ? `|r${s.logRuns}` : '')
    // Likewise only once its notebook has been written in: a note or a plan written after the last
    // send makes the session outstanding, so SYNC carries it.
    + (s.notebookAt ? `|n${s.notebookAt}` : '');

/**
 * Whether this session is worth sending and has not been sent as it now stands.
 *
 * The gate exists to keep the control honest: without one, a fresh empty draft counts as outstanding
 * and the button reads "1 waiting" from the moment the app opens, which is a badge nobody reads.
 *
 * **It used to be `hasLog || sha256`, and that was wrong about the most valuable session there is.**
 * A session holding only a BASE just read off the car has no log and no tune, so it could never be
 * synced — reported from the car as "SAVE and SYNC do nothing when all I have is a VIN". Those 64 KB
 * are bytes that exist nowhere else in the world until they are sent, and they are the whole input
 * to a write test. An empty draft is one with no BASE either; that is what this now excludes, and
 * it is what the original guard meant.
 */
export const needsSync = (s: TuningSession): boolean =>
    (s.hasLog || !!s.sha256 || !!s.baseSha256) && s.syncedFingerprint !== sessionFingerprint(s);

// --- Codec ------------------------------------------------------------------------------------
// gzip via the platform. CompressionStream is in every browser that can run the rest of this app —
// Chrome 80+, and the DME link needs Chrome anyway. A pako-sized dependency to compress something
// that crosses a cellular link once would be the wrong trade in both directions.

// Exported, not copied, for the diagnostics uploader next door. There is exactly one right way to
// get bytes over this API — gzip, then base64 in 0x8000-byte slices — and two
// implementations of it would be two chances to get the base64 chunking wrong on the payload that
// is big enough to matter.
export async function gzipJson(value: unknown): Promise<Uint8Array> {
    const stream = new Blob([JSON.stringify(value)]).stream()
        .pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function gunzipJson<T>(bytes: Uint8Array<ArrayBuffer>): Promise<T> {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return JSON.parse(await new Response(stream).text()) as T;
}

/**
 * base64 in fixed-size chunks.
 *
 * `String.fromCharCode(...bytes)` on a 200 KB array is a 200,000-argument call and V8 throws
 * RangeError somewhere above ~120k. The session that triggers that is a long drive — precisely the
 * one worth keeping.
 */
export function toBase64(bytes: Uint8Array): string {
    const CHUNK = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    return btoa(binary);
}

export function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
}

/**
 * ArrayBuffers cannot survive JSON, so the images travel base64'd inside the binaries part.
 *
 * `car` is the session's CAR IMAGE (SessionBinariesRecord.carBinaryBuffer) and is OPTIONAL in both
 * directions: a copy stored before it existed has no such key, and a session without a stored car
 * image sends none. Either way the receiving side resolves the car from the flash history, exactly
 * as it does for a local record from before the field — so an old copy still restores, and loses
 * nothing it ever had.
 */
export interface WireBinaries {
    base: string;
    tuned: string | null;
    car?: string | null;
}

/** The binaries record as it goes up. Exported for `verify:car-image`, which pins that the car
 *  image travels and that a record without one sends no key for it. */
export function toWireBinaries(binaries: SessionBinariesRecord): WireBinaries {
    return {
        base: toBase64(new Uint8Array(binaries.baseBinaryBuffer)),
        tuned: binaries.tunedBinaryBuffer ? toBase64(new Uint8Array(binaries.tunedBinaryBuffer)) : null,
        ...(binaries.carBinaryBuffer ? { car: toBase64(new Uint8Array(binaries.carBinaryBuffer)) } : {}),
    };
}

/** ...and as it comes back, in either shape it has ever had. A copy stored before the car image
 *  existed has no `car`, and restores with none — the car is then resolved from the history. */
export function fromWireBinaries(wire: WireBinaries, sessionId: string): SessionBinariesRecord {
    return {
        sessionId,
        baseBinaryBuffer: fromBase64(wire.base).buffer as ArrayBuffer,
        tunedBinaryBuffer: wire.tuned ? fromBase64(wire.tuned).buffer as ArrayBuffer : null,
        carBinaryBuffer: wire.car ? fromBase64(wire.car).buffer as ArrayBuffer : null,
    };
}

/**
 * The log part of the wire, in either shape it has ever had.
 *
 * It used to be a bare `LogDataPoint[]` — the projection — which is what made a restore destroy the
 * local `inertia` samples. It is now the whole `SessionLogRecord`. Sessions synced before this
 * change are still arrays in the store, and they must keep restoring, so the reader accepts both
 * and the writer only ever emits the record.
 */
export type WireLog = SessionLogRecord | LogDataPoint[];

/** Exported for `verify:session-wire`, which is the only thing standing between a stored session
 *  from last week and a restore that silently returns an empty log. */
export function asLogRecord(wire: WireLog, sessionId: string): SessionLogRecord {
    return Array.isArray(wire) ? { sessionId, data: wire } : { ...wire, sessionId };
}

/**
 * Which build sent this — `<commit-count>.<short-sha>`, e.g. `284.470f492`, with `+` when it was
 * built from a dirty tree. Written into every document by `scripts/build-id.mjs`.
 *
 * This used to report the service worker's cache name, and that was the wrong value for the
 * question. The cache name is a hash of the built bytes, which is exactly right for deciding when
 * to throw a cache away and useless for a human: `tuner-2e5ca880d950` cannot be compared against
 * `tuner-7bedb7d1bbef`, and neither points at a commit. When a phone and a desk disagree about
 * which build ran, an ordered number that maps back to a diff is the whole answer.
 *
 * The cache name is still recorded alongside it, because it is the one value that identifies what
 * the device actually has on disk — a phone serving a stale bundle from the service worker is a
 * real failure mode here, and the pair `build 284, cache tuner-2e5…` is what diagnoses it.
 */
export function buildId(): string | undefined {
    if (typeof document === 'undefined') return undefined;
    return document.querySelector('meta[name="build-id"]')?.getAttribute('content')?.trim() || undefined;
}

/** When that build was produced, ISO to the minute. */
export function buildAt(): string | undefined {
    if (typeof document === 'undefined') return undefined;
    return document.querySelector('meta[name="build-at"]')?.getAttribute('content')?.trim() || undefined;
}

/**
 * The build id, with the service-worker cache name appended when the two can be read together.
 *
 * Undefined only on a dev server with neither — saying nothing beats naming a build that was never
 * deployed.
 */
export async function buildIdentity(): Promise<string | undefined> {
    const id = buildId();
    let cache: string | undefined;
    try {
        if (typeof caches !== 'undefined') cache = (await caches.keys()).find(k => k.startsWith('tuner-'));
    } catch { /* a browser that refuses the cache API still has the meta tag */ }
    if (id && cache) return `${id} (${cache})`;
    return id ?? cache;
}

// --- Push -------------------------------------------------------------------------------------

export interface SyncResult {
    id: string;
    storedBytes: number;
    /** The store's time for this copy — see TuningSession.storeSyncedAt. Absent from an older API. */
    syncedAt?: number;
}

/**
 * Sends one session, exactly as the local database holds it.
 *
 * Reads the log and binaries itself rather than taking them as arguments: they are keyed by the
 * session's id in the same database, and a caller that passed a mismatched pair would produce a
 * stored session that is internally inconsistent with nothing to detect it.
 */
export async function syncSession(session: TuningSession, opts: { force?: boolean } = {}): Promise<SyncResult> {
    // Refused before anything is read to be sent, not only at the request: before the notice, no
    // part of a session is even gathered for the store. It stays outstanding in the local database,
    // which is where an unsent session has always waited.
    const refused = refusal();
    if (refused) throw refused;
    // The whole record, not `getSessionLog`'s projection: `inertia` has no representation in
    // `LogDataPoint`, so sending the projection would upload a run the estimator cannot re-read,
    // and restoring it would then overwrite the local copy that still had them.
    const [log, binaries] = await Promise.all([
        getSessionLogRecord(session.id),
        getSessionBinaries(session.id),
    ]);

    const wireBinaries: WireBinaries | null = binaries ? toWireBinaries(binaries) : null;

    const hasSamples = logWorthSending(log);

    const [sessionGz, logGz, binariesGz] = await Promise.all([
        gzipJson(session),
        hasSamples ? gzipJson(log) : Promise.resolve(null),
        wireBinaries ? gzipJson(wireBinaries) : Promise.resolve(null),
    ]);

    const result = await call<SyncResult>('/api/sessions', {
        method: 'POST',
        body: {
            id: session.id,
            label: session.label,
            createdAt: session.createdAt,
            status: session.status,
            vin: session.baseOrigin?.kind === 'dme' ? session.baseOrigin.vin : undefined,
            // Every run's samples: the store's list says how much of a drive it holds.
            pointCount: (log?.data?.length ?? 0) + (log?.runs ?? []).reduce((n, r) => n + r.data.length, 0),
            hasTune: !!session.sha256,
            hasRf: !!log?.data?.some(p => p.rf !== undefined),
            hasEgt: !!log?.data?.some(p => p.exhaustTemp !== undefined),
            // still an idle run, and the list has to say so.
            hasIdle: (log?.idle?.length ?? 0) > 0,
            appBuild: await buildIdentity(),
            // What this device last saw of the store's copy; the store refuses when it holds a newer
            // one. `force` is the owner saying to replace it anyway.
            ifStoreSyncedAt: session.storeSyncedAt,
            force: opts.force === true ? true : undefined,
            sessionGz: toBase64(sessionGz),
            logGz: logGz ? toBase64(logGz) : null,
            binariesGz: binariesGz ? toBase64(binariesGz) : null,
        },
    });
    // The notebook after the session row, which the store's notebook needs to exist first; then
    // what the desk added since. Either failing fails the sync, so the session stays outstanding
    // and is sent again — both halves are idempotent.
    await pushNotebook(session.id);
    await pullNotebook(session.id);
    return result;
}

// --- Notebook ---------------------------------------------------------------------------------

/**
 * Sends what this device wrote in the session's notebook and the store has not got. The store adds
 * each entry once (INSERT OR IGNORE), so a send interrupted half-way is simply sent again.
 */
export async function pushNotebook(sessionId: string): Promise<number> {
    const refused = refusal();
    if (refused) throw refused;
    const unsent = await unsentEntries(sessionId);
    for (let i = 0; i < unsent.length; i += 200) {
        const batch = unsent.slice(i, i + 200);
        const r = await call<{ ids: string[] }>(`/api/sessions/${encodeURIComponent(sessionId)}/notebook`, {
            method: 'POST', body: { entries: batch },
        });
        await markSent(r.ids);
    }
    return unsent.length;
}

/**
 * Brings in what the store has of the session's notebook and this device has not: the desk's
 * questions and plans, another device's notes. Adds only — an entry here is never replaced.
 */
export async function pullNotebook(sessionId: string): Promise<number> {
    const r = await call<{ entries: NotebookEntry[] }>(`/api/sessions/${encodeURIComponent(sessionId)}/notebook`);
    return (await addEntries(r.entries, { sent: true })).length;
}

// --- Pull -------------------------------------------------------------------------------------

export interface StoredSession {
    id: string;
    synced_at: number;
    label: string;
    created_at: number;
    status: string | null;
    vin: string | null;
    point_count: number;
    has_tune: number;
    has_rf: number;
    has_egt: number;
    app_build: string | null;
    session_bytes: number;
    log_bytes: number | null;
    binaries_bytes: number | null;
}

export async function listStoredSessions(): Promise<StoredSession[]> {
    return (await call<{ sessions: StoredSession[] }>('/api/sessions')).sessions;
}

/**
 * Pulls one session back into the local database, whole.
 *
 * This is the reason the server copy is worth having — a session recorded on a phone can be opened
 * at a desk with its BASE, its tune and the settings that produced it, not just a CSV of numbers.
 *
 * Overwrites the local session of the same id. The caller confirms first.
 */
export async function restoreSession(id: string): Promise<TuningSession> {
    const body = await call<{
        sessionGz: string; logGz: string | null; binariesGz: string | null; syncedAt?: number;
    }>(`/api/sessions/${encodeURIComponent(id)}`);

    const stored = await gunzipJson<TuningSession>(fromBase64(body.sessionGz));
    // The copy this device now holds is the store's, so the store's time is what it has seen.
    const session: TuningSession = typeof body.syncedAt === 'number' ? { ...stored, storeSyncedAt: body.syncedAt } : stored;
    // Either wire shape — see WireLog. Sessions stored before the record travelled whole are bare
    // arrays, and they have to keep coming back.
    const log = body.logGz
        ? asLogRecord(await gunzipJson<WireLog>(fromBase64(body.logGz)), session.id)
        : null;
    const wire = body.binariesGz ? await gunzipJson<WireBinaries>(fromBase64(body.binariesGz)) : null;

    const binaries: SessionBinariesRecord | null = wire ? fromWireBinaries(wire, session.id) : null;

    // Guard against a session record that claims a tune whose bytes did not come with it — the one
    // inconsistency a partial restore could produce, and the one that would let the app offer to
    // flash something it does not have.
    if (session.sha256 && !binaries?.tunedBinaryBuffer) {
        throw new Error('Stored session claims a tune but carries no tuned binary — refusing to restore it.');
    }

    await putSessionRaw(session, log, binaries);
    // Its notebook comes back with it. Not fatal: the session is back whole, and the notebook is
    // pulled again whenever the session is opened or sent.
    await pullNotebook(session.id).catch(() => { /* retried on open and on SYNC */ });
    return session;
}

/** Removes the store's copy only. The session on this device is untouched. */
export async function deleteStoredSession(id: string): Promise<void> {
    await call(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
