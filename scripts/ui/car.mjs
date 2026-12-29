/**
 * Drives the cable from the app's own buttons: CONNECT, READ, the log, the adaptations, WRITE, and what
 * the screen says when a read is cancelled, an answer is late or the cable comes out.
 *
 *   npm run build:preview && node --experimental-strip-types --import ./scripts/ts-resolve.mjs scripts/ui/car.mjs [folder for screenshots]
 *
 * OUT_DIR=<another checkout's out> walks that build instead. The DME is simulated behind
 * `navigator.usb`: nothing here shows how a real one or a real cable behaves. Needs a browser; see
 * recovery.mjs for how Playwright is found.
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { build } from 'esbuild';
import { patchOnImage } from '../../src/lib/binary-engine/patcher.ts';

const require = createRequire(import.meta.url);
const load = () => {
    try { return require('playwright'); } catch {
        return require(path.join(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(), 'playwright'));
    }
};
const { chromium } = load();
const root = path.resolve(import.meta.dirname, '../..');
const out = path.resolve(process.env.OUT_DIR ?? path.join(root, 'out'));
const shots = process.argv[2];

let failed = 0;
const check = (name, ok, detail = '') => {
    if (!ok) failed++;
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === '' ? '' : ` — ${detail}`}`);
};

const cable = (await build({
    entryPoints: [path.join(root, 'scripts/ui/usb-dme.mjs')], bundle: true, format: 'iife', write: false,
    alias: { '@': path.join(root, 'src') },
})).outputFiles[0].text;
const raw = readFileSync(path.join(root, 'public/mock/csl-0401-community-patch-v1.partial.bin'));
const tune = Buffer.from(patchOnImage(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength),
    { applyPatch: true, applyWotDisable: false, applyTankVentDisable: true })).toString('base64');

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(out, name.endsWith('/') ? `${name}index.html` : name);
    readFile(file).then(
        body => res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(body),
        () => res.writeHead(404).end());
}).listen(0);
await new Promise(done => server.once('listening', done));
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'en-US', serviceWorkers: 'block' });
const page = await context.newPage();
page.on('pageerror', e => check('no page error', false, e.message));
await page.addInitScript(`window.simTune = '${tune}';`);
await page.addInitScript(cable);
await page.addInitScript(() => { window.said = []; window.alert = (what) => { window.said.push(what); }; });
const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, `car-${name}.png`) }); };
const sim = (work, arg) => page.evaluate(work, arg);
const rpm = (n) => sim((v) => { window.simDme.dme.overrides[3] = { 0: v >> 8, 1: v & 255 }; }, n);
const blocks = () => sim(() => window.simDme.dme.telegrams.filter(t => t.kind === '0xb').length);
const whole = () => sim(() => window.simDme.b64() === window.simDme.healthy());
/** Until the car was asked for so many pieces of its tune since now. */
const bulk = async (n) => {
    const from = await sim(() => window.simDme.dme.telegrams.length);
    await page.waitForFunction(([start, want]) => window.simDme.dme.telegrams.slice(start)
        .filter(t => t.kind === 'read' && window.simDme.dme.isTune(t.address)).length >= want, [from, n], { timeout: 60_000 });
};
/** The button is refused while the tester-present is on the wire, which it is for a moment every two seconds. */
const read = async () => {
    for (let i = 0; i < 5; i++) {
        const from = await sim(() => window.simDme.dme.telegrams.length);
        await button(/^READ$/).click();
        // Either the refusal or the first telegram of the read, whichever this machine is quick enough to show.
        const other = page.getByText('Another DME operation');
        for (let ms = 0; ms < 20_000 && !await other.isVisible(); ms += 50) {
            if (await sim((start) => window.simDme.dme.telegrams.slice(start).some(t => t.kind === 'read'), from)) return;
            await page.waitForTimeout(50);
        }
        refused++;
    }
};
let refused = 0;
const reconnect = async () => {
    await button(/^disconnect$/i).click();
    await button(/^CONNECT(ION)?$/).first().click();
};
const failure = () => page.getByText(/failed|unplug|timed out/i).filter({ visible: true }).first();
const words = async () => (await page.getByText(/failed|unplug|timed out/i).filter({ visible: true }).allInnerTexts()).join(' | ').slice(0, 300);
const downloaded = async () => {
    const [file] = await Promise.all([page.waitForEvent('download'), button(/^download/i).first().click()]);
    return (await readFile(await file.path())).toString('base64');
};

