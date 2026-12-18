/**
 * VANOS estimates as they arrive: in the open session's notebook, never as a file someone picks.
 *
 * The PC computes an estimate from a session's car image (OpenWAM `vanos_estimate.py`, operator
 * 2026-12-18: "見積をつくるときは、セッションのBINを使う") and the desk adds it to that session's
 * notebook (`npm run notebook -- estimate`, rules.ts EstimateBody). The device takes it in when it
 * opens or syncs the session, the same way it takes in a plan. Which session it lands in is decided
 * on the desk from the session's state, so this tab asks nothing:
 *
 *   a draft (still being tuned)   the estimate is for it (`attach: 'this'`)
 *   a finished session            the estimate is for the NEXT child on its car image
 *                                 (`attach: 'next'`): the page makes that child the way NEXT always
 *                                 does and carries the entry into it (`carriedFrom`)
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

/**
 * NEXT carries a finished session's estimates into the child whose BASE is the parent's car image,
 * as the child's own entries pointing back (`carriedFrom`), as it carries the plan. Only those
 * computed on the child's BASE: an estimate on other bytes describes another car.
 */
export function carriedEstimates(parent: readonly NotebookEntry[], childId: string, childBaseSha256: string, now: number): NotebookEntry[] {
    return parent.filter(isEstimate).filter(e => e.body.base === childBaseSha256).map((e, i) => ({
        id: crypto.randomUUID(), sessionId: childId, at: now + i, by: e.by,
        body: { ...e.body, attach: 'this' as const, carriedFrom: e.id },
    }));
}

/**
 * Whether opening this session should make the NEXT child its estimate asks for: the session is
 * finished, an estimate in it says `next` on its car image, and no session already continues from
 * it on those bytes.
 */
export function wantsNext(
    session: { id: string; status: 'draft' | 'archived' },
    entries: readonly NotebookEntry[],
    carSha256: string | null,
    sessions: readonly { parentSessionId?: string; baseSha256?: string }[],
): boolean {
    if (session.status !== 'archived' || !carSha256) return false;
    if (!entries.some(e => isEstimate(e) && e.body.attach === 'next' && e.body.base === carSha256)) return false;
    return !sessions.some(s => s.parentSessionId === session.id && s.baseSha256?.toLowerCase() === carSha256);
}
