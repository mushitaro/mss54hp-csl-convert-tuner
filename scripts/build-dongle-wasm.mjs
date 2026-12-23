#!/usr/bin/env node
/**
 * Compiles the dongle firmware's protocol core to WebAssembly for `verify:ble-transport`.
 *
 *     node scripts/build-dongle-wasm.mjs        (needs emcc: on PATH, or $EMCC)
 *
 * The result is committed, so the check itself needs nothing but Node. Beside it goes the hash of the
 * C it was built from; the check compares that with the C in the tree and fails on a stale module,
 * which would otherwise be a test of last month's firmware that passes.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIRMWARE = path.join(root, 'dongle', 'firmware');
export const WASM = path.join(FIRMWARE, 'host', 'dongle_core.wasm');
export const WASM_SOURCES = path.join(FIRMWARE, 'host', 'dongle_core.wasm.sources');
const SOURCES = ['lib/dongle_core/dongle_core.h', 'lib/dongle_core/dongle_core.c', 'host/dongle_wasm.c'];

/** Line endings are normalised: a Windows checkout must not look like different firmware. */
export function sourceHash() {
    const h = createHash('sha256');
    for (const f of SOURCES) h.update(f + '\0' + fs.readFileSync(path.join(FIRMWARE, f), 'utf8').replace(/\r\n/g, '\n') + '\0');
    return h.digest('hex');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const emcc = process.env.EMCC ?? (process.platform === 'win32' ? 'emcc.bat' : 'emcc');
    execFileSync(emcc, [
        ...SOURCES.filter(f => f.endsWith('.c')).map(f => path.join(FIRMWARE, f)),
        '-Os', '-Wall', '-Wextra', '-Werror', '-sSTANDALONE_WASM', '--no-entry', '-o', WASM,
    ], { stdio: 'inherit', shell: process.platform === 'win32' });
    fs.writeFileSync(WASM_SOURCES, sourceHash() + '\n');
    console.log(`${path.relative(root, WASM)}: ${fs.statSync(WASM).size} bytes`);
}
