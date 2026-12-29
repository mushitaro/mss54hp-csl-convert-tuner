/**
 * The copy of the calibration definitions an account keeps for its own devices: whom the server
 * answers, and that two devices end with the same bytes with nothing pressed.
 *
 * Apart from verify:material because it loads functions/ and migrations/, which main does not carry
 * (release-scope.mjs). A server that answers the wrong account hands out work that is not ours.
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { onRequestGet, onRequestPost } from '../functions/api/definitions/index.ts';

let fails = 0;
const check = (n, c, d) => { console.log('  ' + (c ? 'PASS' : 'FAIL') + '  ' + n + (c ? '' : ' — ' + (d ?? ''))); if (!c) fails++; };
const sha = (b) => createHash('sha256').update(b).digest('hex');

// The real migration in SQLite, behind the few D1 calls the handler makes.
const sqlite = new DatabaseSync(':memory:');
sqlite.exec(readFileSync(new URL('../migrations/0010_definitions.sql', import.meta.url), 'utf8'));
const RUNS_DB = {
    prepare: (sql) => ({
        bind: (...args) => ({
            all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
            first: async () => sqlite.prepare(sql).get(...args) ?? null,
            run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }),
        }),
    }),
};
const ME = 'account-0001', OTHER = 'account-0002';
const env = { RUNS_DB, OWN_DEVICE_ACCOUNTS: `account-9999, ${ME}` };
const serve = (owner, url, init = {}, e = env) => (init.method === 'POST' ? onRequestPost : onRequestGet)({
    request: new Request(`https://x${url}`, init), env: e, data: owner ? { owner: { id: owner, label: '#TEST' } } : {},
});
const post = (owner, body, e) => serve(owner, '/api/definitions', { method: 'POST', body: JSON.stringify(body) }, e);
const part = (text, revision) => ({ part: 'graph', revision, sha256: sha(text), jsonGz: gzipSync(text).toString('base64') });

console.log('\n[who the server answers]');
{
    check('nobody signed in: 401', (await serve(null, '/api/definitions')).status === 401);
    check('an account that is not named: 404', (await serve(OTHER, '/api/definitions')).status === 404);
    check('...nor may it store', (await post(OTHER, part('{}', 1))).status === 404);
    check('without the setting, nobody is named', (await serve(ME, '/api/definitions', {}, { RUNS_DB })).status === 404);
    check('part of an account id does not match', (await serve('account-000', '/api/definitions')).status === 404);
    check('a named account stores', (await (await post(ME, part('{"v":2}', 2))).json()).stored === true);
    check('an older revision does not replace it', (await (await post(ME, part('{"v":1}', 1))).json()).stored === false);
    check('...and what is stored is still the newer', (await (await serve(ME, '/api/definitions?part=graph')).json()).sha256 === sha('{"v":2}'));
    check('a named account sees only its own', (await (await serve('account-9999', '/api/definitions')).json()).parts.length === 0);
    check('an unknown part is refused', (await post(ME, { ...part('{}', 1), part: 'other' })).status === 400);
    sqlite.exec('DELETE FROM definitions');
}

console.log('\n[one account, several devices]');
{
    // Each device has its own IndexedDB and localStorage; the server above is shared.
    let device;
    const fresh = () => ({ defs: new Map(), local: new Map([['preview-notice:v3', 'x']]) });
    const later = (value, r = {}) => { queueMicrotask(() => { r.result = value; r.onsuccess?.(); }); return r; };
    globalThis.indexedDB = {
        open: () => later({
            close() { },
            transaction: () => {
                const defs = device.defs;
                const tx = { objectStore: () => ({
                    get: (key) => later(structuredClone(defs.get(key))),
                    put: (rec) => { defs.set(rec.key, structuredClone(rec)); queueMicrotask(() => tx.oncomplete?.()); },
                }) };
                return tx;
            },
        }),
    };
    globalThis.localStorage = {
        getItem: (k) => device.local.get(k) ?? null, setItem: (k, v) => device.local.set(k, String(v)), removeItem: (k) => device.local.delete(k),
    };
    let account = ME, offline = false, damage = false;
    const requests = [];
    const included = { v: 'the catalog in the build' };
    globalThis.fetch = async (url, init = {}) => {
        requests.push(`${init.method ?? 'GET'} ${url}`);
        if (offline) throw new TypeError('offline');
        if (url === '/data/calibration-graph.json') return Response.json(included);
        if (String(url).startsWith('/data/')) return new Response('', { status: 404 });
        if (String(url).startsWith('/_gate/')) return Response.json({ state: 'active', label: '#TEST' });
        const res = await serve(account, url, init);
        if (!damage || !String(url).includes('part=')) return res;
        const body = await res.json();
        return Response.json({ ...body, jsonGz: gzipSync('{"cut":1}').toString('base64') });
    };
    const { syncOwnDevices } = await import('../src/lib/material/ownDevices.ts');
    const { loadGraph, DefinitionsMissing } = await import('../src/lib/material/load.ts');

    account = OTHER; device = fresh();
    check('another account: told no', await syncOwnDevices(true) === 'not-named');
    check('...and none of it was sent', !requests.some(r => r.startsWith('POST')), requests.join(', '));

    account = ME;
    const desk = device = fresh();
    check('the first device stores what its build carries, and keeps it', await syncOwnDevices(true) === 'updated');
    const phone = device = fresh();
    check('a build without the catalog has nothing before it is signed in', await loadGraph(false).catch(e => e) instanceof DefinitionsMissing);
    damage = true;
    check('a copy that arrives damaged is not kept', await syncOwnDevices(false) === 'unreachable' && phone.defs.size === 0);
    damage = false;
    check('...and then has it with nothing pressed', await syncOwnDevices(false) === 'updated');
    offline = true;
    check('it opens with no signal', isDeepStrictEqual(await loadGraph(false), included));
    check('...and the check says unreachable, losing nothing', await syncOwnDevices(false) === 'unreachable' && phone.defs.size === 1);
    offline = false;
    phone.defs.set('xdf', { key: 'xdf', version: 'test', sha256: '', savedAt: 0, value: 'own file' });
    check('the account\'s copy comes before a file set here', isDeepStrictEqual(await loadGraph(false), included));
    device = { ...phone, defs: new Map([...phone.defs].filter(([k]) => k === 'xdf')) };
    check('...and the file opens on a device with no account copy', await loadGraph(false) === 'own file');
    device = phone; phone.defs.delete('xdf');
    check('both devices hold the same bytes', phone.defs.get('own:graph').sha256 === desk.defs.get('own:graph').sha256);
    const before = requests.length;
    check('a device that is current downloads nothing', await syncOwnDevices(false) === 'current'
        && !requests.slice(before).some(r => r.includes('part=')));
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
