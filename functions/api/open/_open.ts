/**
 * The store of sessions published without signing in (operator, 2026-12-23): what its three handlers
 * share. The one part of /api that answers a browser nobody signed in on, so it is a folder of its
 * own and touches no other table.
 *
 * It is served only where OPEN_LINK is `on` and the bucket is bound; anything else is a 404, as before
 * it existed. Turned on only once the privacy policy says what is published.
 */
import { json } from '../../_owner-gate/owner';
import type { PublicRow } from '../../../src/lib/open/publicSession';

export interface OpenEnv {
    RUNS_DB: D1Database;
    OPEN_BUCKET?: R2Bucket;
    OPEN_LINK?: string;
    /** The relay's socket for an open tab, and the address the owner gives their assistant. */
    OPEN_TAB_URL?: string;
    OPEN_MCP_URL?: string;
    /** Sessions stored a day over everybody; a session sent again counts. */
    OPEN_STORES_PER_DAY?: string;
}

export const STORES_PER_DAY = 400;
export const openOn = (env: OpenEnv): env is OpenEnv & { OPEN_BUCKET: R2Bucket } => env.OPEN_LINK === 'on' && !!env.OPEN_BUCKET;
export const notServed = () => json({ error: 'not_found' }, 404);
export const refuse = (error: string, message: string, status: number) => json({ error, message }, status);
export const objectKey = (id: string) => `open/${id}.json.gz`;
/** The public answers: the same for everybody, and never kept by a cache a deletion could not reach. */
export const answer = (body: unknown) => json(body, 200);

export const PUBLIC_ID = /^[0-9a-z]{16}$/;
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** `n` letters of Crockford's base32, five random bits each. */
export function randomLetters(n: number): string {
    return Array.from(crypto.getRandomValues(new Uint8Array(n)), b => ALPHABET[b & 31]).join('');
}
export const newCode = () => randomLetters(12);
export const showCode = (c: string) => `${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8)}`;
/** A deletion code as a person types it back: any case, any separators, O for 0, I and L for 1. */
export function readCode(said: unknown): string | null {
    if (typeof said !== 'string' || said.length > 60) return null;
    const c = said.normalize('NFKC').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
    return /^[0-9A-HJKMNP-TV-Z]{12}$/.test(c) ? c : null;
}
export async function hashCode(code: string): Promise<string> {
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`open-session:${code}`)));
    return Array.from(d, b => b.toString(16).padStart(2, '0')).join('');
}

/** From this app's own pages only. The gate checks a signed-in owner's writes; these have no owner. */
export function fromHere(request: Request): boolean {
    const origin = request.headers.get('origin');
    return !!origin && origin === new URL(request.url).origin;
}

/** One more stored today; false when the day's are used up. The week-old counts go with it. */
export async function takeToday(env: OpenEnv, now = new Date()): Promise<boolean> {
    const set = Number(env.OPEN_STORES_PER_DAY);
    const limit = env.OPEN_STORES_PER_DAY && Number.isInteger(set) && set >= 0 ? set : STORES_PER_DAY;
    const day = now.toISOString().slice(0, 10);
    const row = await env.RUNS_DB
        .prepare('INSERT INTO open_days (day, n) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET n = n + 1 RETURNING n')
        .bind(day).first<{ n: number }>();
    if (row?.n === 1) {
        await env.RUNS_DB.prepare('DELETE FROM open_days WHERE day < ?').bind(new Date(now.getTime() - 7 * 86_400_000).toISOString().slice(0, 10)).run();
    }
    return (row?.n ?? limit + 1) <= limit;
}

export const ROW_COLUMNS = 'seq, id, month, mode, software, app, symptoms, seconds, measured, changes, writes';
export function toRow(r: Record<string, unknown>): PublicRow {
    return { ...r, symptoms: JSON.parse(String(r.symptoms)), measured: JSON.parse(String(r.measured)) } as unknown as PublicRow;
}