try {
    console.log('\n[CONNECT and READ]');
    await page.goto(`http://localhost:${server.address().port}/?transport=webusb`);
    await button(/agree/i).click();
    await page.waitForTimeout(500);
    await page.keyboard.press('Escape');
    await button(/^CONNECT(ION)?$/).first().click();
    await button(/^READ$/).waitFor({ timeout: 30_000 });
    check('the VIN of the car is on the screen', await page.getByText('TESTTAAAA0001').first().isVisible());
    await shot('1-connected');

    console.log('\n[READ, and Cancel Read part-way]');
    await sim(() => { window.simDme.thinkMs = 20; });
    await read();
    await bulk(30);
    await button(/Cancel Read/).click();
    const pressed = Date.now();
    await button(/^READ$/).waitFor({ timeout: 30_000 });
    check('READ is offered again', true);
    console.log(`        after ${Date.now() - pressed} ms`);
    check('and no failure is reported', !await failure().isVisible(), await words());
    check('the car has its service information back', await whole());

    console.log('\n[READ, and the cable comes out part-way]');
    await read();
    await bulk(30);
    const pulled = Date.now();
    await sim(() => window.simDme.unplug());
    await failure().waitFor({ timeout: 30_000 });
    console.log(`        on the screen after ${Date.now() - pulled} ms: ${await words()}`);
    check('the screen says what happened', true);
    await shot('2-unplugged');
    await sim(() => window.simDme.plug());
    await reconnect();
    await button(/^READ$/).waitFor({ timeout: 30_000 });
    check('the cable back in, CONNECT works again', true);

    console.log('\n[READ, with one answer two and a half seconds late]');
    await sim(() => { window.simDme.thinkMs = 2; });
    await read();
    await bulk(30);
    await sim(() => { window.simDme.lateMs = 2500; });
    await button(/^(START TUNE|WRITE.*)$/).first().waitFor({ timeout: 120_000 });
    check('the answer was late', await sim(() => window.simDme.lateMs === 0));
    await shot('2-read');
    const got = Buffer.from(await downloaded(), 'base64'), has = Buffer.from(await sim(() => window.simDme.tune()), 'base64');
    const off = [...got.keys()].filter(i => got[i] !== has[i]);
    check('the BIN is the car\'s, byte for byte', off.length === 0 && got.length === has.length, `${off.length} bytes differ, from 0x${off[0]?.toString(16)} to 0x${off.at(-1)?.toString(16)}`);

    console.log('\n[the log: START TUNE, a value that changes in the car, STOP]');
    await rpm(2600);
    await sim(() => { window.simDme.thinkMs = 40; });
    await button(/^START TUNE$/).click();
    await page.getByText(/2,?600/).first().waitFor({ timeout: 30_000 });
    await shot('3-log');
    await rpm(4000);
    await page.getByText(/4,?000/).first().waitFor({ timeout: 10_000 });
    check('the engine speed on the screen follows the car', true);
    await button(/^STOP$/).click();
    await page.waitForTimeout(1500);
    const asked = await blocks();
    await page.waitForTimeout(1500);
    check('after STOP the car is not asked for values any more', await blocks() === asked, `${asked} → ${await blocks()}`);
    await shot('4-stopped');

    console.log('\n[RESET ADAPT: read, then clear]');
    await sim(() => { window.simDme.thinkMs = 2; });
    await button(/^reset adapt$/i).click();
    await page.getByText('Expected', { exact: true }).waitFor({ timeout: 30_000 });
    await shot('5-adaptations');
    await button('Reset').click();
    await button('Run Reset').click();
    await page.getByText(/Reset complete/).waitFor({ timeout: 30_000 });
    check('the car was told to clear once', await sim(() => window.simDme.dme.telegrams.filter(t => t.kind === '0x43').length) === 1);
    await button('Close').last().click();

    console.log('\n[WRITE a patch]');
    const before = await sim(() => window.simDme.tune());
    const flip = async () => {
        await button(/^patch/i).click();
        const wot = page.locator('div.grid').filter({ has: page.getByText('WOT TH', { exact: true }) }).last().locator('input[type=checkbox]');
        await wot.waitFor({ state: 'attached' });
        await wot.locator('xpath=..').click();
        await page.mouse.click(5, 5);
        await page.waitForTimeout(500);
    };
    const write = async (asksFirst = false) => {
        await sim(() => { window.said.length = 0; });
        for (let i = 0; i < 5; i++) {
            await button(/^WRITE PATCH-ON$/).click();
            // Asked first when the car does not hold what this session last saw in it.
            if (asksFirst) await button('Write anyway').click();
            await button('Write').click();
            await page.waitForTimeout(200);
            if (!await page.getByText('Another DME operation').first().isVisible()) return;
            await button('OK').click();
        }
    };
    await flip();
    const sent = await downloaded();
    await write();
    await page.waitForFunction(() => window.said.length, null, { timeout: 120_000 });
    console.log(`        ${(await sim(() => window.said)).join(' | ').replace(/\s+/g, ' ').slice(0, 200)}`);
    await shot('6-written');
    const now = await sim(() => window.simDme.tune());
    check('the car holds the BIN that DOWNLOAD gave, byte for byte', now === sent && now !== before);
    check('and its service information is untouched', await whole());

    console.log('\n[WRITE, the cable comes out part-way, and WRITE again]');
    // The app lets go of the cable after a write: the ignition is switched off and on.
    await sim(() => window.simDme.plug());
    await button(/^CONNECT(ION)?$/).first().click();
    await button(/^disconnect$/i).waitFor({ timeout: 30_000 });
    await flip();
    const second = await downloaded();
    const programs = () => sim(() => window.simDme.dme.telegrams.filter(t => t.kind === 'program').length);
    const had = await programs();
    await write();
    await page.waitForFunction((n) => window.simDme.dme.telegrams.filter(t => t.kind === 'program').length > n + 40, had, { timeout: 60_000 });
    const out2 = Date.now();
    await sim(() => window.simDme.unplug());
    await page.getByText('The write failed').first().waitFor({ timeout: 60_000 });
    check('the screen says that the write failed', true);
    console.log(`        after ${Date.now() - out2} ms: ${await words()}`);
    await shot('7-write-failed');
    check('the car is left half written', await sim(() => window.simDme.tune()) !== second);
    await button('OK').click();
    await sim(() => window.simDme.plug());
    await reconnect();
    await button(/^WRITE PATCH-ON$/).waitFor({ timeout: 30_000 });
    await write(true);
    await page.waitForFunction(() => window.said.length, null, { timeout: 120_000 });
    check('written again, the car holds the BIN', await sim(() => window.simDme.tune()) === second);
    check('and its service information is untouched', await whole());
} catch (e) {
    check('the walk reached its end', false, e.message);
    await shot('failed');
    console.log((await page.locator('body').innerText()).slice(0, 2500));
} finally {
    await browser.close();
    server.close();
}
console.log(`\nREAD was refused by the tester-present ${refused} time(s)`);
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exitCode = failed ? 1 : 0;
