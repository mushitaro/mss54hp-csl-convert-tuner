#!/usr/bin/env node
/**
 * `npm run build:external` — the ACW build with no calibration catalog in it.
 *
 * The same steps as `build:preview`, with NEXT_PUBLIC_DEFINITIONS=external compiled in and the
 * catalog taken out of the export. A script rather than an inline variable because `NAME=value npm`
 * does not work in Windows' shell, and the catalog has to go before gen-sw.mjs lists the files.
 */
import { execSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';

const env = { ...process.env, NEXT_PUBLIC_DEFINITIONS: 'external' };
const run = (command) => execSync(command, { stdio: 'inherit', env });

run('npx next build');
for (const file of ['out/data/calibration-graph.json', 'out/data/calibration-decomp.json']) {
    rmSync(file, { force: true });
    if (existsSync(file)) throw new Error(`${file} is still in the export`);
}
run('node scripts/build-id.mjs');
run('node scripts/brand-preview.mjs out preview');
run('node scripts/check-branding.mjs out preview');
run('node scripts/inject-supporters.mjs');
run('node scripts/gen-sw.mjs');
run('node --experimental-strip-types --import ./scripts/ts-resolve.mjs scripts/verify-addresses.mjs --out out');
run('node scripts/check-distribution.mjs out');
