/**
 * The VANOS test on the app's own screens, with a DME that refuses what the real program refuses.
 *
 *   npm run build:preview && node scripts/ui/vanos-test.mjs [folder for screenshots]
 *
 * A stock car is read; PATCH and WOT TH are turned on and written; the parked test moves a cam 5 degrees and
 * lets go; the cable is pulled once; then the car drives and the app follows the map at 55 – 78 km/h. Everything
 * is pressed on the screen. The cable, the DME and the road are simulated. Needs a browser; see recovery.mjs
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
page.setDefaultTimeout(15_000);
const said = [];
page.on('dialog', d => { said.push(d.message()); void d.accept(); });
const errors = new Set();
page.on('pageerror', e => { if (!errors.has(e.message)) { errors.add(e.message); check('no page error', false, e.stack.slice(0, 600)); } });
await page.addInitScript(`window.simTune = '${TUNE}';`);
await page.addInitScript(cable);
const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, `vanos-${name}.png`) }); };
const drive = (mode) => page.evaluate(m => window.simCar.drive(m), mode);
/** The switch on a row of the open sheet: the first checkbox after the row's name. */
const switchOf = (row) => page.getByText(row, { exact: true }).last().locator('xpath=following::label[1]');
const toggle = (row) => switchOf(row).click();
const toggled = (row) => switchOf(row).locator('input').isChecked();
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
    await step('a VANOS session on a stock car', async () => {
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
        await screen(/を車に書き込みます/);
        const asked = await page.getByText(/を車に書き込みます/).first().innerText();
        check('FIELD TEST asks for the patch and names DS2 VMAX', asked.includes('DS2 VMAX'), asked);
        await shot('1-asks');
    });
    await step('PATCH and WOT TH on, WRITE', async () => {
        await drive('key');
        await button('STARTUP').click();
        await button(/^PATCH/).click();
        await toggle('PATCH');
        await toggle('WOT TH');
        check('PATCH turns DS2 VMAX on with it', await toggled('DS2 VMAX'));
        await page.waitForTimeout(400);     // the knobs slide
        await shot('2-patch');
        await page.mouse.click(5, 700);
        await button('WRITE PATCH-ON').click();
        await button('書き込む').click();
        await button('CONNECTION').waitFor({ timeout: 30_000 });
        const limits = await page.evaluate(() => window.simCar.limits());
        check('both limits are 255 in the car after WRITE', limits.every(x => x === 255), limits.join(' / '));
    });
    await step('the ordinary drive', async () => {
        await drive('park');
        await button('FIELD TEST').click();
        await button('CONNECTION').click();
        await screen('LIVE · CONNECTED');
        await page.evaluate(() => { window.simCar.lineTime = true; });
        await button('LOG').click();
        await drive('road');
        await page.waitForTimeout(18_000);
        await drive('park');
        await page.waitForTimeout(1500);
        check('nothing is sent while only recording', (await commands()).taken === 0);
        await button('STOP').click();
        await button('CHECK').waitFor();
    });
    await step('parked: the cam moves 5 degrees and comes back', async () => {
        await button('CHECK').click();
        await button('開始').click();
        await screen('カムを 5° 動かしています');
        await page.waitForTimeout(1500);
        await shot('3-parked');
        await screen('ケーブルを抜いてカムが戻るか確認');
        const n = await commands();
        check('the DME took every command', n.taken > 0 && n.refused === 0, JSON.stringify(n));
    });
    await step('parked: the cable is pulled once', async () => {
        await button('STOP').click();
        await button('CHECK').click();
        await button('開始').click();
        await screen('ケーブルを抜いてください');
        await page.evaluate(() => { window.simCar.dme.cut = true; });
        await screen(/挿し直してください/);
        await page.waitForTimeout(3000);
        await page.evaluate(() => { window.simCar.dme.cut = false; });
        await screen('次の走行では、カム角を変更しません');
        check('the cam came back while the cable was out', await page.evaluate(() => window.simCar.dme.releases.at(-1)?.by === 'silence'));
    });
    await step('driving: the cam follows the map', async () => {
        await button('STOP').click();
        const from = await page.evaluate(() => window.simCar.dme.commands.length);
        await button('START').click();
        await button('開始').click();
        await screen('追従を確認中');
        await drive('road');
        await page.waitForTimeout(12_000);
        await shot('4-road');
        const done = await screen('カムは指令に追従しています').then(() => true, () => false);
        const n = await commands(from);
        check('the DME took every command, all of them above 20 km/h', n.takenFast > 0 && n.takenFast === n.taken && n.refused === 0, JSON.stringify(n));
        check('the screen says the cam follows', done);
        await shot('5-followed');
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
