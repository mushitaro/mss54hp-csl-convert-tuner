/**
 * The ACW build is open to everyone, sends nothing without a sign-in, and keeps the file that is not
 * ours with a signed-in owner.
 *
 * The operator opened the ACW builds (AGENTS Co-WORKS; variant still `preview`) to everyone on
 * 2026-12-02 (MESH plan §3.2): no sign-in to use the app, and — the privacy policy's ACW section
 * (`#preview`) — nothing sent without one. The AI features (ASSISTANT through the Matrix connector,
 * SYNC, the records) are for those who have bought MOROMI, signed in. Each of these breaks silently:
 *
 *   1. the deployment is set open, and the build is called ACW;
 *   2. the gate, as functions/_middleware.ts builds it, lets everyone at the app, and keeps
 *      `calibration-decomp.json` (the decompiler's C for BMW's program) to a signed-in owner however
 *      its address is spelled — a prefix test let `/%5c…` and `/x%2f..%2f…` through in BOOT and SMG2;
 *   3. without a sign-in no request reaches `/api/*` — not a record filed as a run ends, not the
 *      outbox, not SYNC, not the store's lists, not the notebook — and a stranger's record is not even
 *      kept to send later; a lapsed owner's is, as before;
 *   4. there is one way out: only ownerApi.ts calls owner-sync's `api`, every `/api/` path in the
 *      code goes through it (the bridge's ticket is behind the same gate state), a lapse is a lapse
 *      only where somebody was signed in, and the disclaimer's gate does not wait on a sign-in;
 *   5. the notice says the new things first, and MOROMI is named on screen only where AI is connected;
 *   6. the free link (operator, 2026-12-23) is the one exception to 3, and a narrow one: `/api/open` has
 *      one door of its own (lib/open/openApi.ts), asked only by a press, and what it publishes needs an
 *      agreement on this tab (verify:open-session holds what may be in it).
 *
 * The browser is simulated as in verify:preview-notice: a meta tag, a Map for localStorage, a recorder
 * for fetch, and the outbox's IndexedDB. The gate's own status is the thing each case varies.
 *
 *   node --experimental-strip-types --import ./scripts/ts-resolve.mjs scripts/verify-acw-open.mjs
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

let fails = 0;
const check = (n, c, d) => { console.log('  ' + (c ? 'PASS' : 'FAIL') + '  ' + n + (c ? '' : ' — ' + (d ?? ''))); if (!c) fails++; };
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// --- 1. the setting and the name ----------------------------------------------------------------
console.log('\n[the ACW build is deployed open, under its name]');
{
    const config = read('wrangler.jsonc');
    check('wrangler.jsonc sets GATE_MODE to open', /"GATE_MODE"\s*:\s*"open"/.test(config));
    const { BUILD_LABEL } = await import('./brand-label.mjs');
    check('the preview variant is called ACW', BUILD_LABEL.preview === 'ACW', BUILD_LABEL.preview);
    check('...and staging is still STAGING', BUILD_LABEL.staging === 'STAGING', BUILD_LABEL.staging);
    const mw = read('functions/_middleware.ts');
    check("the gate's pages name the build ACW", mw.includes("name: 'MSS54HP CSL CONVERT /// TUNER — ACW'"));
    check('...and keep the identifiers: client tuner-preview, the -preview host',
        mw.includes("clientId: 'tuner-preview'") && mw.includes("canonicalHost: 'mss54hp-csl-convert-tuner-preview.pages.dev'"));
}

// --- 2. the gate, as this app builds it ---------------------------------------------------------
console.log('\n[the gate opens the app, and keeps the decompiled program to a signed-in owner]');
{
    globalThis.caches = { default: { match: async () => undefined, put: async () => { } } };
    const realFetch = globalThis.fetch;
    const { onRequest } = await import('../functions/_middleware.ts');
    /** One request through every handler; the last `next` is the asset server, which says 200. */
    const through = async (path, env, cookie) => {
        const request = new Request(`http://localhost:5054${path}`, cookie ? { headers: { cookie } } : {});
        const data = {};
        const run = (i) => (i === onRequest.length
            ? Promise.resolve(new Response('the file', { status: 200 }))
            : onRequest[i]({
                request, data, env: { M3_CLIENT_SECRET: 'x'.repeat(40), ...env },
                next: () => run(i + 1), waitUntil: () => { }, params: {}, functionPath: '',
            }));
        return (await run(0)).status;
    };
    const OPEN = { GATE_MODE: 'open' };
    const OWNER = { GATE_DEV_ACCOUNT: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };

    check('open: the app is served with no sign-in', await through('/', OPEN) === 200);
    check('open: and its assets', await through('/sw.js', OPEN) === 200 && await through('/manifest.webmanifest', OPEN) === 200);
    check('closed (no setting): an asset is a 401 without a sign-in, as before', await through('/sw.js', {}) === 401);
    check('open: the file production also serves stays served (calibration-graph.json)', await through('/data/calibration-graph.json', OPEN) === 200);
    check("open: PRACTICE's partial BIN stays served", await through('/mock/csl-0401-community-patch-v1.partial.bin', OPEN) === 200);

    const DECOMP = [
        '/data/calibration-decomp.json',
        // Spelled other ways.
        '/DATA/Calibration-Decomp.JSON', '//data/calibration-decomp.json', '/data//calibration-decomp.json',
        '/%64ata/calibration-decomp.json', '/data%2Fcalibration-decomp.json', '/./data/calibration-decomp.json',
        '/data/calibration-decomp.json?x=1', '/data/calibration-%64ecomp.json',
        // A backslash, which the asset server reads as a slash.
        '/%5cdata/calibration-decomp.json', '/data%5ccalibration-decomp.json', '/%5C%5Cdata%5Ccalibration-decomp.json',
        // Another folder first, and back out of it.
        '/x%2f..%2fdata%2fcalibration-decomp.json', '/x/..%5cdata%5ccalibration-decomp.json', '/.%2fdata/calibration-decomp.json',
        // Case and escapes together.
        '/%44%41%54%41%5c%43alibration-%44ecomp.json',
        // An escape that is none: the rest of the path still says where it is.
        '/%zz/data/calibration-decomp.json', '/data/calibration-decomp.json/%', '/%64ata/calibration-decomp.json/%E3%81',
    ];
    for (const path of DECOMP) {
        const anon = await through(path, OPEN);
        const owner = await through(path, { ...OPEN, ...OWNER });
        check(`${path}: 401 without a sign-in, served to a signed-in owner`, anon === 401 && owner === 200, `anon ${anon}, owner ${owner}`);
    }
    check('decoded once, as the asset server does: an escaped escape names no file and is left to its 404',
        await through('/data/calibration%252ddecomp.json', OPEN) === 200);

    const answers = [
        ['the right', () => Response.json({ active: true, account_id: OWNER.GATE_DEV_ACCOUNT, scopes: ['owner_preview'] }), 200],
        ['a sign-in without the right', () => Response.json({ active: true, account_id: OWNER.GATE_DEV_ACCOUNT, scopes: ['account'] }), 401],
        ['a sign-in m3 ended', () => Response.json({ active: false }), 401],
        ['m3 not answering', () => Promise.reject(new Error('down')), 401],
    ];
    let n = 0;
    for (const [what, answer, status] of answers) {
        globalThis.fetch = async () => answer();
        // A token of its own each time: the gate remembers the ones it let in for a minute.
        const cookie = `__Host-owner=${'abcd'[n++].repeat(43)}`;
        const got = await through('/data/calibration-decomp.json', OPEN, cookie);
        check(`${what}: the decompiled program ${status === 200 ? 'is served' : 'is a 401'}`, got === status, `got ${got}`);
        check(`${what}: the app itself is served`, await through('/', OPEN, cookie) === 200);
    }
    globalThis.fetch = realFetch;
}

