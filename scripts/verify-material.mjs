/**
 * The calibration definitions: the file a person sets, and the copy an account keeps for its own
 * devices.
 *
 * What a wrong answer costs: an address read one item off still shows a plausible number, and the
 * next step is a flash; a server that answers the wrong account hands out work that is not ours.
 *
 * The XDF here is made up. The real one is never committed; point MATERIAL_XDF at it to compare the
 * whole file with the shipped catalog.
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { graphFromXdf } from '../src/lib/material/graphFromXdf.ts';
import { openDefinitionFile } from '../src/lib/material/ownFile.ts';
import { buildCatalog } from '../src/lib/calibration/catalog.ts';
import { onRequestGet, onRequestPost } from '../functions/api/definitions/index.ts';

let fails = 0;
const check = (n, c, d) => { console.log('  ' + (c ? 'PASS' : 'FAIL') + '  ' + n + (c ? '' : ' — ' + (d ?? ''))); if (!c) fails++; };
const sha = (b) => createHash('sha256').update(b).digest('hex');
const utf8 = (s) => new TextEncoder().encode(s);
const throwsWith = async (fn) => { try { await fn(); return null; } catch (e) { return e; } };

const XDF = `<!-- made up -->
<XDFFORMAT version="1.80">
  <XDFHEADER>
    <fileversion>9.00</fileversion><deftitle>Made up</deftitle>
    <BASEOFFSET offset="0" subtract="0" />
    <CATEGORY index="0x9" name="Eins (One)" /><CATEGORY index="0xA" name="Zwei" />
  </XDFHEADER>
  <XDFCONSTANT uniqueid="0x1">
    <title>K_TEST (a note)</title><description>K_TEST 0100&#013;&#010;Says &lt;this&gt;</description>
    <CATEGORYMEM index="0" category="11" />
    <EMBEDDEDDATA mmedtypeflags="0x01" mmedaddress="0x100" mmedelementsizebits="8" />
    <units>V</units><MATH equation="x/2"><VAR id="x" /></MATH>
  </XDFCONSTANT>
  <XDFFUNCTION uniqueid="0x2">
    <title>kl_test</title>
    <XDFAXIS id="x"><EMBEDDEDDATA mmedaddress="0x9002" mmedelementsizebits="16" mmedcolcount="3" /><units>rpm</units><indexcount>3</indexcount><MATH equation="X" /></XDFAXIS>
    <XDFAXIS id="y"><EMBEDDEDDATA mmedaddress="0x9008" mmedelementsizebits="16" mmedcolcount="3" /><units>%</units><indexcount>3</indexcount><MATH equation="X/10" /></XDFAXIS>
  </XDFFUNCTION>
  <XDFTABLE uniqueid="0x3">
    <title>KF_TEST</title>
    <XDFAXIS id="x"><EMBEDDEDDATA mmedelementsizebits="16" mmedmajorstridebits="-32" /><indexcount>2</indexcount><LABEL index="0" value="A" /><LABEL index="1" value="B" /><MATH equation="X" /></XDFAXIS>
    <XDFAXIS id="y"><EMBEDDEDDATA mmedaddress="0xA000" mmedelementsizebits="16" mmedcolcount="2" /><indexcount>2</indexcount><MATH equation="X" /></XDFAXIS>
    <XDFAXIS id="z"><EMBEDDEDDATA mmedaddress="0xA004" mmedelementsizebits="16" mmedrowcount="2" mmedcolcount="2" /><MATH equation="X" /></XDFAXIS>
  </XDFTABLE>
</XDFFORMAT>`;

console.log('\n[the definition file]');
{
    const g = graphFromXdf(XDF);
    const [k, kl, kf] = g.nodes;
    check('a constant: address, sign, width, unit, equation', isDeepStrictEqual(k, {
        id: 'p:00100', t: 'param', name: 'K_TEST (a note)', kind: 'constant', conf: 'documented', cats: [10],
        math: 'x/2', bits: 8, signed: true, units: 'V', addr: 0x100, bank: 'slave', desc: { en: 'Says <this>' },
    }), JSON.stringify(k));
    check('a curve starts at its lowest axis, on the master', kl.addr === 0x9002 && kl.bank === 'master' && kl.conf === 'derived' && kl.units === '%');
    check('a label axis has no address', kf.axes.x.addr === undefined && kf.axes.x.labels.join() === 'A,B' && kf.addr === 0xA000);
    check('category names split, ids in hex', isDeepStrictEqual(g.categories.map(c => [c.id, c.de, c.en]), [[9, 'Eins', 'One'], [10, 'Zwei', 'Zwei']]));
    check('a name answers without its note', g.nameIndex['K_TEST'] === 'p:00100');
    const cat = buildCatalog(g);
    check('the catalog builds, with nothing to report', cat.params.length === 3 && cat.problems.length === 0, cat.problems.join('; '));
    check('an offset definition is refused', /offset/.test((await throwsWith(() => graphFromXdf(XDF.replace('offset="0"', 'offset="0x8000"'))))?.message ?? ''));
    check('a file cut short is refused', (await throwsWith(() => graphFromXdf(XDF.slice(0, -40)))) !== null);
}

console.log('\n[which file is accepted]');
{
    const editions = { [sha(utf8(XDF))]: 'test' };
    check('the known edition', (await openDefinitionFile(utf8(XDF), editions)).edition === 'test');
    check('...also with Windows line ends', (await openDefinitionFile(utf8(XDF.replace(/\n/g, '\r\n')), editions)).edition === 'test');
    const why = async (text) => (await throwsWith(() => openDefinitionFile(utf8(text), editions)))?.problem;
    check('one changed address is another edition', await why(XDF.replace('0x9008', '0x900A')) === 'other-edition');
    check('GitHub\'s page is named as such', await why('<!DOCTYPE html><html>') === 'web-page');
    check('anything else is not a definition', await why('hello') === 'not-a-definition');
}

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

if (process.env.MATERIAL_XDF) {
    console.log('\n[the v3.6 file against the shipped catalog]');
    const { graph, edition } = await openDefinitionFile(new Uint8Array(readFileSync(process.env.MATERIAL_XDF)));
    const shipped = JSON.parse(readFileSync(new URL('../public/data/calibration-graph.json', import.meta.url), 'utf8'));
    const mine = new Map(graph.nodes.map(n => [n.id, n]));
    // The Japanese notes and the decoder's remarks on four axes are this project's own additions.
    const bare = (n) => {
        const c = structuredClone(n ?? {});
        if (c.desc) delete c.desc.ja;
        for (const a of Object.values(c.axes ?? {})) delete a.error;
        return c;
    };
    const params = shipped.nodes.filter(n => n.t === 'param');
    const differ = params.filter(p => !isDeepStrictEqual(bare(p), bare(mine.get(p.id))));
    check(`${edition}: ${params.length} parameters are the same`, differ.length === 0 && graph.nodes.length === params.length, `${differ.length} differ`);
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
