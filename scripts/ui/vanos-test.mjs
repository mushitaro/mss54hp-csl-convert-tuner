/**
 * The VANOS test on the app's own screens, with a DME that refuses what the real program refuses.
 *
 *   npm run build:preview && node scripts/ui/vanos-test.mjs [folder for screenshots]
 *
 * The car is the owner's of 2026-12-31: PATCH and TANK VENT in, WOT TH and DS2 VMAX not. It is read and driven;
 * the parked test moves a cam 5 degrees and lets go; the cable is pulled once; what the road needs is written
 * from the ring; then the car drives and the app follows the map at 55 – 78 km/h. Everything is pressed on the
 * screen. The cable, the DME and the road are simulated. Needs a browser; see recovery.mjs
 * for how Playwright is found.
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const load = () => {
    try { return require('playwright'); } catch {
        return require(path.join(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(), 'playwright'));
    }
};
const { chromium } = load();
const root = path.resolve(import.meta.dirname, '../..');
const shots = process.argv[2];
/** STALL=2500: from the parked test on the page stands still that long, again and again, as the head unit's does. */
const STALL = Number(process.env.STALL ?? 0);
let failed = 0;
const check = (name, ok, detail = '') => {
    if (!ok) failed++;
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : ` — ${detail}`}`);
};
const cable = (await build({ entryPoints: [path.join(root, 'scripts/ui/usb-cam-dme.mjs')], bundle: true, format: 'iife', write: false })).outputFiles[0].text;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(root, 'out', name.endsWith('/') ? `${name}index.html` : name);
    readFile(file).then(
        body => res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(body),
        () => res.writeHead(404).end());
}).listen(0);
await new Promise(done => server.once('listening', done));
const TUNE = readFileSync(path.join(root, 'public/mock/csl-0401-community-patch-v1.partial.bin')).toString('base64');

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2, locale: 'ja-JP', serviceWorkers: 'block' });
page.setDefaultTimeout(STALL ? 60_000 : 15_000);
const said = [];
page.on('dialog', d => { said.push(d.message()); void d.accept(); });
const errors = new Set();
page.on('pageerror', e => { if (!errors.has(e.message)) { errors.add(e.message); check('no page error', false, e.stack.slice(0, 600)); } });
await page.addInitScript(`window.simTune = '${TUNE}';`);
await page.addInitScript(cable);
const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, `vanos-${name}.png`) }); };
const drive = (mode) => page.evaluate(m => window.simCar.drive(m), mode);
const step = async (name, fn) => { console.log(`\n[${name}]`); await fn(); };

const screen = (text) => page.getByText(text).first().waitFor();
/** What the DME was sent since `from`: how many commands it took and refused, under and over 20 km/h. */
const commands = (from = 0) => page.evaluate((from) => {
    const n = { taken: 0, takenFast: 0, refused: 0 };
    for (const c of window.simCar.dme.commands.slice(from)) {
        if (c.answer !== 0) n.refused++;
        else { n.taken++; if (c.kmh > 20) n.takenFast++; }
    }
    return n;
}, from);

try {
    await step('a VANOS session on a car with PATCH in and WOT TH not', async () => {
        await page.goto(`http://localhost:${server.address().port}/?transport=webusb`);
        await button(/同意して続ける/).click();
        await page.waitForTimeout(500);
        await page.keyboard.press('Escape');
        await button(/new session/i).first().click();
        await button(/^mode/i).click();
        await button(/^VANOS/i).last().click();
        await button(/CONNECT/).first().click();
        await button('READ').click();
        await screen('START TUNE');
        await button('FIELD TEST').click();
        await screen('はじめに、走行データを記録します');
        check('no write is asked for before a drive', await button('LOG').isVisible() && !await button('WRITE').isVisible());
    });
    await step('the ordinary drive', async () => {
        await page.evaluate(() => { window.simCar.lineTime = true; });
        await button('LOG').click();
        await drive('road');
        await page.waitForTimeout(18_000);
        await drive('park');
        await page.waitForTimeout(1500);
        check('nothing is sent while only recording', (await commands()).taken === 0);
        await button('STOP').click();
        await button('CHECK').waitFor();
        check('after STOP the ring is the parked test, not WRITE', !await button('WRITE').isVisible());
        check('the parked screen already says that a WRITE comes before the road', /WRITE のあと/.test(await page.locator('body').innerText()));
        await shot('1-after-stop');
    });
    await step('parked: the cam moves 5 degrees and comes back', async () => {
        if (STALL) await page.evaluate(ms => setInterval(() => { const to = performance.now() + ms; while (performance.now() < to); }, ms * 2.5), STALL);
        await button('CHECK').click();
        await button('開始').click();
        await screen('カムを 5° 動かしています');
        await page.waitForTimeout(1500);
        await shot('2-parked');
        await screen('ケーブルを抜いてカムが戻るか確認');
        const n = await commands();
        check('the DME took every command', n.taken > 0 && n.refused === 0, JSON.stringify(n));
        await button('CHECK').waitFor();
        check('the record the test started has ended with it', !await button('STOP').isVisible());
        await shot('3-parked-done');
    });
    await step('parked: the cable is pulled once', async () => {
        await button('CHECK').click();
        await button('開始').click();
        await screen('ケーブルを抜いてください');
        await page.evaluate(() => { window.simCar.dme.cut = true; });
        await screen(/挿し直してください/);
        await page.waitForTimeout(3000);
        await page.evaluate(() => { window.simCar.dme.cut = false; });
        await screen('車に 1 回書き込みます');
        check('the cam came back while the cable was out', await page.evaluate(() => window.simCar.dme.releases.at(-1)?.by === 'silence'));
    });
    await step('one WRITE before the road, from the ring', async () => {
        const text = await page.locator('body').innerText();
        check('the screen says what each item is for', /WOT TH：/.test(text) && /DS2 VMAX：20 km\/h/.test(text) && !/TANK VENT：/.test(text));
        await button('WRITE').waitFor();
        await shot('4-write');
        // The head unit's page: every item and the ring are in sight without scrolling.
        if (!STALL) {
            await page.setViewportSize({ width: 683, height: 400 });
            await page.waitForTimeout(500);
            const seen = await page.evaluate(() => [...document.querySelectorAll('*')].filter(e => !e.children.length && /^(WOT TH|DS2 VMAX)：/.test(e.textContent)).map(e => { const r = e.getBoundingClientRect(); return r.height > 0 && r.bottom < 340; }));
            check('both items are in sight on the head unit', seen.length === 2 && seen.every(Boolean), JSON.stringify(seen));
            await shot('4-write-head-unit');
            await page.setViewportSize({ width: 1400, height: 900 });
            for (let i = 0; i < 40 && await button('WRITE').count() !== 1; i++) await page.waitForTimeout(100);
        }
        await page.evaluate(() => { window.simCar.lineTime = false; });
        await drive('key');
        await button('WRITE').click();
        await button('書き込む').waitFor();
        await shot('5-confirm');
        await button('書き込む').click();
        await button('CONNECTION').waitFor({ timeout: 30_000 });
        const limits = await page.evaluate(() => window.simCar.limits());
        check('both limits are 255 in the car after WRITE', limits.every(x => x === 255), limits.join(' / '));
        await drive('park');
        await button('CONNECTION').click();
        await button('START').waitFor();
        await page.evaluate(() => { window.simCar.lineTime = true; });
    });
    await step('driving: the cam follows the map', async () => {
        const from = await page.evaluate(() => window.simCar.dme.commands.length);
        await button('START').click();
        await button('開始').click();
        await screen('追従を確認中');
        await drive('road');
        await page.waitForTimeout(12_000);
        await shot('6-road');
        const done = await screen('カムは指令に追従しています').then(() => true, () => false);
        const n = await commands(from);
        check('the DME took every command, all of them above 20 km/h', n.takenFast > 0 && n.takenFast === n.taken && n.refused === 0, JSON.stringify(n));
        check('the screen says the cam follows', done);
        await shot('7-followed');
    });
} catch (e) {
    check('the walk reached its end', false, e.message);
    await shot('failed');
    console.log((await page.locator('body').innerText().catch(() => '')).slice(0, 3000), said);
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exitCode = failed ? 1 : 0;
