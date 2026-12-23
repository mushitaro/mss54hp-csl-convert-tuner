/**
 * What the free link publishes, and what it can never publish (lib/open, functions/api/open).
 *
 * The operator's decisions of 2026-12-22/23 and the privacy policy (m3 `#open-sessions`): without a
 * sign-in the assistant works, and the sessions stopped or saved meanwhile are public to every owner.
 * Never the VIN, the DME's file, a value this session did not change, a date, a place, the session's
 * name, a file's name or the owner's own words; never PRACTICE. Each breaks silently:
 *
 *   1. a session filled with all of those, planted in every field, gives a public one holding none;
 *   2. what is published is right: changed cells with their new value, seconds from the start, the VE
 *      map marked as only calculated where the saved file has none of it, every catalog name let through;
 *   3. the server stores what it copied, not what arrived; a second save replaces the first; the code,
 *      and only the code, deletes; the day's limit holds; switched off it is not there;
 *   4. the tab publishes only while its consent stands: twelve hours, this tab, ACW on;
 *   5. a simulated car is refused in each of the ways a session shows it.
 *
 *   node --experimental-strip-types --import ./scripts/ts-resolve.mjs scripts/verify-open-session.mjs
 */
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync, gzipSync } from 'node:zlib';

let fails = 0;
const check = (n, c, d) => { console.log('  ' + (c ? 'PASS' : 'FAIL') + '  ' + n + (c ? '' : ' — ' + (typeof d === 'string' ? d : JSON.stringify(d ?? '')).slice(0, 400))); if (!c) fails++; };
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const S = await import('../src/lib/open/publicSession.ts');
const B = await import('../src/lib/open/buildPublic.ts');
const { SYMPTOM_IDS, SYMPTOMS } = await import('../src/lib/open/symptoms.ts');
const { OPEN_WORDS, channelName } = await import('../src/lib/open/words.ts');

globalThis.fetch = async () => new Response(read('public/data/calibration-graph.json'), { headers: { 'content-type': 'application/json' } });
const { loadCalCatalog } = await import('../src/lib/calibration/catalog.ts');
const { params } = await loadCalCatalog();

// ── the session everything is planted in ─────────────────────────────────────────────────────────
const VIN = 'XXXTESTCAR7391846';
const file = readFileSync(new URL('../public/mock/csl-0401-community-patch-v1.partial.bin', import.meta.url));
const base = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
const tuned = base.slice(0);
const AT = Date.UTC(2026, 11, 23, 5, 41, 7);
const words = `15時20分、${VIN} も ${VIN.slice(-7)} も、2026-12-23 14:41 に、owner@example.com と https://example.com/x と 090-1234-5678、わたしのM3`;
const point = (i, more = {}) => ({ time: 1_766_468_467 + i * 0.1, rpm: 800 + i, rawLoad: 3, correctedLoad: 3, stft1: 1, stft2: 1, ltft1: 1, ltft2: 1, coolantTemp: 88, exhaustTemp: 400, altitude: 1234.5, latitude: 35.7, mapsUrl: words, ...more });
const session = (more = {}) => ({
    id: 'local-session-id', seq: 7, label: 'わたしのM3', createdAt: AT, updatedAt: AT, parentSessionId: null, status: 'draft', process: 'VE',
    logFileName: '夜の箱根.csv', baseFileName: `${VIN}.bin`, binaryFileName: `Tune_${VIN}.bin`, flashHistory: [{ at: AT, practice: false, sha256: 'f'.repeat(64) }],
    baseOrigin: { kind: 'dme', vin: VIN, softwareVersion: '0401', readAt: AT },
    tuneSettings: { applyPatch: true, writeVe: false, secretNote: words, filterConfig: { enableMinTemp: true, minTemp: 65, note: words }, interpolationTable: [{ rpm: 1000, factor: 1.02 }] },
    adaptationResets: [{ at: AT, before: { readings: [{ symbol: 'LAA_F', value: 1.04 }] }, after: { readings: [{ symbol: 'LAA_F', value: 1 }] } }],
    ...more,
});
const entry = (id, body) => ({ id, sessionId: 'local-session-id', at: AT, by: 'assistant', device: 'わたしのナビ', body });
const entries = [
    entry('e1', { kind: 'plan', purpose: `アイドリングを 2 分 ${words}`, hypothesis: '弁の学習値がずれている', criteria: '差が 5 % を超えたら直す', steps: [{ do: '暖機後に 2 分待つ' }], watch: [{ address: 'FFD1A2', bytes: 2, every: 1, label: `点火遅角 ${VIN}` }] }),
    entry('e2', { kind: 'note', text: `運転者の言葉 ${words}` }),
    entry('e3', { kind: 'read', text: `空気が余っている ${words}`, sure: 'mid', evidence: { run: 1, from: 0, to: 1, channels: ['rpm'] } }),
    entry('e4', { kind: 'read', text: '取り下げた仮説', sure: 'low' }),
    entry('e5', { kind: 'status', re: 'e4', to: 'withdrawn' }),
    entry('e6', { kind: 'answer', re: 'e3', text: `持ち主の返事 ${words}` }),
];
const ac = params.find((p) => p.name === 'K_LFR_NSOLL_AC');
new DataView(tuned).setUint16(ac.run.address, new DataView(base).getUint16(ac.run.address) + 40);
const ve = params.find((p) => p.name.startsWith('kf_rf_soll ('));
const at = (buf, i) => new DataView(buf).getUint16(ve.run.address + i * 2) / 1000;
const veMap = { xAxis: [], yAxis: [], data: Array.from({ length: 24 }, (_, r) => Array.from({ length: 20 }, (_, c) => at(base, r * 20 + c))) };
veMap.data[5][3] = at(base, 103) + 0.031;
const spelled = [...VIN.slice(0, 4)].map((c) => c.charCodeAt(0).toString(16).toUpperCase()).join('');
const data = Array.from({ length: 50 }, (_, i) => point(i, { watch: { FFD1A2: i % 9 ? '01F4' : spelled }, ...(i === 9 ? { mark: `step 1: ${words}` } : {}) }));
const input = (more = {}) => ({ session: session({ veMapSnapshot: veMap }), ancestors: [], runs: [{ data }], binaries: { sessionId: 'x', baseBinaryBuffer: base, tunedBinaryBuffer: tuned }, entries, params, symptoms: ['idle'], app: '687.dc1ab52', ...more });

