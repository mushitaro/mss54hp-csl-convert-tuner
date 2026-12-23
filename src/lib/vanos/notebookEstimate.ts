/**
 * VANOS estimates as they arrive: in the open session's notebook, never as a file someone picks.
 *
 * The PC computes an estimate from a session's car image (OpenWAM `vanos_estimate.py`, operator
 * 2026-12-18: "シミュレーションをつくるときは、セッションのBINを使う") and the desk adds it to that session's
 * notebook (`npm run notebook -- estimate`, rules.ts EstimateBody). The device takes it in when it
 * opens or syncs the session, the same way it takes in a plan. Which session it lands in is decided
 * on the desk from the session's state, so this tab asks nothing:
 *
 *   a draft in MODE VANOS, or     the estimate is for it (`attach: 'this'`)
 *   one with no log yet
 *   a draft whose mode a log      the estimate is for the NEXT child on its car image
 *   has fixed, or a finished      (`attach: 'next'`): the page makes that child the way NEXT always
 *   session                       does, puts it in MODE VANOS and carries the entry into it
 *                                 (`carriedFrom`) — the VANOS tab exists only in that mode
 *
 * An estimate is used only where the session's car image is the bytes it was computed on (`base`).
 * Pure apart from the platform's gzip and SHA-256, so the verify scripts run it in Node.
 */

import type { EstimateBody, NotebookEntry } from '@/lib/notebook/rules';
import { parseEstimate, type VanosEstimate } from './estimate';
import { parseEstimateV2, type VanosEstimateV2 } from './estimateV2';

interface Common {
    entryId: string;
    at: number;
    version: number;
    title: string;
    /** sha256 of the file, checked against the bytes unpacked here. */
    sha256: string;
    /** sha256 of the car image it was computed on. */
    base: string;
    attach: 'this' | 'next';
    carriedFrom?: string;
}

export type SessionEstimate =
    | (Common & { kind: 'v1'; estimate: VanosEstimate })
    | (Common & { kind: 'v2'; estimate: VanosEstimateV2 })
    | (Common & { kind: 'bad'; errors: string[] });

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');

