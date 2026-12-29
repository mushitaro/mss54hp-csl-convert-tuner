/**
 * What one person's devices keep alike: the merge, the real handler over the real migration, and
 * devices that work apart and meet again.
 *
 * What a wrong answer costs: the tables to go back to are whole maps. One lost or swapped is a car
 * that cannot be put back as it was.
 */
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { onRequestGet, onRequestPost } from '../functions/api/kept/index.ts';
import { canonical, mergeItems, readItems } from '../src/lib/own-devices/kept.ts';

let fails = 0;
const check = (n, c, d) => { console.log('  ' + (c ? 'PASS' : 'FAIL') + '  ' + n + (c ? '' : ' — ' + (d ?? ''))); if (!c) fails++; };

const sqlite = new DatabaseSync(':memory:');
sqlite.exec(readFileSync(new URL('../migrations/0011_kept.sql', import.meta.url), 'utf8'));
const RUNS_DB = { prepare: (sql) => ({ bind: (...a) => ({
    first: async () => sqlite.prepare(sql).get(...a) ?? null,
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...a).changes) } }),
}) }) };
const ME = 'account-0001';
let account = ME, offline = false, beforePost = null;
const requests = [];

class Store {
    m = new Map();
    get length() { return this.m.size; }
    key(i) { return [...this.m.keys()][i] ?? null; }
    getItem(k) { return this.m.get(k) ?? null; }
    setItem(k, v) { this.m.set(k, String(v)); }
    removeItem(k) { this.m.delete(k); }
}
let device;
const fresh = () => { const d = { local: new Store(), defs: new Map() }; d.local.setItem('preview-notice:v3', 'x'); return d; };
globalThis.localStorage = new Proxy({}, { get: (_, k) => { const v = device.local[k]; return typeof v === 'function' ? v.bind(device.local) : v; } });
const later = (value, r = {}) => { queueMicrotask(() => { r.result = value; r.onsuccess?.(); }); return r; };
globalThis.indexedDB = { open: () => { const defs = device.defs; return later({ close() { }, transaction: () => {
    const tx = { objectStore: () => ({
        get: (k) => later(structuredClone(defs.get(k))),
        put: (rec) => { defs.set(rec.key, structuredClone(rec)); queueMicrotask(() => tx.oncomplete?.()); },
    }) };
    return tx;
} }); } };
globalThis.fetch = async (url, init = {}) => {
    if (offline) throw new TypeError('offline');
    if (String(url).startsWith('/_gate/')) return Response.json({ state: 'active', label: `#${account.slice(-4)}` });
    requests.push(init.method ?? 'GET');
    if (init.method === 'POST' && beforePost) { const f = beforePost; beforePost = null; await f(); }
    return (init.method === 'POST' ? onRequestPost : onRequestGet)({
        request: new Request(`https://x${url}`, init), env: { RUNS_DB, OWN_DEVICE_ACCOUNTS: `${ME},account-0003` }, data: { owner: { id: account } },
    });
};
const { syncKept, keptChangedHere } = await import('../src/lib/own-devices/syncKept.ts');

const on = async (d, f = syncKept) => { const was = device; device = d; try { return await f(); } finally { device = was; } };
const put = (d, key, v) => d.local.setItem(key, JSON.stringify(v));
const get = (d, key) => JSON.parse(d.local.getItem(key) ?? 'null');
const RESTORE = 'tuner.vanos.restore.v2', PASSES = 'tuner.vanos.passResults.v1', FOLLOW = 'tuner.vanos.followCheck.v1';
const IDLE = 'tuner.vanos.idleTest.v3', VERIFY = 'mss54hp.verifyPolicy.v1', EXCLUDED = 'tuner.vanos.excluded.s1', ASIDE = 'tuner.kept.aside.v1';
const snap = (at, fp, more = {}) => ({ at, fingerprint: fp, hex: fp.repeat(8), ...more });
const day = (n) => `2026-12-${String(n).padStart(2, '0')}T00:00:00.000Z`;
const pass = (rpm, visits, ratio = 1.01) => ({ rpm, ro: 40, intake: 80, exhaust: null, ratio, heldN: 9, table: 't', pass: { cam: 'intake', visits: Array(visits).fill({ ratio, samples: 3 }) } });
const same = (a, b) => canonical(readItems(a.local).items) === canonical(readItems(b.local).items);

console.log('\n[two devices, one account]');
const phone = fresh(), desk = fresh();
{
    put(phone, RESTORE, { car: { beforeTest: snap(day(1), 'aa', { from: 'write' }), history: [snap(day(1), 'aa', { after: 'bb' })] } });
    put(phone, PASSES, { car: { results: [pass(2000, 3), pass(3000, 3)], followed: [{ table: 't', cam: 'intake', rpm: 2000, ro: 40, mapRo: 40, angle: 80, step: 1 }] } });
    put(phone, FOLLOW, { car: { at: day(1), passed: true } });
    put(phone, IDLE, { car: { tries: [{ at: day(1), rungS: 1 }], unplug: null } });
    put(phone, VERIFY, ['MADEUPVIN00000001']);
    put(phone, EXCLUDED, { 3: 'rain' });
    phone.local.setItem('tuner.vanos.measured.abc', day(1));
    phone.local.setItem('e46m3csl:map-zoom', '1.4');
    const before = canonical([...phone.local.m]);
    await on(phone);
    check('the phone keeps what it had, byte for byte', canonical([...phone.local.m].filter(([k]) => k !== 'owner-sync:account')) === before);
    check('the desk receives all of it', await on(desk) === 'updated' && same(phone, desk));
    check('...in the shapes the screens read', get(desk, RESTORE).car.history[0].after === 'bb' && get(desk, PASSES).car.results.length === 2
        && get(desk, VERIFY)[0] === 'MADEUPVIN00000001' && get(desk, EXCLUDED)[3] === 'rain');
    check('what is about the device stays on it', desk.local.getItem('e46m3csl:map-zoom') === null);
    requests.length = 0;
    check('nothing changed: one question, nothing sent', await on(desk) === 'current' && requests.join() === 'GET');
    check('...and the look every 30 s asks no server', await on(desk, keptChangedHere) === false && requests.length === 1);
}