// ── 1 ────────────────────────────────────────────────────────────────────────────────────────────
console.log('\n[what must never be in a public session, planted everywhere]');
const built = B.buildPublic(input());
check('the session is built', built.ok, built.problem);
const pub = built.session;
const text = JSON.stringify(pub);
for (const [what, needle] of [
    ['the VIN', new RegExp(VIN, 'i')], ['its last seven', new RegExp(VIN.slice(-7))], ['a VIN spelled in watched bytes', new RegExp(spelled)],
    ['the session\'s name', /わたしのM3/], ['a file name', /\.bin|\.csv|箱根/], ['a mail address', /example\.com/], ['a telephone number', /090/],
    ['a date', /2026-12-23|14:41|15時|17664684/], ['the altitude', /altitude|1234\.5/], ['a place', /latitude|35\.7|mapsUrl/], ['the device\'s name', /ナビ/],
    ['the driver\'s words', /運転者の言葉/], ['the owner\'s answer', /持ち主の返事/], ['a withdrawn finding', /取り下げた/], ['a hash of a file', /f{64}/], ['the local id', /local-session-id/],
    ['a setting nobody named', /secretNote/],
]) check(`no trace of ${what}`, !needle.test(text), text.match(needle)?.[0]);
check('its keys are the ones written down', Object.keys(pub).sort().join() === 'app,changes,correction,findings,learned,mode,month,runs,settings,software,symptoms,v,writes', Object.keys(pub).join());
check('the calibration goes as changed cells only', pub.changes.reduce((n, c) => n + c.now.length, 0) === 2 && text.length < 20_000, pub.changes);
check('altitude is not a channel, by name', !S.LOG_CHANNELS.includes('altitude'));

