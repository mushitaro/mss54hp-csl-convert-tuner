/**
 * The owner gate, in front of everything this project serves — and, behind it, the file that is not
 * ours to hand to everyone.
 *
 * The ACW build (AGENTS Co-WORKS; its variant, project and branch are still named `preview`) is open
 * to everyone: `GATE_MODE` is `open` in wrangler.jsonc, so the gate lets every browser through and
 * puts an owner on the request only when m3 confirms one holds `owner_preview` — those who have bought
 * MOROMI, and the owners whose cars were worked on. The API answers 401 without an owner. Without the
 * setting the gate is closed, as it was until 2026-12: a browser without a session goes to m3 and
 * back, and nothing else is let through. The gate itself lives in `_owner-gate/` as a byte-for-byte
 * copy of tsunagi-m3/tools/owner-gate; `npm run gate:verify` fails when the copy drifts. Change it
 * there, not here.
 *
 * `publicPaths` is for the closed gate: what a browser fetches WITHOUT cookies — the manifest, and
 * the icons it and the document head name. Installing and updating a PWA reads those anonymously,
 * and a 401 there reads to Chrome as "this app has no icon". They are the ACW build's own (dev) set,
 * because brand-preview.mjs points every reference at it — production's icons are never requested
 * here. Anything added to the manifest or the head has to be added here too, or a closed gate serves
 * it only to signed-in pages. The one entry that is neither is `/.well-known/assetlinks.json`, for
 * the head unit's launcher — see its comment below.
 */
import { createGate } from './_owner-gate/gate';
import { ownerOf, unauthorized } from './_owner-gate/owner';

const gate = createGate({
    clientId: 'tuner-preview',
    canonicalHost: 'mss54hp-csl-convert-tuner-preview.pages.dev',
    name: 'MSS54HP CSL CONVERT /// TUNER — ACW',
    publicPaths: [
        '/manifest.webmanifest',
        '/icons/mapping-dev-192.png',
        '/icons/mapping-dev-512.png',
        '/icons/mapping-dev-maskable-192.png',
        '/icons/mapping-dev-maskable-512.png',
        '/icons/mapping-dev-256.png',
        '/icons/mapping-dev-32.png',
        // Asked for by name, without a cookie, by iOS, link previews and bookmark rebuilds; the build
        // puts the dev twins here (brand-preview.mjs, gen-root-icons.mjs).
        '/favicon.ico',
        '/apple-touch-icon.png',
        '/apple-touch-icon-precomposed.png',
        // Read by Chrome, with no cookie, to decide whether TSUNAGI///Manifold (the head unit's
        // launcher, app.tsunagi.e46m3.launcher) may open this build as a full-screen Trusted Web
        // Activity. A 401 here is not an error Chrome reports anywhere: it shows its toolbar and
        // carries on, so the only symptom is an address bar on the car's screen. The file names one
        // package and one signing-certificate fingerprint, both already public (the production
        // build serves the same file, and the launcher's README prints the fingerprint).
        // Measured 401 here on 2026-10-28, before this line existed.
        '/.well-known/assetlinks.json',
    ],
});

/**
 * Served to a signed-in owner only, whether the gate is open or closed (operator, 2026-12-02: data
 * that is someone else's goes only to a signed-in owner — MESH ledger §3a, decision 18).
 *
 * `calibration-decomp.json` is the decompiler's C for BMW's 0401 program (Ghidra). It is in neither
 * public branch (`NOT_FOR_MAIN`, `NOT_FOR_PUBLIC`), and the app does without it: CALIBRATION's CODE
 * view falls back to naming why a block is empty (LogicDiagram.tsx, `loadDecompCorpus`). The service
 * worker does not precache `/data/` and does not keep a 401 (sw.template.js), so an owner who signs
 * in later gets it on the next open.
 *
 * Not here, on purpose: `calibration-graph.json` and `mock/csl-0401-community-patch-v1.partial.bin`.
 * Both are on `main` and served by the production build to anyone, so a 401 here would hide nothing —
 * and PRACTICE runs on the second. Whether they should be public is the operator's question, and it
 * is a question about production.
 */
const OWNER_ONLY = ['calibration-decomp'];

const ownerOnlyFiles: PagesFunction<unknown, string, Record<string, unknown>> = async context => {
    // Decoded, backslashes read as slashes, slashes run together, case folded, and the name looked
    // for anywhere in the path: the asset server is more forgiving than a prefix test (`/%5c…` and
    // `/x%2f..%2f…` reached a guarded file under `wrangler pages dev` in BOOT, 2026-12-02). No other
    // address of this app carries the name.
    const path = new URL(context.request.url).pathname
        // Byte by byte, not decodeURIComponent: that gives up on the whole path over one bad escape.
        .replace(/%([0-9a-f]{2})/gi, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)))
        .replaceAll('\\', '/').replace(/\/{2,}/g, '/').toLowerCase();
    if (OWNER_ONLY.some(name => path.includes(name)) && !ownerOf(context.data)) return unauthorized();
    return context.next();
};

export const onRequest = [gate, ownerOnlyFiles];
