#!/usr/bin/env node
/**
 * src/lib/mate is a copy of another repository. This fails the build when the copy was
 * edited here, because the edit would be lost at the next update and missing in the other apps.
 *
 *   node scripts/verify-mate-sync.mjs                    compare with src/lib/mate.vendor.json
 *   node scripts/verify-mate-sync.mjs --update <clone>   copy again from a clean checkout
 *
 * The comparison needs no checkout of the other repository, so it also runs in the cloud.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const lib = fileURLToPath(new URL('../src/lib/', import.meta.url));
const copy = join(lib, 'mate');
const manifestPath = join(lib, 'mate.vendor.json');
/** What an app needs, and the record of where it comes from. The tests stay there: this repository has no vitest. */
const TAKEN = { LICENSE: 'LICENSE', 'PROVENANCE.md': 'PROVENANCE.md', src: '.' };

function hashes() {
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
    const git = (...args) => execFileSync('git', ['-C', clone, ...args], { encoding: 'utf8' }).trim();
    if (git('status', '--porcelain')) throw new Error(`${clone} has uncommitted changes, so no commit describes the copy`);
    rmSync(copy, { recursive: true, force: true });
    for (const [from, to] of Object.entries(TAKEN)) cpSync(join(clone, from), join(copy, to), { recursive: true, filter: (path) => !path.endsWith('.test.ts') });
    const manifest = {
        '//': 'Written by scripts/verify-mate-sync.mjs --update. Change the other repository, not the copy.',
        mate: {
            repository: 'https://github.com/mushitaro/mate-tsunagi',
            commit: git('rev-parse', 'HEAD'),
            files: hashes(),
        },
    };
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

const expected = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')).mate.files : {};
const actual = hashes();
const wrong = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].filter((f) => expected[f] !== actual[f]);
if (wrong.length > 0) {
    console.error(`[mate] the copy differs from src/lib/mate.vendor.json:\n  ${wrong.join('\n  ')}`);
    process.exit(1);
}
console.log(`[mate] ${Object.keys(actual).length} files match src/lib/mate.vendor.json.`);