async function gunzipBase64(b64: string): Promise<Uint8Array> {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function sha256Of(bytes: ArrayBuffer | Uint8Array): Promise<string> {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    return hex(await crypto.subtle.digest('SHA-256', view as Uint8Array<ArrayBuffer>));
}

/** One entry's file, unpacked and checked: the size and sha256 the desk wrote, then the schema. */
export async function unpackEstimate(entry: NotebookEntry & { body: EstimateBody }): Promise<SessionEstimate> {
    const b = entry.body;
    const common: Common = {
        entryId: entry.id, at: entry.at, version: b.version, title: b.title, sha256: b.sha256, base: b.base,
        attach: b.attach, ...(b.carriedFrom ? { carriedFrom: b.carriedFrom } : {}),
    };
    let bytes: Uint8Array;
    try {
        bytes = await gunzipBase64(b.gz);
    } catch (e) {
        return { ...common, kind: 'bad', errors: [`the file does not unpack: ${(e as Error).message}`] };
    }
    if (bytes.length !== b.bytes || await sha256Of(bytes) !== b.sha256) {
        return { ...common, kind: 'bad', errors: ['the file that arrived is not the file that was sent (size or sha256)'] };
    }
    const text = new TextDecoder().decode(bytes);
    if (b.schema === 'vanos-estimate/2') {
        const p = parseEstimateV2(text);
        return p.ok ? { ...common, kind: 'v2', estimate: p.estimate } : { ...common, kind: 'bad', errors: p.errors };
    }
    const p = parseEstimate(text);
    return p.ok ? { ...common, kind: 'v1', estimate: p.estimate } : { ...common, kind: 'bad', errors: p.errors };
}

const isEstimate = (e: NotebookEntry): e is NotebookEntry & { body: EstimateBody } => e.body.kind === 'estimate';

/** Every estimate in a notebook, newest version first (the newer entry first within a version). */
export async function sessionEstimates(entries: readonly NotebookEntry[]): Promise<SessionEstimate[]> {
    const list = await Promise.all(entries.filter(isEstimate).map(unpackEstimate));
    return list.sort((a, b) => b.version - a.version || b.at - a.at);
}

/** The estimates computed on these car-image bytes, newest first. */
export function forCarImage(list: readonly SessionEstimate[], carSha256: string | null): SessionEstimate[] {
    return carSha256 ? list.filter(e => e.base === carSha256) : [];
}

/** The estimates NEXT carried from an earlier table of this car (computed before a write), newest first. */
export function fromEarlierTable(list: readonly SessionEstimate[], carSha256: string | null): SessionEstimate[] {
    return carSha256 ? list.filter(e => e.base !== carSha256 && !!e.carriedFrom) : [];
}

/**
 * NEXT carries a finished session's estimates into the child whose BASE is the parent's car image,
 * as the child's own entries pointing back (`carriedFrom`), as it carries the plan:
 *
 *   - those computed on the child's BASE;
 *   - after a write, when the child's BASE is not the parent's, those computed on the parent's BASE:
 *     the simulation of the table before the write, which the child compares against
 *     (lib/vanos/earlier.ts; the owner's decision D11, 2026-12-21);
 *   - those the parent itself was carried from an earlier session of this chain. A chain of NEXT is
 *     one car, however many writes TUNER made on the way: without this, the second write in a row
 *     (the VANOS cells, then the ALPHA-N correction) left the simulation behind and the session
 *     after it had none, just when the desk is to compare the driving with it (found by the screens
 *     on the practice DME, 2026-12-23). Whether its tables are still this car's is not decided
 *     here: match.ts compares them, through the tables TUNER's own writes replaced.
 *
 * An estimate on any other bytes that the parent merely held describes another car and stays behind.
 */
export function carriedEstimates(parent: readonly NotebookEntry[], childId: string, childBaseSha256: string, now: number, parentBaseSha256?: string | null): NotebookEntry[] {
    const on = new Set([childBaseSha256, ...(parentBaseSha256 ? [parentBaseSha256] : [])]);
    return parent.filter(isEstimate).filter(e => on.has(e.body.base) || !!e.body.carriedFrom).map((e, i) => ({
        id: crypto.randomUUID(), sessionId: childId, at: now + i, by: e.by,
        body: { ...e.body, attach: 'this' as const, carriedFrom: e.id },
    }));
}

/**
 * What the desk added to the parent's notebook after NEXT made this child: the parent's estimates on
 * the child's BASE (or the parent's, after a write) that the child does not hold yet, as the child's
 * own entries pointing back, the way NEXT carries them. The desk sends a new version to the session
 * the car image came from (#984 got versions 3, 4 and 5); a child made for an earlier version would
 * otherwise go on showing that one (design-flow test, scene G, 2026-12-21). An entry already carried
 * (`carriedFrom`), or the same file by sha256, is not carried twice.
 */
export function missedEstimates(parent: readonly NotebookEntry[], child: readonly NotebookEntry[], childId: string, childBaseSha256: string, now: number, parentBaseSha256?: string | null): NotebookEntry[] {
    const held = child.filter(isEstimate);
    const from = new Set(held.map(e => e.body.carriedFrom).filter(Boolean));
    const files = new Set(held.map(e => e.body.sha256));
    return carriedEstimates(parent.filter(e => !from.has(e.id) && !(isEstimate(e) && files.has(e.body.sha256))), childId, childBaseSha256, now, parentBaseSha256);
}

/**
 * Whether a session can show an estimate itself: the VANOS tab is in MODE VANOS only, and MODE is
 * fixed by the first log — so a draft that is VANOS, or still has no log.
 */
export function holdsEstimate(session: { status: 'draft' | 'archived'; process?: string; hasLog?: boolean }): boolean {
    return session.status === 'draft' && (session.process === 'VANOS' || !session.hasLog);
}

/**
 * Whether opening this session should make a NEXT child for its estimate: the session cannot show it
 * itself (finished, or its mode fixed by a log), an estimate in it is on its car image (`next`, or a
 * `this` the session can no longer hold), and no session already continues from it on those bytes.
 */
export function wantsNext(
    session: { id: string; status: 'draft' | 'archived'; process?: string; hasLog?: boolean },
    entries: readonly NotebookEntry[],
    carSha256: string | null,
    sessions: readonly { parentSessionId?: string; baseSha256?: string }[],
): boolean {
    if (holdsEstimate(session) || !carSha256) return false;
    // `this` too: an estimate addressed to a session that cannot show it reaches the person only through
    // that child. #984's v3 was sent as `this` to a draft whose log had fixed MODE VE (before the desk
    // knew to say `next`), and nothing on the page could open it (design-flow test, 2026-12-19).
    if (!entries.some(e => isEstimate(e) && e.body.base === carSha256)) return false;
    return !sessions.some(s => s.parentSessionId === session.id && s.baseSha256?.toLowerCase() === carSha256);
}