// ── 2 ────────────────────────────────────────────────────────────────────────────────────────────
console.log('\n[what is in it is right]');
const acc = pub.changes.find((c) => c.name === 'K_LFR_NSOLL_AC');
check('a changed constant: its name, its new value, its unit', acc?.now.length === 1 && acc.now[0][1] === ac.run.scaling.toPhysical(new DataView(tuned).getUint16(ac.run.address)) && acc.units === 'rpm' && !acc.calculated, acc);
check('...without the old value', !JSON.stringify(acc).includes(String(ac.run.scaling.toPhysical(new DataView(base).getUint16(ac.run.address)))), acc);
check('...and without the catalog tool\'s stamp', !/HW:211|find routine/.test(text));
const vec = pub.changes.find((c) => c.name === 'kf_rf_soll');
check('the VE map that was only calculated is marked so, with its one changed cell', vec?.calculated === true && vec.now.length === 1 && vec.now[0][0] === 103 && Math.abs(vec.now[0][1] - veMap.data[5][3]) < 0.0006, vec);
{
    const both = tuned.slice(0);
    new DataView(both).setUint16(ve.run.address + 206, Math.round(veMap.data[5][3] * 1000));
    const c = B.buildPublic(input({ binaries: { sessionId: 'x', baseBinaryBuffer: base, tunedBinaryBuffer: both } })).session.changes.filter((x) => x.name === 'kf_rf_soll');
    check('...and one in the saved file is not, and is there once', c.length === 1 && !c[0].calculated && c[0].now.length === 1, c);
}
{
    const dropped = params.filter((p) => p.run && p.runMathOk && !S.CAL_NAME.test(B.symbol(p.name))).map((p) => p.name);
    check(`every name in the catalog (${params.length}) can be published`, dropped.length === 0, dropped);
    const names = params.map((p) => B.symbol(p.name));
    check('...and no two become one', new Set(names).size === new Set(params.map((p) => p.name)).size, names.filter((n, i) => names.indexOf(n) !== i).slice(0, 5));
}
const log = pub.runs[0].log;
check('samples count seconds from the start', log.channels[0] === 't' && log.rows[0][0] === 0 && log.rows[49][0] === 4.9, [log.rows[0], log.rows[49]]);
check('a CSV that counts milliseconds becomes seconds', B.buildPublic(input({ runs: [{ data: data.map((p, i) => ({ ...p, time: i * 100 })) }] })).session.runs[0].log.rows[49][0] === 4.9);
check('what was watched, with the label the plan gave it', pub.runs[0].watch[0].address === 'FFD1A2' && /^点火遅角/.test(pub.runs[0].watch[0].label) && pub.runs[0].watch[0].values.length === 44, pub.runs[0].watch[0].values.length);
check('a step done goes as its number', JSON.stringify(pub.runs[0].steps) === '[[0.9,1]]', pub.runs[0].steps);
check('month, software, writes, learned, trouble', pub.month === '2026-12' && pub.software === '0401' && pub.writes === 1 && pub.learned[0].before[0][1] === 1.04 && pub.symptoms[0] === 'idle', pub);
check('the plan and the standing hypothesis are there', pub.findings.map((f) => f.kind).join() === 'plan,read' && /弁の学習値/.test(pub.findings[0].hypothesis), pub.findings);
check('a length of time in words stays', S.cleanText('2 時間走って 30 秒待つ', 99) === '2 時間走って 30 秒待つ', S.cleanText('2 時間走って 30 秒待つ', 99));
check('nothing to publish is not published', !B.buildPublic(input({ runs: [], binaries: null, entries: [], session: session({ tuneSettings: undefined, adaptationResets: [], flashHistory: [] }) })).ok);
{
    const long = Array.from({ length: 36_000 }, (_, i) => point(i, { watch: { FFD1A2: '01F4' } }));
    const t = performance.now();
    const r = B.buildPublic(input({ runs: [{ data: long }] }));
    check('an hour of log is put together in a moment', r.ok && performance.now() - t < 5000, `${Math.round(performance.now() - t)} ms`);
}