console.log('\n[apart, with no signal, and back]');
{
    offline = true;
    const p = get(phone, RESTORE); p.car.history.push(snap(day(5), 'bb', { after: 'cc' })); put(phone, RESTORE, p);
    const r = get(phone, PASSES); r.car.results = r.car.results.filter(x => x.rpm !== 3000); put(phone, PASSES, r);
    check('no signal: said so, nothing lost', await on(phone) === 'unreachable' && get(phone, RESTORE).car.history.length === 2);
    offline = false;
    const d = get(desk, RESTORE); d.car.history.push(snap(day(6), 'cc', { after: 'dd' })); put(desk, RESTORE, d);
    const q = get(desk, PASSES); q.car.results.push(pass(4000, 3)); put(desk, PASSES, q);
    put(desk, EXCLUDED, {});
    await on(desk); await on(phone); await on(desk);
    check('both writes are there, in the order they were made', get(desk, RESTORE).car.history.map(s => s.fingerprint).join() === 'aa,bb,cc' && same(phone, desk));
    check('a result taken back does not return; a new one arrives', get(phone, PASSES).car.results.map(x => x.rpm).join() === '2000,4000', get(phone, PASSES).car.results.map(x => x.rpm).join());
    check('a mark taken off is off everywhere', canonical(get(phone, EXCLUDED)) === '{}');
}

console.log('\n[both changed the same thing]');
{
    put(phone, FOLLOW, { car: { at: day(8), passed: false, why: 'short' } });
    put(desk, FOLLOW, { car: { at: day(7), passed: true } });
    const p = get(phone, RESTORE); p.car.beforeTest = snap(day(8), 'pp', { from: 'marked' }); put(phone, RESTORE, p);
    const d = get(desk, RESTORE); d.car.beforeTest = snap(day(9), 'dd', { from: 'marked' }); put(desk, RESTORE, d);
    await on(phone); await on(desk); await on(phone);
    check('a pass is not taken away by a run that fell short', get(phone, FOLLOW).car.passed && get(desk, FOLLOW).car.passed);
    check('the later hand mark stays', get(phone, RESTORE).car.beforeTest.fingerprint === 'dd');
    check('the other one is kept aside, on both', JSON.stringify(get(phone, ASIDE)).includes('pp') && same(phone, desk));
    const a = readItems(phone.local).items, b = { ...a }, k = Object.keys(a).find(x => x.includes('beforeTest'));
    b[k] = snap(day(1), 'zz', { from: 'write' });
    const base = { ...a }; delete base[k];
    check('the choice does not depend on whose it is', canonical(mergeItems(base, a, b)) === canonical(mergeItems(base, b, a)));
}

console.log('\n[what must not empty a device]');
{
    const held = canonical(get(desk, RESTORE));
    phone.local = new Store(); phone.local.setItem('preview-notice:v3', 'x');
    await on(phone); await on(desk);
    check('a cleared browser is filled, and clears nobody', canonical(get(desk, RESTORE)) === held && canonical(get(phone, RESTORE)) === held);
    phone.local.setItem(RESTORE, '{"car":');
    await on(phone); await on(desk);
    check('an unreadable record is replaced, and spreads nowhere', canonical(get(desk, RESTORE)) === held && canonical(get(phone, RESTORE)) === held);
    sqlite.exec('DELETE FROM kept');
    await on(desk);
    check('a store that lost its row is filled again', canonical(get(desk, RESTORE)) === held && await on(phone) !== 'unreachable' && same(phone, desk));
}

console.log('\n[at the same moment]');
{
    const p = get(phone, EXCLUDED) ?? {}; p[5] = 'phone'; put(phone, EXCLUDED, p);
    const d = get(desk, EXCLUDED) ?? {}; d[6] = 'desk'; put(desk, EXCLUDED, d);
    beforePost = () => on(desk);
    await on(phone); await on(desk);
    check('the second to arrive merges again, and neither is lost', canonical(get(phone, EXCLUDED)) === '{"5":"phone","6":"desk"}' && same(phone, desk), canonical(get(phone, EXCLUDED)));
    beforePost = async () => { const x = get(phone, EXCLUDED); x[7] = 'meanwhile'; put(phone, EXCLUDED, x); };
    const x = get(phone, EXCLUDED); x[8] = 'first'; put(phone, EXCLUDED, x);
    await on(phone);
    check('something kept while the request was out stays', get(phone, EXCLUDED)[7] === 'meanwhile' && await on(phone, keptChangedHere));
}

console.log('\n[who]');
{
    account = 'account-0002'; const other = fresh(); requests.length = 0;
    put(other, VERIFY, ['MADEUPVIN00000002']);
    check('an account that is not named: told no, and nothing sent', await on(other) === 'not-named' && requests.join() === 'GET');
    account = 'account-0003';
    const theirs = fresh();
    check('another named account sees none of it', await on(theirs) === 'current' && theirs.local.getItem(RESTORE) === null);
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
