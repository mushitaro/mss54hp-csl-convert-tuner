import { bad, blobToBase64, ok, ownerOf } from '../../_shared';
import { named } from '../../_ownDevices';
// Type-only, on its own line: verify:handoff loads this file through Node's type stripping.
import type { OwnDevicesEnv } from '../../_ownDevices';

/**
 * GET /api/definitions/handoff — the account's definition, handed to a program on the same computer
 * (matrix-tsunagi, docs/definition.md). Two legs, one address:
 *
 *   the browser   ?port&challenge   signed in and named → a page with one link, to
 *                                   http://127.0.0.1:<port>/?code=…
 *   the program   x-handoff-code, x-handoff-verifier → the graph, still gzipped
 *
 * What keeps it from anyone else:
 *   - The account must be named (_ownDevices.ts), asked again on the second leg.
 *   - The code goes only to 127.0.0.1, so a link made on another computer brings nothing back to it.
 *   - The person presses the link. Any program, or any page, can send this browser here; without
 *     the press, one running on this computer would get the file with nobody having asked.
 *   - The code is worth nothing without the verifier, which only the program that asked has. It
 *     ends up in the browser's history, and that is why this matters.
 *   - It is the account, the challenge and an end time, sealed, so it cannot be guessed or altered.
 *     Nothing is stored: used twice inside the time, it gives the same program the same file.
 */
interface HandoffEnv extends OwnDevicesEnv { M3_CLIENT_SECRET?: string }

const GOOD_FOR_MS = 120_000;
const SHA256_B64URL = /^[A-Za-z0-9_-]{43}$/;
/** RFC 7636's limits. A short verifier could be found from the challenge, which is in the address. */
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
const MAX_CODE = 1024;
const absent = () => bad('Not found.', 404);

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

/** A key of its own, derived from the gate's secret, so there is no second secret to set. */
async function key(env: HandoffEnv): Promise<CryptoKey | null> {
    if (!env.M3_CLIENT_SECRET || env.M3_CLIENT_SECRET.length < 32) return null;
    const enc = new TextEncoder();
    const base = await crypto.subtle.importKey('raw', enc.encode(env.M3_CLIENT_SECRET), 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
        { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('tuner-definitions'), info: enc.encode('handoff') },
        base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
    );
}

interface Sealed { owner: string; challenge: string; until: number }

async function seal(k: CryptoKey, body: Sealed): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(JSON.stringify(body))));
    const out = new Uint8Array(12 + ct.length);
    out.set(iv);
    out.set(ct, 12);
    return b64url(out);
}

async function unseal(k: CryptoKey, code: string): Promise<Sealed | null> {
    if (code.length > MAX_CODE) return null;
    try {
        const raw = unb64url(code);
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, k, raw.slice(12));
        return JSON.parse(new TextDecoder().decode(plain)) as Sealed;
    } catch { return null; }
}

/** Every refusal reads the same, so an answer never says which part was wrong. */
async function toProgram(request: Request, env: HandoffEnv, k: CryptoKey, code: string): Promise<Response> {
    const verifier = request.headers.get('x-handoff-verifier') ?? '';
    const s = await unseal(k, code);
    if (!s || !VERIFIER.test(verifier) || !(Date.now() < s.until) || !named(env, s.owner)) return absent();
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    if (b64url(new Uint8Array(digest)) !== s.challenge) return absent();
    const row = await env.RUNS_DB
        .prepare("SELECT revision, sha256, json_gz FROM definitions WHERE owner = ? AND part = 'graph'")
        .bind(s.owner)
        .first<{ revision: number; sha256: string; json_gz: ArrayBuffer | number[] }>();
    if (!row) return absent();
    return ok({ revision: row.revision, sha256: row.sha256, jsonGz: blobToBase64(row.json_gz) });
}

const TEXT = {
    ja: {
        title: '定義をこの PC に渡します',
        ask: 'いま、この PC の matrix-tsunagi から頼んだときだけ押してください。心当たりが無ければ、このタブを閉じてください。何も渡りません。',
        give: 'この PC に渡す',
        until: '2 分で無効になります。',
    },
    en: {
        title: 'Hand the definition to this computer',
        ask: 'Press only if you have just asked for it from matrix-tsunagi on this computer. If not, close this tab; nothing is handed over.',
        give: 'Hand it over',
        until: 'Good for two minutes.',
    },
};

/** `href` is made of a checked number and base64url only, so there is nothing in it to escape. */
function confirmPage(request: Request, href: string): Response {
    const lang = /^\s*ja\b/i.test(request.headers.get('accept-language') ?? '') ? 'ja' : 'en';
    const t = TEXT[lang];
    const html = `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${t.title}</title>
<style>body{margin:0;min-height:100svh;display:grid;place-content:center;justify-items:center;gap:20px;padding:24px;box-sizing:border-box;background:#020617;color:#94a3b8;font:12px/1.8 system-ui,sans-serif;text-align:center}
h1{margin:0;font-size:14px;color:#e2e8f0}p{margin:0;max-width:420px}a{padding:8px 24px;border-radius:4px;background:#2563eb;color:#fff;font-weight:700;text-decoration:none}</style>
<h1>${t.title}</h1><p>${t.ask}</p><a rel="noreferrer" href="${href}">${t.give}</a><p>${t.until}</p></html>`;
    return new Response(html, {
        headers: {
            'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store',
            'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
            // Not inside another page: the press has to be made by someone who can read this one.
            'x-frame-options': 'DENY',
            'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        },
    });
}

export const onRequestGet: PagesFunction<HandoffEnv> = async ({ request, env, data }) => {
    const url = new URL(request.url);
    const k = await key(env);
    if (!k) return bad('Unavailable.', 503);

    const code = request.headers.get('x-handoff-code');
    if (code !== null) return toProgram(request, env, k, code);

    const port = Number(url.searchParams.get('port'));
    const challenge = url.searchParams.get('challenge') ?? '';
    if (!Number.isInteger(port) || port < 1024 || port > 65535 || !SHA256_B64URL.test(challenge)) return absent();

    const owner = ownerOf(data);
    if (!owner) {
        // Once: signing in and still having no owner is an answer, not a reason to go round again.
        if (url.searchParams.has('back')) return bad('Sign in, then start again from the assistant.', 401);
        const back = `${url.pathname}?port=${port}&challenge=${challenge}&back=1`;
        return new Response(null, {
            status: 302,
            headers: {
                'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer',
                location: `/_gate/start?return=${encodeURIComponent(back)}`,
            },
        });
    }
    if (!named(env, owner.id)) return absent();

    const sealed = await seal(k, { owner: owner.id, challenge, until: Date.now() + GOOD_FOR_MS });
    return confirmPage(request, `http://127.0.0.1:${port}/?code=${sealed}`);
};