console.log('\n[without the decompiled program, CALIBRATION still works: its CODE view names why a block is empty]');
{
    const realFetch = globalThis.fetch;
    const asked = [];
    globalThis.fetch = async (url) => { asked.push(String(url)); return new Response('{"error":"unauthorized"}', { status: 401 }); };
    const { loadDecompCorpus } = await import('../src/lib/calibration/catalog.ts');
    const first = await loadDecompCorpus().then(() => 'loaded', (e) => String(e.message));
    check('a 401 is a refusal the caller can catch, not a corpus', /HTTP 401/.test(first), first);
    await loadDecompCorpus().catch(() => { });
    check('...and is asked again later (signed in by then), not remembered', asked.length === 2, `${asked.length} asks`);
    const diagram = read('src/components/calibration/LogicDiagram.tsx');
    check('LogicDiagram swallows the refusal and leaves corpus null',
        /loadDecompCorpus\(\)\s*\.then\(c => \{ if \(live\) setCorpus\(c\); \}\)\s*\.catch\(\(\) => \{\}\);/.test(diagram));
    // buildCode without a corpus is the listing verify:cal-logic already draws, block by block.
    check('verify:cal-logic draws the listing with no corpus', /buildCode\(g, d, ctx\)/.test(read('scripts/verify-cal-logic.mjs')));
    globalThis.fetch = realFetch;
}

