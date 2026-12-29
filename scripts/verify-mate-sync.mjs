#!/usr/bin/env node
/**
 * src/lib/mate and src/lib/ds2-next are copies of other repositories. This fails the build when a
 * copy was edited here, because the edit would be lost at the next update and missing in the other apps.
 *
 *   node scripts/verify-mate-sync.mjs                    compare with the two *.vendor.json files
 *   node scripts/verify-mate-sync.mjs --update <clone>   copy again from a clean checkout of either
 *
 * The comparison needs no checkout of the other repositories, so it also runs in the cloud.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const lib = fileURLToPath(new URL('../src/lib/', import.meta.url));
/** What an app needs. The tests stay there, and so does the record of sources of ds2-next, which names private files. */
const COPIES = [
    { name: 'mate', repository: 'https://github.com/mushitaro/mate-tsunagi', knownBy: 'src/webSerialCable.ts',
        taken: { LICENSE: 'LICENSE', 'PROVENANCE.md': 'PROVENANCE.md', src: '.' } },
    { name: 'ds2-next', repository: 'https://github.com/mushitaro/E46M3-Monitoring-data', knownBy: 'ds2-next/src/index.ts',
        taken: { 'ds2-next/src': '.' } },
];

const dirOf = (name) => join(lib, name);
const manifestOf = (name) => join(lib, `${name}.vendor.json`);

function hashes(name) {
    const copy = dirOf(name);
    const files = readdirSync(copy, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name).slice(copy.length + 1).replaceAll('\\', '/'))
        .sort();
    // Line endings are evened out: Git may check the same file out with CRLF on Windows.
    return Object.fromEntries(files.map((file) => [
        file,
        createHash('sha256').update(readFileSync(join(copy, file), 'utf8').replaceAll('\r\n', '\n')).digest('hex'),
    ]));
}

const [flag, clone] = process.argv.slice(2);
if (flag === '--update') {
    const source = COPIES.find((c) => existsSync(join(clone, c.knownBy)));
    if (!source) throw new Error(`${clone} is a checkout of neither ${COPIES.map((c) => c.repository).join(' nor ')}`);
    const git = (...args) => execFileSync('git', ['-C', clone, ...args], { encoding: 'utf8' }).trim();
    if (git('status', '--porcelain')) throw new Error(`${clone} has uncommitted changes, so no commit describes the copy`);
    const copy = dirOf(source.name);
    rmSync(copy, { recursive: true, force: true });
    for (const [from, to] of Object.entries(source.taken)) cpSync(join(clone, from), join(copy, to), { recursive: true, filter: (path) => !path.endsWith('.test.ts') });
    writeFileSync(manifestOf(source.name), `${JSON.stringify({
        '//': 'Written by scripts/verify-mate-sync.mjs --update. Change the other repository, not the copy.',
        [source.name]: { repository: source.repository, commit: git('rev-parse', 'HEAD'), files: hashes(source.name) },
    }, null, 2)}\n`);
}

let failed = false;
for (const { name } of COPIES) {
    const expected = existsSync(manifestOf(name)) ? JSON.parse(readFileSync(manifestOf(name), 'utf8'))[name].files : {};
    const actual = hashes(name);
    const wrong = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].filter((f) => expected[f] !== actual[f]);
    if (wrong.length > 0) {
        failed = true;
        console.error(`[${name}] the copy differs from src/lib/${name}.vendor.json:\n  ${wrong.join('\n  ')}`);
    } else {
        console.log(`[${name}] ${Object.keys(actual).length} files match src/lib/${name}.vendor.json.`);
    }
}
process.exit(failed ? 1 : 0);