// ── 3 ────────────────────────────────────────────────────────────────────────────────────────────
console.log('\n[the server: its own copy, one code, a day\'s limit, and off]');
{
    const db = new DatabaseSync(':memory:');
    db.exec(read('migrations/0009_open_sessions.sql'));
    // D1 numbers ?1 and ?2; node:sqlite takes them in order.
    const stmt = (sql0, args = [], sql = sql0.replace(/\?\d/g, '?')) => ({
        bind: (...a) => stmt(sql, a),
        first: async () => db.prepare(sql).get(...args) ?? null,
        all: async () => ({ results: db.prepare(sql).all(...args) }),
        run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    });
    const bucket = new Map();
    const env = {
        OPEN_LINK: 'on', OPEN_TAB_URL: 'wss://r.test/open/tab', OPEN_MCP_URL: 'https://r.test/mcp',
        RUNS_DB: { prepare: (sql) => stmt(sql), batch: async (l) => Promise.all(l.map((x) => x.all())) },
        OPEN_BUCKET: {
            put: async (k, v) => { bucket.set(k, Buffer.from(v)); },
            get: async (k) => (bucket.has(k) ? { body: new Blob([bucket.get(k)]).stream() } : null),
            delete: async (k) => { bucket.delete(k); },
        },
    };
    const api = await import('../functions/api/open/index.ts');
    const many = await import('../functions/api/open/sessions/index.ts');
    const single = await import('../functions/api/open/sessions/[id].ts');
    const O = 'http://localhost:5054';
    const call = async (fn, { method = 'GET', q = '', headers = {}, body, params: p = {}, e = env } = {}) => {
        const request = new Request(`${O}/api/open/sessions${q}`, { method, headers: { origin: O, ...(body ? { 'content-length': String(body.byteLength) } : {}), ...headers }, ...(body ? { body, duplex: 'half' } : {}) });
        const r = await fn({ request, env: e, params: p });
        const t = await r.text();
        return { status: r.status, body: t ? JSON.parse(t) : null };
    };
    const post = (s, headers = {}, e = env) => call(many.onRequestPost, { method: 'POST', body: gzipSync(JSON.stringify(s)), headers, e });

    const first = await post(pub);
    check('published: an id and a code', first.status === 200 && /^[0-9a-z]{16}$/.test(first.body.id) && /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$/.test(first.body.code), first);
    check('the code is not in the database, nor in what is stored', !JSON.stringify(db.prepare('SELECT * FROM open_sessions').all()).includes(first.body.code.replaceAll('-', '')) && ![...bucket.values()].some((v) => gunzipSync(v).includes(first.body.code)));
    const evil = await post({ ...pub, vin: VIN, note: 'x', runs: [{ ...pub.runs[0], secret: words }], findings: [{ kind: 'read', text: words, sure: 'low' }] });
    const stored = JSON.stringify((await call(single.onRequestGet, { params: { id: evil.body.id } })).body);
    check('a changed page puts in nothing more: fields dropped, a VIN taken out of the words', evil.status === 200 && !stored.includes(VIN) && !/secret|"vin"|"note"/.test(stored), stored.slice(-300));
    check('an altitude sent as a channel refuses the whole', (await post({ ...pub, runs: [{ log: { channels: ['t', 'altitude'], rows: [[0, 1]] } }] })).status === 422);
    check('a clock\'s time refuses the whole', (await post({ ...pub, runs: [{ log: { channels: ['t', 'rpm'], rows: [[1_766_468_467, 1]] } }] })).status === 422);
    const listed = await call(many.onRequestGet, { q: '?symptom=idle' });
    check('listed, newest first, by trouble, without the code', listed.body.sessions.length === 2 && listed.body.sessions[1].id === first.body.id && listed.body.total === 2 && listed.body.symptoms.idle === 2 && !/code/.test(JSON.stringify(listed.body)), listed.body);
    check('...and none under another trouble', (await call(many.onRequestGet, { q: '?symptom=knock' })).body.sessions.length === 0);
    const again = await post({ ...pub, writes: 2 }, { 'x-open-id': first.body.id, 'x-open-code': first.body.code });
    check('sent again with its code, it replaces itself', again.body.replaced === true && again.body.id === first.body.id && !again.body.code && (await call(single.onRequestGet, { params: { id: first.body.id } })).body.writes === 2 && bucket.size === 2, again);
    check('with another\'s code it does not', (await post(pub, { 'x-open-id': first.body.id, 'x-open-code': evil.body.code })).status === 410);
    const del = (code, headers = {}) => call(many.onRequestDelete, { method: 'DELETE', headers: { 'x-open-code': code, ...headers } });
    check('from another site: neither publish nor delete', (await post(pub, { origin: 'https://evil.test' })).status === 403 && (await del(first.body.code, { origin: 'https://evil.test' })).status === 403);
    check('a wrong code deletes nothing', (await del('AAAA-AAAA-AAAA')).status === 404 && bucket.size === 2);
    check('its code, typed small and without dashes, deletes row and file', (await del(first.body.code.toLowerCase().replaceAll('-', ' '))).body.deleted === first.body.id && bucket.size === 1 && (await call(single.onRequestGet, { params: { id: first.body.id } })).status === 404);
    check('...and it is not put back by a later save', (await post(pub, { 'x-open-id': first.body.id, 'x-open-code': first.body.code })).status === 410 && bucket.size === 1);
    check('the day\'s limit holds', (await post(pub, {}, { ...env, OPEN_STORES_PER_DAY: '1' })).status === 429 && bucket.size === 1);
    check('too large is refused before it is read', (await post(pub, { 'content-length': String(S.LIMITS.gz + 1) })).status === 413);
    check('gzip that swells is stopped', (await call(many.onRequestPost, { method: 'POST', body: gzipSync(Buffer.alloc(S.LIMITS.json + 10, 32)) })).status === 413);
    for (const [what, e] of [['off', { ...env, OPEN_LINK: 'off' }], ['unset', { ...env, OPEN_LINK: undefined }], ['without a bucket', { ...env, OPEN_BUCKET: undefined }]]) {
        const all = [await call(api.onRequestGet, { e }), await call(many.onRequestGet, { e }), await post(pub, {}, e), await call(many.onRequestDelete, { method: 'DELETE', headers: { 'x-open-code': evil.body.code }, e }), await call(single.onRequestGet, { params: { id: evil.body.id }, e })];
        check(`${what}: every address is a 404`, all.every((r) => r.status === 404), all.map((r) => r.status));
    }
    check('the deployment ships it on, now that the policy is published (2026-12-23)', /"OPEN_LINK": "on"/.test(read('wrangler.jsonc')));
}

