/**
 * No calibration address is written in the code: an item is named, and lib/material/addresses.ts
 * looks it up.
 *
 *   node … scripts/verify-addresses.mjs            the source, and the table `next dev` and build:preview carry
 *   node … scripts/verify-addresses.mjs --out out  the `npm run build` export: nothing of it in there
 *
 * A number is a calibration address only by coincidence of value, so the exceptions are listed one
 * by one with what they are instead. Below 0x100 a number says nothing either way and is not looked at.
 */
import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { addressOf, addressesFromGraph, haveAddresses, setAddresses } from '../src/lib/material/addresses.ts';
import { INCLUDED_ADDRESSES } from '../src/lib/material/includedAddresses.ts';

let fails = 0;
const check = (n, c, d) => { console.log('  ' + (c ? 'PASS' : 'FAIL') + '  ' + n + (c ? '' : ' — ' + (d ?? ''))); if (!c) fails++; };

const all = addressesFromGraph(JSON.parse(readFileSync('public/data/calibration-graph.json', 'utf8')));
const nameAt = new Map(Object.entries(all).flatMap(([name, a]) => Object.values(a).map(v => [v.addr, name])));

const outArg = process.argv.indexOf('--out');
if (outArg > 0) {
    const dir = process.argv[outArg + 1];
    const files = readdirSync(dir, { recursive: true }).filter(f => /\.(js|json|html|txt|csv|webmanifest)$/.test(f));
    const found = [];
    for (const f of files) {
        const text = readFileSync(`${dir}/${f}`, 'utf8');
        for (const [name, a] of Object.entries(all)) {
            // The name with its own address close by: how a table of them looks, minified or not.
            for (let i = text.indexOf(name); i >= 0; i = text.indexOf(name, i + 1)) {
                if (/\w/.test(text[i - 1] ?? '') || /\w/.test(text[i + name.length] ?? '')) continue;
                const near = text.slice(i, i + name.length + 160);
                const numbers = new Set((near.match(/0x[0-9a-f]+|\b\d+\b/gi) ?? []).map(Number));
                if (Object.values(a).some(v => v.addr > 0xff && numbers.has(v.addr))) found.push(`${f}: ${name}`);
            }
        }
    }
    check(`${files.length} files in ${dir} carry no calibration address`, found.length === 0, `${found.length}: ${found.slice(0, 5).join(', ')}`);
    process.exit(fails ? 1 : 0);
}

const OTHERWISE = {
    'app/usb-check/page.tsx': ['0xC04E'],                 // the FTDI divisor for 38,400 baud
    'lib/calibration-graph/metrics.ts': ['0xac00'],       // the first Hangul syllable
    'lib/calibration/catalog.ts': ['0x8000'],             // where the master's half begins
    'lib/material/graphFromXdf.ts': ['0x8000'],
    'lib/ecu-items/codec.ts': ['0x4000', '0x8000', '0xC000'], // the ends of the checksum slots; the master's half
    'lib/ecu-items/catalog/item.ts': ['0x8000'],
    'lib/dme-link/fastEntry.ts': ['0x4000', '0x6000'],    // a flash sector
    'lib/dme-link/webUsbFtdiTransport.ts': ['0x4000', '0xC04E'], // the chip's break bit; the divisor for 38,400 baud
    'lib/db/exportSession.ts': ['0x8000'],                // a chunk size
    'lib/session-sync/client.ts': ['0x8000'],
    'lib/session-sync/owner-sync.ts': ['0x8000'],
};
const sourceProblems = (file, text) => {
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const found = [];
    const look = (node) => {
        const words = ts.isNumericLiteral(node) ? [node.getText(source)].filter(w => /^0x/i.test(w))
            : ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node) || ts.isJsxText(node)
                ? node.text.match(/\b0x[0-9a-f]{3,5}\b/gi) ?? [] : [];
        for (const w of words) {
            const name = Number(w) > 0xff && nameAt.get(Number(w));
            if (name && !OTHERWISE[file]?.includes(w)) found.push(`${file}: ${w} (${name})`);
        }
        ts.forEachChild(node, look);
    };
    look(source);
    return found;
};
const files = readdirSync('src', { recursive: true }).map(f => f.replaceAll('\\', '/'))
    .filter(f => /\.tsx?$/.test(f) && f !== 'lib/material/includedAddresses.ts');
const problems = files.flatMap(f => sourceProblems(f, readFileSync(`src/${f}`, 'utf8')));
check(`${files.length} source files write no calibration address`, problems.length === 0, problems.slice(0, 8).join('; '));
check('...and one written in would be found, as a number or in text',
    sourceProblems('x.ts', 'const a = 0xD356; const b = `at 0x9E10`;').length === 2);

check('the table in a normal build is the catalog\'s', Object.entries(INCLUDED_ADDRESSES)
    .every(([n, a]) => JSON.stringify(a) === JSON.stringify(all[n])) && haveAddresses());
const throws = (f) => { try { f(); return null; } catch (e) { return e; } };
check('a name nobody has is an error, never a number', /no address for K_NO_SUCH/.test(throws(() => addressOf('K_NO_SUCH'))?.message));
check('...so is an axis the item does not have', throws(() => addressOf('k_rf_cfg', 'z')) !== null);

// A build without the definitions: every module loads, and the first question says what is missing.
setAddresses({});
const { ECU_ITEMS } = await import('../src/lib/ecu-items/catalog/index.ts');
const { CHANGE_TABLES } = await import('../src/lib/vanos/change.ts');
await import('../src/lib/bridge/tools.ts');
check('with none, the modules still load and a lookup says so', throws(() => ECU_ITEMS[0].address)?.name === 'DefinitionsMissing');
setAddresses(all);
check('...and once set, they answer', ECU_ITEMS.every(d => Number.isInteger(d.address)) && CHANGE_TABLES.kf_rf_soll.data === all.kf_rf_soll.z.addr);

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
