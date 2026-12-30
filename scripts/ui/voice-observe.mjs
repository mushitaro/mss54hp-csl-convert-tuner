/**
 * An observation run started by voice alone, over the page's own assistant link (tsunagi-m #40).
 *
 *   npm run build:preview && node scripts/ui/voice-observe.mjs [folder for screenshots]
 *
 * A saved session is opened and nothing is touched; then the assistant starts a session in OBSERVE,
 * writes its plan and starts the log, with no press between. The link is the free one, its key put in
 * the tab's storage and its socket answered here, so the calls take the way a relay's take. Needs a
 * browser; see recovery.mjs for how Playwright is found.
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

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
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === '' ? '' : ` — ${detail}`}`);
};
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
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'en-US', serviceWorkers: 'block' });
    await context.addInitScript(() => {
        sessionStorage.setItem('open-link:v1', JSON.stringify({ key: 'a'.repeat(43), since: Date.now(), url: 'ws://relay.test/tab', mcp: 'x' }));
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('dialog', d => void d.accept());
    page.on('pageerror', e => check('no page error', false, e.message));
    let socket = null, n = 0;
    const waiting = new Map();
    await page.routeWebSocket('ws://relay.test/tab', ws => {
        socket = ws;
        ws.onMessage(text => {
            if (text === 'ping') { ws.send('pong'); return; }
            const m = JSON.parse(text);
            if (m.type === 'hello') ws.send(JSON.stringify({ type: 'open', linked: true }));
            if (m.type === 'result') waiting.get(m.id)?.(m);
        });
    });
    /** One call as the relay sends it. */
    const call = async (tool, args = {}) => {
        const id = `c${++n}`;
        const answer = new Promise(done => waiting.set(id, done));
        socket.send(JSON.stringify({ type: 'call', id, tool, args }));
        return Promise.race([answer, new Promise(done => setTimeout(() => done({ ok: false, error: 'no answer in 20 s' }), 20_000))]);
    };
    const button = (label) => page.getByRole('button', { name: label, exact: typeof label === 'string' });
    const shot = async (what) => { if (shots) await page.screenshot({ path: path.join(shots, `voice-${what}.png`) }); };
    const open = async () => {
        await page.goto(url);
        await button(/agree/i).click();
        await page.waitForTimeout(500);
        await page.keyboard.press('Escape');
    };

    console.log('\n[a session with a drive, saved]');
    await open();
    await button(/new session/i).first().click();
    await page.locator('input[type=file][accept=".bin"]').setInputFiles({ name: 'base.bin', mimeType: 'application/octet-stream', buffer: readFileSync(path.join(root, 'public/mock/csl-0401-community-patch-v1.partial.bin')) });
    await page.getByText('Replace BIN').first().waitFor();
    await page.waitForTimeout(1000);
    await page.locator('input[type=file][accept*=csv]').setInputFiles({ name: 'drive.csv', mimeType: 'text/csv', buffer: readFileSync(path.join(root, 'scripts/fixtures/practice-drive.testo.csv')) });
    await button(/^save$/i).first().waitFor();
    await button(/^save$/i).first().click();
    await button(/^saved$/i).first().waitFor();

    console.log('\n[opened, untouched, and the rest by voice]');
    await open();
    await button(/continue/i).first().click();
    await button(/^saved?$/i).first().waitFor();
    await page.waitForTimeout(800);
    await shot('opened');
    const rows = await call('tuner_sessions');
    const seq = rows.result?.sessions?.find(s => s.open)?.seq ?? rows.result?.sessions?.[0]?.seq ?? 1;
    const made = await call('tuner_new_session', { from: seq, mode: 'OBSERVE', confirmed: true });
    check('a new session from the opened one: not refused over "unsaved" work', made.ok && made.result?.started === true && made.result?.mode === 'OBSERVE', JSON.stringify(made).slice(0, 400));
    const plan = await call('tuner_plan', { purpose: 'What moves DAT_00ffd1a2', steps: ['Idle, A/C on and off'], watch: [{ address: 'DAT_00ffd1a2', bytes: 2, every: 2 }] });
    check('its plan is written, and the session is in OBSERVE', plan.ok && plan.result?.mode === 'OBSERVE', JSON.stringify(plan).slice(0, 400));
    await shot('planned');
    // The one press is the simulated car's: on a real one the cable is already connected.
    await page.getByRole('checkbox', { name: 'PRACTICE' }).first().check();
    await call('tuner_connect');
    await button(/^connection/i).first().click().catch(() => {});
    let log = null;
    for (let i = 0; i < 20 && !log?.result?.started; i++) { await page.waitForTimeout(1000); log = await call('tuner_start_log'); }
    check('the log starts by voice', log?.result?.started === true, JSON.stringify(log).slice(0, 400));
    await page.waitForTimeout(4000);
    const status = await call('tuner_status');
    await shot('recording');
    check('and it records the watched address', JSON.stringify(status.result?.observe ?? {}).includes('FFD1A2') || JSON.stringify(status.result?.observe ?? {}).toLowerCase().includes('ffd1a2'), JSON.stringify(status.result?.observe ?? status).slice(0, 400));
    const during = await call('tuner_plan', { purpose: 'Another', steps: ['x'] });
    check('while it records the plan stays as it is', !during.ok && /recording/.test(during.error ?? ''), JSON.stringify(during).slice(0, 200));
} catch (e) {
    check('the walk reached its end', false, e.message);
    for (const p of browser.contexts().flatMap(c => c.pages())) if (shots) await p.screenshot({ path: path.join(shots, 'voice-failed.png') });
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exitCode = failed ? 1 : 0;
