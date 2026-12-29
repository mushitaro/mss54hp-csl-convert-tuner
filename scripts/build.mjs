#!/usr/bin/env node
/**
 * `npm run build` — the app with none of the calibration definition in it: the published site, and what
 * `build:external` puts the ACW name on.
 *
 * Each person sets the definition file (names, addresses, scalings, descriptions) themselves
 * (src/lib/material). NEXT_PUBLIC_DEFINITIONS=external takes the generated addresses
 * out of the bundle, and the catalog that `next dev` reads is taken out of the export. A script
 * rather than an inline variable because `NAME=value npm` does not work in Windows' shell, and the
 * catalog has to go before gen-sw.mjs lists the files.
 *
 * Ends by looking through every exported file, so a deploy cannot carry any of it.
 */
import { execSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';

const env = { ...process.env, NEXT_PUBLIC_DEFINITIONS: 'external' };
const run = (command) => execSync(command, { stdio: 'inherit', env });

run('npx next build');
rmSync('out/data', { recursive: true, force: true });
if (existsSync('out/data')) throw new Error('out/data is still in the export');
run('node scripts/build-id.mjs');
run('node scripts/inject-supporters.mjs');
run('node scripts/gen-sw.mjs');
run('node --experimental-strip-types --import ./scripts/ts-resolve.mjs scripts/verify-addresses.mjs --out out');
run('node scripts/check-distribution.mjs out');
