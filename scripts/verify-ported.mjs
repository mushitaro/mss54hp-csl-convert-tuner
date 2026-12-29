/**
 * Code that comes from karter16's MSS54 DS2 Tool stays in its folder, with its credit.
 *
 *     npm run verify:ported
 *
 * It reads names and comments, so it finds a file that says where it comes from and a ported definition
 * that was copied out. It cannot recognise ported code that says nothing: whoever ports more, says so.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const FOLDER = 'src/ported/ds2-tool';
const readme = readFileSync(`${FOLDER}/README.md`, 'utf8');
const [inside, outside] = readme.split('## Mixed files outside this folder');
const rows = (text) => [...text.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]);
const listed = new Set(rows(inside)), mixed = new Set(rows(outside));

/** How a comment says that code follows the tool. A mention of karter16 alone is a credit, not a port. */
const FOLLOWS = /Mss54Ds2Tool|(?:ported from|matching|mirrors?|mirroring|exactly (?:as|what)) the reference(?:'s| tool| source| Ds2| Clear)|the reference (?:does|tool's (?:default|`))|\bDs2[A-Z]\w+\.cs\b/;
/** Ones that name the tool as a second witness and take nothing from it. */
const ONLY_COMPARES = new Set([
    'src/lib/ve-calculator/rfKorrRoutes.ts', 'src/components/FieldVisibilityPanel.tsx',
]);

const problems = [];
const files = readdirSync(FOLDER).filter((f) => f !== 'README.md');
const names = new Map();
for (const f of files) {
    if (!listed.has(f)) problems.push(`${FOLDER}/${f} has no row in the README`);
    const text = readFileSync(join(FOLDER, f), 'utf8');
    if (!/Mss54Ds2Tool/.test(text)) problems.push(`${FOLDER}/${f} does not say what it is ported from`);
    for (const m of text.matchAll(/^export (?:async )?(?:const|function|class|interface|type|enum) (\w+)/gm)) names.set(m[1], f);
}
for (const f of listed) if (!files.includes(f)) problems.push(`the README lists ${f}, which is not in the folder`);
for (const word of ['karter16', 'https://github.com/karter16/MSS54-DS2-Tool-Public', 'not covered by the MIT']) {
    if (!inside.includes(word)) problems.push(`the README no longer says "${word}"`);
}

const sources = readdirSync('src', { recursive: true })
    .map((f) => `src/${String(f).replaceAll('\\', '/')}`)
    .filter((f) => /\.tsx?$/.test(f) && !f.startsWith(`${FOLDER}/`));
for (const f of sources) {
    const text = readFileSync(f, 'utf8');
    if (FOLLOWS.test(text) && !mixed.has(f) && !ONLY_COMPARES.has(f)) {
        problems.push(`${f} says it follows the tool ("${text.match(FOLLOWS)[0]}"): move that part into ${FOLDER}, or give the file a row`);
    }
    for (const m of text.matchAll(/^\s*(?:export )?(?:async )?(?:const|function|class|interface|type|enum) (\w+)/gm)) {
        if (names.has(m[1])) problems.push(`${f} defines ${m[1]} again; it is in ${FOLDER}/${names.get(m[1])}`);
    }
}
for (const f of mixed) if (!sources.includes(f)) problems.push(`the README lists ${f}, which does not exist`);

for (const p of problems) console.log(`  FAIL ${p}`);
console.log(problems.length ? `verify-ported: ${problems.length} problem(s)`
    : `verify-ported: ${files.length} ported files in their folder, ${mixed.size} mixed files listed`);
process.exit(problems.length ? 1 : 0);
