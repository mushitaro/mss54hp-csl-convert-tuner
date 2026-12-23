/**
 * The one way anything leaves this app for somebody who has not signed in: publishing a session to
 * the public store, reading that store, and deleting from it (functions/api/open). The other door,
 * ownerApi.ts, stays shut for them; nothing but this file calls `/api/open`, and `verify:acw-open`
 * reads the source and says so.
 *
 * `publish` sends only while the owner's consent on this tab stands (openTab.ts), and only what
 * `checkPublic` copies. The rest are asked for by a press, and carry nothing of the owner's but what
 * they typed to delete.
 */
import { gzipJson } from '@/lib/session-sync/client';
import { holdsVin, type PublicRow, type PublicSession } from './publicSession';
import { openConsent } from './openTab';
import type { SymptomId } from './symptoms';

export type OpenRefusal = 'off' | 'offline' | 'consent' | 'too_large' | 'day_full' | 'gone' | 'bad_code' | 'refused';
export class OpenError extends Error {
    readonly kind: OpenRefusal;
    constructor(kind: OpenRefusal, message: string) { super(message); this.kind = kind; }
}

async function call<T>(path: '' | `/${string}`, init: RequestInit = {}): Promise<T> {
    let res: Response;
    try {
        // `omit`: no cookie of a sign-in that lapsed goes along. These requests are nobody's.
        res = await fetch(`/api/open${path}`, { credentials: 'omit', cache: 'no-store', ...init });
    } catch {
        throw new OpenError('offline', 'No network.');
    }
    const body = await res.json().catch(() => null) as { error?: string; message?: string } | null;
    if (res.ok && body) return body as T;
    const kinds: Record<string, OpenRefusal> = { not_found: 'off', too_large: 'too_large', day_full: 'day_full', gone: 'gone', bad_code: 'bad_code' };
    throw new OpenError(kinds[body?.error ?? ''] ?? 'refused', body?.message ?? `The public store answered ${res.status}.`);
}

export interface OpenInfo { tab: string; mcp: string }
/** Where the relay is, or null where this deployment has no free link. */
export async function openInfo(): Promise<OpenInfo | null> {
    try {
        const i = await call<{ on?: boolean } & OpenInfo>('');
        return i.on === true && /^wss?:\/\//.test(i.tab) ? { tab: i.tab, mcp: i.mcp } : null;
    } catch (e) {
        if (e instanceof OpenError && e.kind !== 'offline') return null;
        throw e;
    }
}

export interface Published { id: string; code?: string; replaced: boolean }
/** Publishes; with `mine`, in place of the one it names. The deletion code comes back once. */
export async function publish(session: PublicSession, mine?: { id: string; code: string }): Promise<Published> {
    if (!openConsent()) throw new OpenError('consent', 'Publishing was not agreed to on this tab.');
    if (holdsVin(JSON.stringify(session))) throw new OpenError('refused', 'It holds what looks like a VIN.');
    return call<Published>('/sessions', {
        method: 'POST',
        headers: { 'content-type': 'application/gzip', ...(mine ? { 'x-open-id': mine.id, 'x-open-code': mine.code } : {}) },
        body: await gzipJson(session) as BodyInit,
    });
}

export interface PublicList { sessions: PublicRow[]; more: boolean; total: number; symptoms: Partial<Record<SymptomId, number>> }
export const listPublic = (symptom?: SymptomId | null, before?: number): Promise<PublicList> => {
    const q = new URLSearchParams({ ...(symptom ? { symptom } : {}), ...(before ? { before: String(before) } : {}) }).toString();
    return call<PublicList>(`/sessions${q ? `?${q}` : ''}`);
};
export const readPublic = (id: string): Promise<PublicSession> => call<PublicSession>(`/sessions/${encodeURIComponent(id)}`);
export const deletePublic = (code: string): Promise<{ deleted: string }> => call('/sessions', { method: 'DELETE', headers: { 'x-open-code': code.replace(/[^\x20-\x7e]/g, '').slice(0, 60) || '-' } });