// ── 4 ────────────────────────────────────────────────────────────────────────────────────────────
console.log('\n[the tab: consent, twelve hours, one door]');
{
    const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
    globalThis.sessionStorage = store();
    Object.defineProperty(globalThis, 'localStorage', { value: store(), configurable: true });
    const tab = await import('../src/lib/open/openTab.ts');
    const door = await import('../src/lib/open/openApi.ts');
    const sent = [];
    globalThis.fetch = async (url, init = {}) => { sent.push({ url, init }); return Response.json({ id: 'a'.repeat(16), code: 'AAAA-AAAA-AAAA', replaced: false }); };
    const tries = async () => { const n = sent.length; const kind = await door.publish(pub).then(() => 'sent', (e) => e.kind); return [kind, sent.length - n].join(); };
    check('without consent nothing is sent', await tries() === 'consent,0');
    const now = Date.now();
    tab.beginOpen({ tab: 'wss://r.test/open/tab', mcp: 'https://r.test/mcp' }, now);
    check('with it, one request, with no cookie', await tries() === 'sent,1' && sent.at(-1).init.credentials === 'omit' && sent.at(-1).url === '/api/open/sessions');
    check('a VIN that got this far stops it', await door.publish({ ...pub, software: VIN }).then(() => 'sent', (e) => e.kind) === 'refused' && sent.length === 1);
    check('the consent is the tab\'s, not the device\'s', sessionStorage.getItem('open-link:v1') !== null && localStorage.getItem('open-link:v1') === null);
    check('it stands just under twelve hours, and not at twelve', tab.openTab(now + 12 * 3_600_000 - 1000) !== null && tab.openTab(now + 12 * 3_600_000) === null);
    tab.endOpen();
    check('ACW off: nothing is sent any more', await tries() === 'consent,0');
}

// ── 5 ────────────────────────────────────────────────────────────────────────────────────────────
console.log('\n[a simulated car is not published]');
for (const [what, more] of [
    ['a log recorded in PRACTICE', { practiceLog: true }], ['a write in PRACTICE', { flashHistory: [{ at: AT, practice: true }] }],
    ['a BASE read in PRACTICE', { baseOrigin: { kind: 'dme', vin: 'MOCKVIN0000000001', softwareVersion: '0401' } }],
]) check(`${what} is refused`, B.buildPublic(input({ session: session(more) })).problem === 'practice');
check('...and so is a session that descends from one', B.buildPublic(input({ session: session({ baseOrigin: { kind: 'session' } }), ancestors: [session({ baseOrigin: { kind: 'dme', vin: 'MOCKVIN0000000001' } })] })).problem === 'practice');

// ── the words ────────────────────────────────────────────────────────────────────────────────────
console.log('\n[the words, in both languages]');
const shape = (o) => (o !== null && typeof o === 'object' ? Object.keys(o).sort().map((k) => `${k}:${shape(o[k])}`).join() : typeof o);
check('both languages say the same things', shape(OPEN_WORDS.ja) === shape(OPEN_WORDS.en));
check('every trouble has its two names in both', SYMPTOM_IDS.every((i) => ['ja', 'en'].every((l) => SYMPTOMS[i].title[l] && SYMPTOMS[i].chip[l])));
check('the consent names what is never published', /VIN/.test(OPEN_WORDS.ja.consent.noList.join()) && /DME から読み出したファイル/.test(OPEN_WORDS.ja.consent.noList.join()) && /以前に作ったセッションも/.test(OPEN_WORDS.ja.consent.before));
check('the words the operator turned down are not back', !/無料でつなぐ|エンジンを一緒に|困りごと|番号を伝え/.test(JSON.stringify(OPEN_WORDS.ja) + JSON.stringify(SYMPTOMS)));
{
    const raw = [...new Set([...S.LOG_CHANNELS, ...Object.values(S.RAW_CHANNELS).flat()])].filter((c) => channelName(c, 'ja') === c);
    check('the channels with no name of their own yet are these', raw.length <= 24, raw);
}
console.log(fails ? `\nverify-open-session: ${fails} FAILED\n` : '\nverify-open-session: ok\n');
process.exit(fails ? 1 : 0);
