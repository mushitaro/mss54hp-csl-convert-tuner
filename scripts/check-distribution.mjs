/**
 * Nothing of the calibration definition is in what `npm run build:external` hands out.
 *
 *   node scripts/check-distribution.mjs [out]     → exit 1, naming each place
 *
 * The names, addresses, scalings and descriptions of the 0401 calibration are its author's work, so
 * that build carries none of them but the names it looks items up by. What to look for is read from
 * the catalog in this repository, all of it, so an item the app starts to use is covered as well.
 *
 *   - names, equations of more than one step, and the author's descriptions: in every file;
 *   - addresses written 0x…, from four digits (shorter ones are also telegram bytes): in every file;
 *   - addresses as numbers: `verify:addresses --out` looks for those beside their names. On its own a
 *     number says nothing in minified code, where screens and colours have thousands of them.
 */
import { readdirSync, readFileSync } from 'node:fs';

const dir = process.argv[2] ?? 'out';
const TEXT = /\.(js|mjs|css|json|html|txt|csv|webmanifest|md|svg|map|xml)$/i;

const params = JSON.parse(readFileSync('public/data/calibration-graph.json', 'utf8')).nodes.filter(n => n.t === 'param');
const plain = (name) => name.split(' (')[0].trim();
const runs = params.flatMap(p => [p, ...Object.values(p.axes ?? {})]);

/** The names the app's own code and words use. Taken from the source, so a list of them (which is
 *  what the catalog is) that arrives any other way is found. */
const sources = readdirSync('src', { recursive: true }).filter(f => /\.(tsx?|json)$/.test(f))
    .map(f => readFileSync(`src/${f}`, 'utf8')).join('\n');
const written = new Set(sources.match(/[A-Za-z_]\w*/g));
const names = new Set(params.map(p => plain(p.name)).filter(n => n.includes('_') && !written.has(n)));

const SECTOR = 4096;   // whole 4 KiB steps are sizes and flash sectors
const addresses = new Set(runs.map(r => r.addr).filter(a => a >= SECTOR && a % SECTOR !== 0));
const steps = (math) => math.replace(/\s/g, '').toLowerCase();
const equations = new Set(runs.map(r => steps(r.math ?? '')).filter(m => m.length >= 8 && (m.match(/[-+*/]/g) ?? []).length >= 2));
const squash = (s) => s.replace(/\s+/g, ' ').toLowerCase();
const HEAD = 48;
const descriptions = new Map(params.map(p => [squash(p.desc?.en ?? '').slice(0, HEAD), plain(p.name)]).filter(([d]) => d.length >= 40));

/** 0x… numbers that equal an address and are something else. */
const COINCIDENCE = [];

function found(file, text) {
    const out = [];
    for (const [word] of text.matchAll(/[A-Za-z_]\w*/g)) if (names.has(word)) out.push(`${file}: the name ${word}`);
    for (const [n] of text.matchAll(/(?<![\w.])0x[0-9a-f]{4,}(?!\w)/gi)) {
        if (addresses.has(Number(n)) && !COINCIDENCE.includes(Number(n))) out.push(`${file}: ${n}, which is an address`);
    }
    for (const [, , quoted] of text.matchAll(/(["'`])([^"'`\n]{8,60})\1/g)) if (equations.has(steps(quoted))) out.push(`${file}: the equation ${quoted}`);
    const all = squash(text);
    for (const [words, name] of descriptions) if (all.includes(words)) out.push(`${file}: the description of ${name}`);
    return [...new Set(out)];
}

let fails = 0;
const check = (n, c, d) => { console.log('  ' + (c ? 'PASS' : 'FAIL') + '  ' + n + (c ? '' : ' — ' + (d ?? ''))); if (!c) fails++; };
const files = readdirSync(dir, { recursive: true }).map(f => f.replaceAll('\\', '/'));
console.log(`[${files.length} files, against ${params.length} items: ${names.size} names, ${addresses.size} addresses, ${equations.size} equations, ${descriptions.size} descriptions]`);

const texts = files.filter(f => TEXT.test(f)).map(f => [f, readFileSync(`${dir}/${f}`, 'utf8')]);
const definitions = [...files.filter(f => /\.(xdf|a2l|gar)$|calibration-(graph|decomp)/i.test(f)),
    ...texts.filter(([, t]) => /<XDF(CONSTANT|TABLE|FUNCTION)\s+uniqueid=/.test(t)).map(([f]) => f)];
check('no definition file, nor one inside another file', definitions.length === 0, definitions.join(', '));
const hits = texts.flatMap(([f, t]) => found(f, t));
check('no name, address, equation or description of it', hits.length === 0, `${hits.length}\n${hits.slice(0, 40).map(h => '          ' + h).join('\n')}`);

const unused = params.find(p => names.has(plain(p.name)));
const equation = runs.find(r => equations.has(steps(r.math ?? ''))).math;
const described = params.find(p => descriptions.has(squash(p.desc?.en ?? '').slice(0, HEAD)));
const table = params.find(p => p.axes?.z && addresses.has(p.axes.z.addr));
for (const [what, text] of [
    ['a name', `a="${plain(unused.name)}"`], ['an address', `a=0x${table.axes.z.addr.toString(16)}`],
    ['an equation', `m:"${equation}"`], ['a description', `d:"${described.desc.en}"`],
]) check(`${what} put in is found`, found('control', text).length > 0, text);

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
