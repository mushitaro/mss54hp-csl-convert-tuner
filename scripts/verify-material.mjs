/**
 * The calibration definitions: the file a person sets, and what this device keeps of it.
 *
 * What a wrong answer costs: an address read one item off still shows a plausible number, and the
 * next step is a flash.
 *
 * The XDF here is made up. The real one is never committed; point MATERIAL_XDF at it to compare the
 * whole file with the shipped catalog.
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { graphFromXdf } from '../src/lib/material/graphFromXdf.ts';
import { openDefinitionFile, setDefinitionFile } from '../src/lib/material/ownFile.ts';
import { DefinitionsMissing, loadGraph } from '../src/lib/material/load.ts';
import { readMaterial } from '../src/lib/material/port.ts';
import { buildCatalog } from '../src/lib/calibration/catalog.ts';
import { addressesFromGraph } from '../src/lib/material/addresses.ts';
import { INCLUDED_ADDRESSES } from '../src/lib/material/includedAddresses.ts';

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

console.log('\n[reading from where the data is]');
{
    const has = (from, value) => ({ from, read: async () => ({ value, edition: 'e' }) });
    const says = (answer) => ({ from: 'served', read: async () => answer });
    const fails_ = { from: 'account', read: async () => { throw new Error('damaged'); } };
    check('the first that has it', isDeepStrictEqual(await readMaterial([says(null), has('account', 1), has('file', 2)]), { is: 'ready', from: 'account', value: 1, edition: 'e' }));
    check('a damaged copy does not hide a whole one', (await readMaterial([fails_, has('file', 2)])).value === 2);
    check('...and alone it is a fault, not "nothing set"', (await readMaterial([fails_, says(null)])).error?.message === 'damaged');
    check('signing in is offered only when nothing else has it', (await readMaterial([says('sign-in'), says(null)])).is === 'sign-in'
        && (await readMaterial([says('sign-in'), has('file', 2)])).is === 'ready');
    check('none has it', (await readMaterial([says(null)])).is === 'missing');
}

console.log('\n[what this device keeps]');
{
    const kept = new Map();
    const later = (value, r = {}) => { queueMicrotask(() => { r.result = value; r.onsuccess?.(); }); return r; };
    globalThis.indexedDB = {
        open: () => later({
            close() { },
            transaction: () => {
                const tx = { objectStore: () => ({
                    get: (key) => later(structuredClone(kept.get(key))),
                    put: (rec) => { kept.set(rec.key, structuredClone(rec)); queueMicrotask(() => tx.oncomplete?.()); },
                }) };
                return tx;
            },
        }),
    };
    const missing = async () => await throwsWith(() => loadGraph(false)) instanceof DefinitionsMissing;
    check('nothing before a file is set, and the app is told so', await missing());
    check('a refused file leaves nothing behind', (await throwsWith(() => setDefinitionFile(new Blob([XDF]))))?.problem === 'other-edition'
        && await missing());
    // The one edition this app accepts cannot be in the repository, so what is kept is put in by hand.
    kept.set('xdf', { key: 'xdf', version: 'test', sha256: '', savedAt: 0, value: graphFromXdf(XDF) });
    check('what was kept is what the app opens, whole', isDeepStrictEqual(await loadGraph(false), graphFromXdf(XDF)));
    globalThis.indexedDB = { open: () => { throw new Error('blocked'); } };
    check('a store that cannot be read is not "nothing set"', (await throwsWith(() => loadGraph(false)))?.message === 'blocked');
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
    const table = addressesFromGraph(graph);
    check('...and every address and scaling the code asks for is the one it was built with',
        Object.entries(INCLUDED_ADDRESSES).every(([n, a]) => isDeepStrictEqual(table[n], a)));
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