// --- 3. nothing is sent without a sign-in -------------------------------------------------------
console.log('\n[without a sign-in, nothing reaches /api/*, and a stranger\'s record is not kept]');

let variant = 'preview';
globalThis.document = {
    querySelector: (selector) =>
        selector === 'meta[name="app-variant"]' ? (variant ? { getAttribute: () => variant } : null)
            : selector === 'meta[name="build-id"]' ? { getAttribute: () => '645.b5e535a' }
                : null,
};
class MemoryStorage {
    #items = new Map();
    getItem(k) { return this.#items.has(k) ? this.#items.get(k) : null; }
    setItem(k, v) { this.#items.set(k, String(v)); }
    removeItem(k) { this.#items.delete(k); }
    clear() { this.#items.clear(); }
}
const storage = new MemoryStorage();
Object.defineProperty(globalThis, 'localStorage', { get: () => storage, configurable: true });

/** What the gate says for this case, and every request made. */
let gate = { state: 'expired' };
const requests = [];
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    requests.push({ url: String(url), method });
    if (/^\/_gate\/status(\?t=\d+)?$/.test(String(url))) {
        if (gate.state === 'down') throw new Error('offline');
        return json(200, gate);
    }
    if (url === '/api/diagnostics' && method === 'POST') return json(200, { storedBytes: 1 });
    if (String(url).startsWith('/api/')) return json(200, { sessions: [], diagnostics: [], entries: [] });
    return json(404, { error: 'not_found' });
};
const apiSince = (mark) => requests.slice(mark).filter((r) => r.url.startsWith('/api/'));
const settle = async () => {
    for (let quiet = 0, seen = -1; quiet < 3; quiet = requests.length === seen ? quiet + 1 : 0) {
        seen = requests.length;
        await new Promise((r) => setTimeout(r, 20));
    }
};

// The outbox's IndexedDB, as small as verify:preview-notice's.
globalThis.indexedDB = (() => {
    const dbs = new Map();
    const request = (run) => {
        const r = { result: undefined, error: null, onsuccess: null, onerror: null };
        queueMicrotask(() => { try { r.result = run(); r.onsuccess?.(); } catch (e) { r.error = e; r.onerror?.(); } });
        return r;
    };
    const storeApi = (s) => ({
        add: (value) => request(() => { const key = s.next++; s.rows.set(key, { ...value, [s.keyPath]: key }); return key; }),
        getAll: () => request(() => [...s.rows.values()]),
        getAllKeys: () => request(() => [...s.rows.keys()]),
        delete: (key) => request(() => { s.rows.delete(key); }),
        count: () => request(() => s.rows.size),
    });
    return {
        open(name) {
            const r = { result: undefined, error: null, onupgradeneeded: null, onsuccess: null, onerror: null };
            queueMicrotask(() => {
                if (name !== 'tuner-outbox') { r.error = new Error(`${name} is not simulated`); r.onerror?.(); return; }
                const fresh = !dbs.has(name);
                if (fresh) dbs.set(name, new Map());
                const stores = dbs.get(name);
                r.result = {
                    createObjectStore: (n, o) => { stores.set(n, { keyPath: o?.keyPath, rows: new Map(), next: 1 }); },
                    transaction: (n) => ({ objectStore: () => storeApi(stores.get(n)) }),
                    close: () => { },
                };
                if (fresh) r.onupgradeneeded?.();
                r.onsuccess?.();
            });
            return r;
        },
        /** Empties the outbox between cases. */
        reset() { dbs.clear(); },
    };
})();

const notice = await import('../src/lib/session-sync/preview-notice.ts');
const { outbox } = await import('../src/lib/session-sync/owner-sync.ts');
const client = await import('../src/lib/session-sync/client.ts');
const diagnostics = await import('../src/lib/session-sync/diagnostics.ts');
const { signedInBefore } = await import('../src/lib/session-sync/ownerApi.ts');
const pending = outbox('tuner-outbox');

const record = (id) => ({
    id, kind: 'read', createdAt: Date.now(), completed: false, error: 'no answer', vin: 'MOCKVIN0000000001',
    softwareVersion: '0401', transport: 'serial', mock: true, sessionId: null, report: null, events: null,
});
/** Every store call the app makes, each expected to refuse with `kind` and send nothing. */
const storeCalls = () => [
    ['the store list (SYNC panel)', () => client.listStoredSessions()],
    ['a pull from the store', () => client.restoreSession('s1')],
    ['a delete in the store', () => client.deleteStoredSession('s1')],
    ['the notebook, read as a session opens', () => client.pullNotebook('s1')],
    ['the diagnostics list', () => diagnostics.listStoredDiagnostics()],
];
const refusedAs = async (fn) => { try { await fn(); return 'no refusal'; } catch (e) { return e instanceof client.SyncError ? e.kind : String(e); } };

/** A fresh device: nothing stored, nothing waiting. The notice is answered unless said otherwise. */
const device = (opts = {}) => {
    storage.clear();
    globalThis.indexedDB.reset();
    if (opts.account) storage.setItem('owner-sync:account', opts.account);
    if (opts.notice !== false) notice.acknowledgePreviewNotice();
};

// Before the notice is answered. First of all the scenes, and on purpose: preview-notice.ts keeps
// its answer for the life of the page, and diagnostics.ts holds the copy this process loaded first.
// Once any scene below answers the notice, clearing storage or importing the module again cannot
// take this process back before it — a scene written later would quietly test the other road.
{
    gate = { state: 'expired' };
    device({ notice: false });
    check('this process has not answered the notice yet (else the scenes below test the other road)',
        !notice.previewNoticeAcknowledged());
    let mark = requests.length;
    const up = await diagnostics.uploadDiagnostic(record('before-stranger'));
    await settle();
    check('a stranger before the notice: nothing is sent — not even the gate is asked', requests.length === mark,
        JSON.stringify(requests.slice(mark)));
    check('...nothing is kept to send later', (await pending.count()) === 0);
    check('...and says so', !up.ok && /not signed in/.test(up.reason), JSON.stringify(up));
    mark = requests.length;
    check('...and the flush sends nothing', (await diagnostics.flushDiagnostics()) === 0 && requests.length === mark);

    device({ account: '#TEST', notice: false });
    mark = requests.length;
    const kept = await diagnostics.uploadDiagnostic(record('before-owner'));
    await settle();
    check('an owner who signed in here before, before the notice: nothing is sent', apiSince(mark).length === 0,
        JSON.stringify(apiSince(mark)));
    check('...and the record waits in the outbox, as the policy says', (await pending.count()) === 1);
    check('...saying it waits for the notice', !kept.ok && /notice/.test(kept.reason), JSON.stringify(kept));
}

{
    gate = { state: 'expired' };   // what the open gate answers somebody who never signed in
    device();
    check('a stranger: never signed in on this device', !signedInBefore());
    let mark = requests.length;
    const up = await diagnostics.uploadDiagnostic(record('stranger-1'));
    await settle();
    check('a stranger: a record filed as a run ends sends nothing', apiSince(mark).length === 0, JSON.stringify(apiSince(mark)));
    check('...and is not kept to send later', (await pending.count()) === 0);
    check('...and says so', !up.ok && /not signed in/.test(up.reason), JSON.stringify(up));
    check('...having asked the gate, which carries nothing of theirs', requests.slice(mark).every((r) => r.url.startsWith('/_gate/status')));
    mark = requests.length;
    check('a stranger: the outbox flush sends nothing', (await diagnostics.flushDiagnostics()) === 0 && apiSince(mark).length === 0);
    for (const [what, fn] of storeCalls()) {
        mark = requests.length;
        const kind = await refusedAs(fn);
        check(`a stranger: ${what} refuses as "sign in"`, kind === 'signIn', kind);
        check(`...with no request to /api/`, apiSince(mark).length === 0, JSON.stringify(apiSince(mark)));
    }

    gate = { state: 'unknown' };
    device();
    mark = requests.length;
    await diagnostics.uploadDiagnostic(record('stranger-3'));
    check('a stranger while m3 cannot be asked: nothing sent, nothing kept', apiSince(mark).length === 0 && (await pending.count()) === 0);
    gate = { state: 'down' };
    device();
    mark = requests.length;
    await diagnostics.uploadDiagnostic(record('stranger-4'));
    check('a stranger offline: nothing sent, nothing kept', apiSince(mark).length === 0 && (await pending.count()) === 0);
}
{
    gate = { state: 'expired' };   // a lapsed sign-in on a device that had one
    device({ account: '#TEST' });
    check('a lapsed owner: signed in on this device before', signedInBefore());
    let mark = requests.length;
    await diagnostics.uploadDiagnostic(record('lapsed-1'));
    check('a lapsed owner: a record sends nothing', apiSince(mark).length === 0, JSON.stringify(apiSince(mark)));
    check('...and waits in the outbox for them, as the policy says', (await pending.count()) === 1);
    for (const [what, fn] of storeCalls().slice(0, 1)) {
        mark = requests.length;
        const kind = await refusedAs(fn);
        check(`a lapsed owner: ${what} refuses as "signed out"`, kind === 'expired', kind);
        check('...with no request to /api/', apiSince(mark).length === 0);
    }
    gate = { state: 'unknown' };
    mark = requests.length;
    await diagnostics.uploadDiagnostic(record('lapsed-2'));
    check('an owner while m3 cannot be asked: nothing sent, the record waits', apiSince(mark).length === 0 && (await pending.count()) === 2);
    const kind = await refusedAs(() => client.listStoredSessions());
    check('...and the store says it could not confirm, not "signed out"', kind === 'unreachable', kind);

    gate = { state: 'active', account_label: '#TEST' };
    mark = requests.length;
    const sent = await diagnostics.flushDiagnostics();
    check('signed in again: what waited goes', sent === 2, `${sent} sent`);
    mark = requests.length;
    const up = await diagnostics.uploadDiagnostic(record('active-1'));
    await settle();
    check('signed in: a record goes straight out', up.ok && apiSince(mark).some((r) => r.url === '/api/diagnostics' && r.method === 'POST'));
    mark = requests.length;
    const list = await client.listStoredSessions();
    check('signed in: the store answers', Array.isArray(list) && apiSince(mark).length === 1);
}
{
    gate = { state: 'active', account_label: '#NEW' };
    device();
    await diagnostics.flushDiagnostics();
    check('the first time the gate says active, this device remembers the account', signedInBefore());
}

// --- 4. one way out, and what depends on a sign-in ----------------------------------------------
console.log('\n[one way out; a lapse needs a sign-in to have lapsed; the disclaimer waits on nobody]');
{
    const src = new URL('../src/', import.meta.url);
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
        .filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f))
        .map((f) => ({ name: f.replaceAll('\\', '/'), text: readFileSync(join(src.pathname.replace(/^\/(\w:)/, '$1'), f), 'utf8') }));
    const importsApi = files.filter((f) => /import\s*\{[^}]*\bapi\b[^}]*\}\s*from\s*'[^']*owner-sync'/.test(f.text));
    check('only ownerApi.ts calls owner-sync\'s api()', JSON.stringify(importsApi.map((f) => f.name)) === '["lib/session-sync/ownerApi.ts"]',
        importsApi.map((f) => f.name).join(', '));
    const loose = [];
    for (const f of files.filter((x) => x.name !== 'lib/session-sync/owner-sync.ts')) {
        const lines = f.text.split('\n');
        for (const [i, line] of lines.entries()) {
            if (/^\s*(\*|\/\/|\/\*)/.test(line) || !/['"`]\/api\//.test(line)) continue;
            // The call may open a few lines up, its type argument spread over them.
            if (/\b(ownerApi|call)(<|\()/.test(lines.slice(Math.max(0, i - 3), i + 1).join(' '))) continue;
            // The bridge's ticket: its client runs only while `allowed`, which the page ties to the gate (below).
            if (f.name === 'hooks/useAssistantBridge.ts' && /ticketUrl:/.test(line)) continue;
            // The public store has a door of its own, checked below.
            if (f.name === 'lib/open/openApi.ts' && /\/api\/open\$\{path\}/.test(line)) continue;
            loose.push(`${f.name}: ${line.trim()}`);
        }
    }
    check('every /api/ path in the code goes through ownerApi (call() is built on it)', loose.length === 0, loose.join(' | '));
    const code = (t) => t.split('\n').filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n');
    const opening = files.filter((f) => /\/api\/open/.test(code(f.text))).map((f) => f.name);
    check('only lib/open/openApi.ts calls /api/open', JSON.stringify(opening) === '["lib/open/openApi.ts"]', opening.join(', '));
    const door = code(read('src/lib/open/openApi.ts'));
    check('...and nothing else of the store', !/\/api\/(?!open)/.test(door) && (door.match(/\bfetch\(/g) ?? []).length === 1);
    check('...publishing refuses first where this tab has not agreed', /function publish\([^)]*\)[^{]*\{\s*if \(!openConsent\(\)\) throw/.test(door));
    const begins = files.filter((f) => /\bbeginOpen\(/.test(code(f.text)) && f.name !== 'lib/open/openTab.ts').map((f) => f.name);
    check('an agreement is given in one place, the free link\'s start', JSON.stringify(begins) === '["hooks/useOpenLink.ts"]', begins.join(', '));
    const clientSrc = read('src/lib/session-sync/client.ts');
    check('call() asks ownerApi, not api', /await ownerApi<[^>]*>\(path, init\)/.test(clientSrc) && !/\bawait api</.test(clientSrc));

    const page = read('src/app/page.tsx');
    check('ASSISTANT runs only while the gate says signed in',
        /const assistantAllowed = assistantOffered && gate\.state === 'active';/.test(page)
        && /useAssistantBridge\(\{\s*allowed: assistantAllowed,/.test(page));
    check('the free link starts only from the consent\'s own answer',
        (page.match(/openLink\.start\(/g) ?? []).length === 1 && /<ConsentDialog[^\n]*onAgree=\{\(\) => \{ setOpenStep\(null\); openLink\.start\(openAt\); \}\}/.test(page));
    check('...and is asked for only by pressing ACW', (page.match(/\bopenInfo\(\)/g) ?? []).length === 1 && (page.match(/chooseAssistant\(\)/g) ?? []).length === 1);
    check('...and never beside a sign-in', page.includes("signedIn: gate.state === 'active'") && /useOpenLink\(\{\s*offered: assistantOffered,/.test(page));
    const lists = read('src/components/open/PublicSessions.tsx');
    check('the public list loads on a press, not by itself', !/useEffect/.test(lists));
    // One word in the header, not two (operator, 2026-12-22): ACW is the switch where there is an assistant.
    check('ACW is the switch: the badge stands down for it, and no AI stands beside it',
        page.includes('{badgeLabel && !assistantOffered && (') && /aria-label=\{`\$\{badgeLabel\} ASSISTANT`\}/.test(page) && !/>\s*AI\s*<\/button>/.test(page));
    check('a lapse is heard from the gate only where somebody was signed in',
        page.includes("const lapsed = isPreviewBuild && (lapse !== null || (gate.state === 'expired' && signedInBefore()));"));
    const sync = read('src/hooks/useSessionSync.ts');
    check("SYNC says 'sign in' to a stranger and 'signed out' to a lapsed owner",
        sync.includes("gate === 'expired' ? (signedInBefore() ? 'signedOut' : 'signIn')"));
    const { describeSync } = await import('../src/lib/session-sync/status.ts');
    const look = describeSync({ phase: 'signIn', pending: 3 });
    check('...and the stranger\'s SYNC cannot be pressed, and says why', look.disabled && look.label === 'Sign in to sync' && /nothing is sent/i.test(look.title));

    for (const file of ['src/lib/session-sync/preview-notice.ts', 'src/hooks/useDisclaimer.ts', 'src/components/DisclaimerDialog.tsx']) {
        check(`${file} does not ask the gate — the disclaimer shows signed in or not`, !/gateStatus|useGateStatus|signedInBefore/.test(read(file)));
    }
    check('the first-run dialog is up for a stranger, whatever an old "don\'t show again" says',
        notice.firstRunDialogOpen({ preview: true, disclaimerAcknowledged: true, noticeAcknowledged: false }));
}

// --- 5. the words -------------------------------------------------------------------------------
console.log('\n[the notice opens with who it is for; MOROMI is named only where AI is connected]');
{
    const { ACW_COPY } = await import('../src/lib/session-sync/acwCopy.ts');
    const { PREVIEW_NOTICE, AI_FEATURES } = await import('../src/lib/session-sync/preview-notice-copy.ts');
    for (const lang of ['ja', 'en']) {
        const n = PREVIEW_NOTICE[lang];
        check(`${lang}: the notice opens with the family's sentence`, n.open === ACW_COPY[lang].open);
        check(`${lang}: ...says who the AI features are for`, n.ai === ACW_COPY[lang].ai(AI_FEATURES[lang]));
        check(`${lang}: ...then the one exception, its agreement, and what it never publishes`, /公開に同意|agree to publishing/.test(n.openLink) && /VIN/.test(n.openLink));
        check(`${lang}: ...and that what follows is sent only while signed in`, n.lead === ACW_COPY[lang].sentWhenSignedIn);
    }
    check('the notice is asked again of everyone (preview-notice:v3)', notice.PREVIEW_NOTICE_KEY === 'preview-notice:v3', notice.PREVIEW_NOTICE_KEY);
    const acw = read('src/lib/session-sync/acwCopy.ts');
    const smg2 = (() => { try { return readFileSync('C:/Users/kazuh/E46M3SMG2_TuningTool/src/lib/acwCopy.ts', 'utf8'); } catch { return null; } })();
    if (smg2 !== null) check('acwCopy.ts is the family\'s, word for word (SMG2)', acw.replace(/\r\n/g, '\n') === smg2.replace(/\r\n/g, '\n'));

    // Where MOROMI and MESH are on screen. Comments are not on screen.
    const src = new URL('../src/', import.meta.url);
    const onScreen = (text) => text.split('\n').filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n');
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
        .filter((f) => /\.tsx?$/.test(f))
        .map((f) => ({ name: f.replaceAll('\\', '/'), text: onScreen(readFileSync(join(src.pathname.replace(/^\/(\w:)/, '$1'), f), 'utf8')) }));
    // The credits' supporters line ("most MOROMI first") thanks those who brewed it; it asks nothing.
    // Mate (lib/mate) is a copy that shows nothing, and has a `.work(` of its own.
    const naming = files.filter((f) => /MOROMI|\.work\(/.test(f.text) && f.name !== 'components/CreditsDialog.tsx' && !f.name.startsWith('lib/mate/')).map((f) => f.name).sort();
    check('MOROMI is named in the family\'s sentences, the ACW switch\'s words, and nowhere else (the credits aside)',
        JSON.stringify(naming) === JSON.stringify(['lib/dialog-text.ts', 'lib/session-sync/acwCopy.ts']), naming.join(', '));
    const credits = files.find((f) => f.name === 'components/CreditsDialog.tsx').text.split('\n').filter((l) => /MOROMI/.test(l));
    check('...and the credits name it only in the supporters\' order', credits.length === 2 && credits.every((l) => /supportersAsOf/.test(l)), credits.join(' | '));
    const dialog = files.find((f) => f.name === 'lib/dialog-text.ts').text;
    check('...in the dialogs, only the ACW switch\'s signed-in way: its title and its line, in each language',
        (dialog.match(/MOROMI/g) ?? []).length === 4 && (dialog.match(/titleAssistantSignIn: '[^']*MOROMI/g) ?? []).length === 2 && !/\.work\(/.test(dialog));
    const chooser = files.find((f) => f.name === 'app/page.tsx').text;
    check('...and it is shown in the ACW switch\'s dialog alone', (chooser.match(/titleAssistantSignIn/g) ?? []).length === 1 && /<ChooseDialog[\s\S]{0,400}titleAssistantSignIn/.test(chooser));
    const meshUsers = files.filter((f) => /\bmeshUrl\(/.test(f.text) && f.name !== 'config/links.ts').map((f) => f.name).sort();
    check('MESH is linked from the ACW switch and the credits\' colophon only',
        JSON.stringify(meshUsers) === JSON.stringify(['app/page.tsx', 'components/CreditsDialog.tsx']), meshUsers.join(', '));
}

console.log(fails === 0 ? '\nall checks passed' : `\n${fails} check(s) FAILED`);
process.exit(fails === 0 ? 0 : 1);
