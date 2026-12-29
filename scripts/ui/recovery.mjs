/**
 * Works the screens through a restore cut short and back to a whole DME.
 *
 *   npm run build && DEFINITION_FILE=<the definition .xdf> node scripts/ui/recovery.mjs [folder for screenshots]
 *
 * `npm run build` leaves the definition out, so the app asks for the file first, as it asks anyone.
 * After `build:preview`, which carries it, DEFINITION_FILE is not needed.
 *
 * Not one of the verify:* scripts, because it needs a browser: Playwright is taken from wherever Node
 * finds it (NODE_PATH, or a global install) and is not a dependency of this repository.
 * The DME is simulated; nothing here says what a real one does when its cable is pulled.
 */
import { createServer } from 'node:http';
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
const MARKER = 'mss54hp:service-info-unverified';

let failed = 0;
const check = (name, ok, detail = '') => {
    if (!ok) failed++;
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === '' ? '' : ` — ${detail}`}`);
};

const cable = (await build({
    entryPoints: [path.join(root, 'scripts/ui/usb-dme.mjs')], bundle: true, format: 'iife', write: false,
})).outputFiles[0].text;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(root, 'out', name.endsWith('/') ? `${name}index.html` : name);
    try {
        const body = await readFile(file);
        res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch { res.writeHead(404).end(); }
}).listen(0);
await new Promise(done => server.once('listening', done));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'ja-JP', serviceWorkers: 'block' });
const said = [];
page.on('dialog', d => { said.push(d.message()); void d.accept(); });
page.on('pageerror', e => { said.push(e.message); check('no page error', false, e.message); });
await page.addInitScript(cable);

const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
const setDefinition = async () => {
    const choose = page.getByText('CHOOSE .XDF', { exact: true });
    const connectButton = button(/CONNECT/).first();
    await choose.or(connectButton).first().waitFor({ timeout: 30_000 });
    if (!await choose.isVisible()) return;
    const file = process.env.DEFINITION_FILE;
    if (!file) throw new Error('this build asks for the definition file: pass its path in DEFINITION_FILE');
    await page.locator('input[type=file]').first().setInputFiles(file);
    await connectButton.waitFor({ timeout: 60_000 });
};
const open = async () => {
    await page.goto(`http://localhost:${server.address().port}/?transport=webusb`);
    await button(/同意して続ける/).click();
    await setDefinition();
    await page.waitForTimeout(500);
    await page.keyboard.press('Escape');
};
const connect = async () => { await button(/CONNECT/).first().click(); await button(/^READ$/).waitFor({ timeout: 30_000 }); };
const backups = () => page.evaluate(() => new Promise((done, fail) => {
    const req = indexedDB.open('mss54hp-tuner-backups');
    req.onerror = () => fail(req.error);
    req.onsuccess = () => {
        const db = req.result, store = db.objectStoreNames[0];
        const all = db.transaction(store).objectStore(store).getAll();
        all.onsuccess = () => { db.close(); done(all.result.map(r => ({ at: r.at, vin: r.vin }))); };
    };
}));
const marker = () => page.evaluate(k => localStorage.getItem(k), MARKER);
const whole = () => page.evaluate(() => window.simDme.b64() === window.simDme.healthy());

try {
    console.log('\n[a first READ whose restore is cut short]');
    await open();
    await connect();
    await page.evaluate(() => { window.simDme.cutInRestore = true; });
    await button('READ').click();
    await page.waitForFunction(() => window.simDme.dme.cut, null, { timeout: 120_000 });
    await page.waitForTimeout(3000);
    await shot('1-cut-short');
    const kept = await backups();
    check('the backup from before the erase is stored', kept.length === 1, JSON.stringify(kept));
    check('the note is there', await marker() !== null);
    check('the DME is missing records', !await whole());

    console.log('\n[the tab reopened, the cable back, READ again]');
    await open();
    await connect();
    check('the DME reports its VIN', await page.getByText('TESTTAAAA0001').first().isVisible());
    await shot('2-reconnected');
    await button('READ').click();
    await button(/^(START TUNE|WRITE PATCH-ON)$/).waitFor({ timeout: 120_000 });
    await shot('3-read-at-9600');
    const run = await page.evaluate(() => window.simDme.dme.telegrams.map(t => `${t.kind}@${t.baud}`));
    check('READ finished without another erase', !run.some(k => k.startsWith('erase')));
    check('at 9600', run.every(k => k.endsWith('@9600')));
    check('no backup was taken of what is left', JSON.stringify(await backups()) === JSON.stringify(kept), JSON.stringify(await backups()));

    console.log('\n[FLASH leads to the recovery]');
    check('the screen says to recover from FLASH', await page.getByText('FLASH から復旧してください').isVisible());
    await button(/^FLASH/).click();
    await page.locator('input[name=service-backup]').first().waitFor({ timeout: 60_000 });
    await shot('4-recovery');
    const offered = page.locator('input[name=service-backup]');
    check('one backup is offered, and it is selected', await offered.count() === 1 && await offered.first().isChecked());
    await button(/復旧|書き戻/).last().click();
    // Refused while the tester-present is on the wire, 70 ms of every two seconds. The dialog offers it again.
    await page.waitForTimeout(500);
    if (await page.getByText('Another DME operation').isVisible()) await button(/再試行/).click();
    await page.waitForFunction(() => window.simDme.b64() === window.simDme.healthy(), null, { timeout: 120_000 });
    await page.waitForFunction(k => localStorage.getItem(k) === null, MARKER, { timeout: 60_000 });
    await page.getByText('復旧完了').waitFor({ timeout: 60_000 });
    await shot('5-restored');
    check('the DME holds every byte it had', await whole());
    check('the note is gone', await marker() === null);
} catch (e) {
    check('the walk reached its end', false, e.message);
    await shot('failed');
    console.log(await page.locator('body').innerText().catch(() => ''), said);
} finally {
    await browser.close();
    server.close();
}
console.log(`\nscreen messages:\n${said.map(s => `  - ${s.replace(/\s+/g, ' ')}`).join('\n')}`);
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exitCode = failed ? 1 : 0;
