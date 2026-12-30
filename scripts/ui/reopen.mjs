/**
 * Moves a PATCH switch over a finished log, saves, reopens the page, and compares the two BINs.
 *
 *   npm run build:preview && node --experimental-strip-types --import ./scripts/ts-resolve.mjs scripts/ui/reopen.mjs [folder for screenshots]
 *
 * The same drive and the same expected BINs as scripts/verify-logged-on.mjs, but every step is a
 * control on the screen: the switches decide how the log is read only through the page's own state,
 * which that script cannot call. Needs a browser; see recovery.mjs for how Playwright is found.
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { patchOnImage } from '../../src/lib/binary-engine/patcher.ts';

const require = createRequire(import.meta.url);
const load = () => {
    try { return require('playwright'); } catch {
        return require(path.join(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(), 'playwright'));
    }
};
const { chromium } = load();
const root = path.resolve(import.meta.dirname, '../..');
const shots = process.argv[2];
const at = (p) => path.join(root, p);

let failed = 0;
const check = (name, ok, detail = '') => {
    if (!ok) failed++;
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === '' ? '' : ` — ${detail}`}`);
};

// A car with PATCH and TANK VENT in, whose long-term trims stay at 1.00. With learned trims
// ALPHA-N is locked and there is no tuned BIN to compare.
const raw = readFileSync(at('public/mock/csl-0401-community-patch-v1.partial.bin'));
const base = Buffer.from(patchOnImage(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength),
    { applyPatch: true, applyWotDisable: false, applyTankVentDisable: true }));
const [head, ...rows] = readFileSync(at('scripts/fixtures/practice-drive.testo.csv'), 'utf8').trim().split(/\r?\n/);
const trims = head.split(';').flatMap((name, i) => (name.startsWith('Lambda LT') ? [i] : []));
const csv = [head, ...rows.map(r => r.split(';').map((v, i) => (trims.includes(i) ? '1' : v)).join(';'))].join('\n');

// `saved` is the hash scripts/verify-logged-on.mjs pins for the same case.
const expected = readFileSync(at('scripts/verify-logged-on.mjs'), 'utf8').match(/saved: '([0-9a-f]{64})'/g).map(s => s.slice(8, -1));
const CASES = [
    { name: 'WOT TH put in after the log', row: 'WOT TH', from: false, hash: expected[0] },
    { name: 'WOT TH taken out after the log', row: 'WOT TH', from: true, hash: expected[1] },
    { name: 'K HOLD put in after the log', row: 'K HOLD', from: false, hash: expected[2] },
    { name: 'K HOLD taken out after the log', row: 'K HOLD', from: true, hash: expected[3] },
];

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(root, 'out', name.endsWith('/') ? `${name}index.html` : name);
    readFile(file).then(
        body => res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(body),
        () => res.writeHead(404).end());
}).listen(0);
await new Promise(done => server.once('listening', done));
const url = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch();

try {
    for (const [i, { name, row, from, hash }] of CASES.entries()) {
        console.log(`\n[${name}]`);
        // Its own context: an empty store, and nothing of the previous case to reopen by mistake.
        const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'en-US', serviceWorkers: 'block' });
        const page = await context.newPage();
        page.on('dialog', d => void d.accept());
        page.on('pageerror', e => check('no page error', false, e.message));
        const button = (label) => page.getByRole('button', { name: label, exact: typeof label === 'string' });
        const shot = async (what) => { if (shots) await page.screenshot({ path: path.join(shots, `reopen-${i + 1}-${what}.png`) }); };
        const input = (label) => page.locator('div.grid').filter({ has: page.getByText(label, { exact: true }) }).last().locator('input[type=checkbox]');
        /** Opens the wing, moves one switch, and closes it again. */
        const set = async (wing, label, on) => {
            await button(wing).click();
            await input(label).waitFor({ state: 'attached' });
            if (await input(label).isChecked() !== on) await input(label).locator('xpath=..').click();
            check(`${label} reads ${on ? 'on' : 'off'}`, await input(label).isChecked() === on);
            await page.mouse.click(5, 5);   // the wing closes on a press outside it, not on Escape
            await page.waitForTimeout(300);
        };
        const open = async () => {
            await page.goto(url);
            await button(/agree/i).click();
            await page.waitForTimeout(500);
            await page.keyboard.press('Escape');
        };
        const download = async () => {
            const [file] = await Promise.all([page.waitForEvent('download'), button(/download tuned/i).click()]);
            return createHash('sha256').update(await readFile(await file.path())).digest('hex');
        };

        await open();
        await button(/new session/i).first().click();
        await page.locator('input[type=file][accept=".bin"]').setInputFiles({ name: 'base.bin', mimeType: 'application/octet-stream', buffer: base });
        await page.getByText('Replace BIN').first().waitFor();
        await page.waitForTimeout(1000);
        if (from) await set(/^patch/i, row, true);
        await page.locator('input[type=file][accept*=csv]').setInputFiles({ name: 'drive.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
        await button(/^save$/i).first().waitFor();
        await set(/^write$/i, 'ALPHA-N', true);
        await set(/^patch/i, row, !from);
        const before = await download();
        check('the BIN is the one this drive makes', before === hash, before);
        await shot('saved');
        await button(/^save$/i).first().click();
        await button(/^saved$/i).first().waitFor();

        await open();
        await button(/continue/i).first().click();
        await button(/download tuned/i).waitFor();
        await shot('reopened');
        // Only opened, nothing touched: there is no unsaved work to ask about (tsunagi-m #40).
        await button(/^saved$/i).first().waitFor({ timeout: 5000 }).catch(() => {});
        check('reopened, SAVE reads SAVED', await button(/^saved$/i).count() > 0);
        const after = await download();
        check('reopened, it downloads the same BIN', after === before, after);
        await button(/^patch/i).click();
        await input(row).waitFor({ state: 'attached' });
        check(`and ${row} still stands as it was saved`, await input(row).isChecked() === !from);
        await input(row).locator('xpath=..').click();
        await page.mouse.click(5, 5);
        await button(/^save$/i).first().waitFor({ timeout: 5000 }).catch(() => {});
        check('and one switch moved is something to save again', await button(/^save$/i).count() > 0);
        await context.close();
    }
} catch (e) {
    check('the walk reached its end', false, e.message);
    for (const p of browser.contexts().flatMap(c => c.pages())) if (shots) await p.screenshot({ path: path.join(shots, 'failed.png') });
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exitCode = failed ? 1 : 0;
