import { ownerOf, unauthorized } from '../../_shared';

/**
 * POST /api/bridge/ticket — sixty seconds' admission to the assistant bridge, for the owner the
 * gate just verified.
 *
 * The bridge (TSUNAGI///Matrix, matrix-tsunagi/bridge) is a Worker on another origin, so the tab's
 * socket cannot carry this origin's HttpOnly cookie — and it should not go through the gate anyway:
 * the gate rewraps every response it passes, which is not something a WebSocket upgrade survives.
 * So the gate's side vouches for the owner here, and the tab hands what it gets to the bridge in
 * the WebSocket subprotocol list (never the URL).
 *
 *     v1.<base64url(JSON {o: owner id, a: 'tuner', s: Mainstay, e: expiry, n: nonce})>.<base64url(HMAC-SHA256)>
 *
 * `s` is the Mainstay this deployment serves (`M_MAINSTAY` in wrangler.jsonc, `m3`; the same slug the
 * MONITORING tab's tickets carry). m3 counts as one Mainstay on the M platform (operator, 2026-11-27,
 * 「車種と横展開の設計」R0): once the platform checks the tabs' tickets (the relay's PLATFORM_APPS),
 * the room is `mapping@<s>:<account>`, and the platform passes a v1 ticket with `s` added as it is,
 * reading `a: 'tuner'` as `mapping` (the relay's apps go by their category now). Until then the relay
 * ignores `s` for this app. Left out when `M_MAINSTAY` is not a slug.
 *
 * The copy of this format that VERIFIES is matrix-tsunagi/bridge/src/ticket.ts; change both.
 * BRIDGE_TICKET_SECRET is set on this project and on the bridge, piped, never printed.
 *
 * POST rather than GET so the gate's own-origin rule for writes applies: another site cannot mint
 * a ticket with the owner's cookie by putting this URL in an <img>.
 */

interface BridgeEnv {
    BRIDGE_TICKET_SECRET?: string;
    /** wss://…/tab on the bridge. A var in wrangler.jsonc, so the client needs no build-time URL. */
    BRIDGE_TAB_URL?: string;
    /** The Mainstay's slug, the ticket's `s` (wrangler.jsonc: `m3`). */
    M_MAINSTAY?: string;
}

const TTL_S = 60;

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) => {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** The platform's slug shape (tsunagi-m-platform contract MAINSTAY_SLUG). */
const SLUG = /^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/;

export async function mintTicket(secret: string, owner: string, nowSec: number, mainstay?: string): Promise<string> {
    const n = b64url(crypto.getRandomValues(new Uint8Array(9)));
    const s = mainstay && SLUG.test(mainstay) ? { s: mainstay } : {};
    const payload = b64url(enc.encode(JSON.stringify({ o: owner, a: 'tuner', ...s, e: Math.floor(nowSec) + TTL_S, n })));
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`v1.${payload}`)));
    return `v1.${payload}.${b64url(sig)}`;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' },
});

export const onRequestPost: PagesFunction<BridgeEnv> = async ({ env, data }) => {
    const owner = ownerOf(data as Record<string, unknown>);
    if (!owner) return unauthorized();
    const secret = env.BRIDGE_TICKET_SECRET;
    const url = env.BRIDGE_TAB_URL;
    // Not configured is said as such, so the panel can tell "this build has no bridge" from "down".
    if (!secret || secret.length < 32 || !url) return json({ error: 'bridge_unavailable' }, 503);
    return json({ ticket: await mintTicket(secret, owner.id, Date.now() / 1000, env.M_MAINSTAY), url, ttl: TTL_S });
};
