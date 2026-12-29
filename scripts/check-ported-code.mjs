/**
 * Which files still hold code ported from karter16's MSS54 DS2 Tool, and that it does not spread.
 *
 * Reads go through src/lib/mate (the link) and src/lib/ds2-next (the telegrams), written for this family of
 * apps. The ported code below stays for writing until the parts for that have been tried on a bench DME.
 *
 *     node scripts/check-ported-code.mjs
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../src/', import.meta.url));

/** A file leaves this list when its last ported line is gone. */
const PORTED = {
    'lib/dme-link/ds2.ts': 'frames, login and commands of the writing path; the cam command and the adaptation clear',
    'lib/dme-link/webSerialDmeLink.ts': 'the order of a write, of the flash-counter reset and of FAST READ',
    'lib/dme-link/flashCounter.ts': 'where the flash counter is and how it is reset',
    'lib/dme-link/identity.ts': 'the letters after the data number, which DME family it is, and the entries in a service-block dump',
    'lib/dme-link/blockDecoder.ts': 'how a field of a live block is read',
    'lib/dme-link/liveValueBlocks.ts': 'which value is where in the live blocks',
    'lib/dme-link/adaptationBlocks.ts': 'which value is where in the adaptation blocks',
    'lib/checksum/dmeDataChecksum.ts': 'the checksum of a DME image',
};
/** These name the tool as something they were compared with. */
const COMPARED = ['lib/field-registry/registry.ts', 'lib/ve-calculator/rfKorrRoutes.ts'];

const NAMES_THE_TOOL = /Ds2Tool|\b[A-Z][A-Za-z0-9]+\.cs\b/;
/** What makes or reads a telegram the old way. Only the writing path may. */
const TELEGRAMS = /\b(Ds2Control|Ds2Status|Ds2ProgrammingControl|buildDs2Frame|parseDs2Frame|frameToBytes|calculateLoginKey|buildSeedRequestPayload|buildKeyPayload|buildReadMemoryPayload|buildWriteMemoryPayload|buildClearAdaptationsPayload|programmingWriteTimeoutFor|ds2BaudSpecFor)\b/;
const WRITING_PATH = 'lib/dme-link/webSerialDmeLink.ts';
const OWN = /^lib\/(mate|ds2-next)\//;

/** Every import and re-export of a file: what it takes, and from where. */
const importsOf = (text) => [...text.matchAll(/^(?:import|export)\s+([^;]*?)\s*from\s+['"]([^'"]+)['"]/gm)].map(([, names, from]) => ({ names, from }));

function problemsOf(files) {
    const problems = [];
    for (const [name, text] of Object.entries(files)) {
        if (NAMES_THE_TOOL.test(text) && !(name in PORTED) && !COMPARED.includes(name)) {
            problems.push(`${name} names the tool or one of its files, and is not on the list of ported files`);
        }
        for (const { names, from } of importsOf(text)) {
            if (OWN.test(name) && !from.startsWith('.')) problems.push(`${name} imports ${from}: the copies stand on their own`);
            if (OWN.test(name) && from.startsWith('.') && !OWN.test(new URL(from, `file:///${name}`).pathname.slice(1))) {
                problems.push(`${name} imports ${from}, outside its copy`);
            }
            if (/(^|\/)ds2$/.test(from) && TELEGRAMS.test(names) && name !== WRITING_PATH) {
                problems.push(`${name} takes ${TELEGRAMS.exec(names)[0]} from ds2.ts; reads belong in lib/dme-link/dmeReader.ts`);
            }
        }
    }
    for (const name of Object.keys(PORTED)) if (!(name in files)) problems.push(`${name} is gone: take it off the list`);
    return problems;
}

const files = Object.fromEntries(readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => [f.replaceAll('\\', '/'), readFileSync(src + f, 'utf8')]));

// A check that finds nothing because it no longer looks would pass as well.
const planted = {
    'lib/x/copied.ts': '// after Ds2Frame.cs',
    'hooks/x.ts': "import {\n    buildDs2Frame,\n} from '@/lib/dme-link/ds2';",
    'lib/mate/x.ts': "import { a } from '../dme-link/ds2';",
    'lib/ds2-next/mss54/x.ts': "import { a } from '@/lib/dme-link/ds2';",
};
const blind = Object.entries(planted).filter(([name, text]) => problemsOf({ ...files, [name]: text }).length <= problemsOf(files).length);
const problems = [...problemsOf(files), ...blind.map(([name]) => `the check does not see what is planted in ${name}`)];

for (const problem of problems) console.error(`  ${problem}`);
if (problems.length === 0) {
    console.log(`Ported code is in these ${Object.keys(PORTED).length} files and nowhere else:`);
    for (const [name, why] of Object.entries(PORTED)) console.log(`  src/${name} — ${why}`);
}
process.exit(problems.length ? 1 : 0);
