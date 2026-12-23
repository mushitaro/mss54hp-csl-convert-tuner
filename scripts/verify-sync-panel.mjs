/**
 * The SYNC panel can be READ to its end, on the screen where it matters most: a device with no
 * sessions yet.
 *
 * 2026-12-16: with an empty session list SYNC stands in the middle of the pane, and the panel hung
 * from it ran off the bottom of the window with the store's list below the edge. Scrolling the panel
 * to its end did not bring the list up — its own last lines were off-screen too — so a machine that
 * wanted its sessions back had no way to ask for them.
 *
 * Drives a real Chrome over the DevTools Protocol against a finished ACW build. The gate and the store
 * are answered here (signed in, three sessions); nothing leaves this machine.
 *
 *   npm run build:preview && npm run verify:sync-panel        [-- <out dir> <screenshot dir>]
 */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

const OUT = process.argv[2] ?? 'out';
const SHOTS = process.argv[3] ?? null;
const CHROME = process.env.CHROME ?? [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
].find(existsSync);

let fails = 0;
const check = (n, c, d) => { console.log('  ' + (c ? 'PASS' : 'FAIL') + '  ' + n + (c ? '' : ' — ' + (d ?? ''))); if (!c) fails++; };
const wait = (ms) => new Promise(r => setTimeout(r, ms));

const ROW = (n) => ({
    id: `0000000${n}-0000-4000-8000-000000000000`, synced_at: 1792000000000 + n, label: `Stored #${n}`,
    created_at: 1792000000000, status: 'draft', vin: null, point_count: 100 * n, has_tune: 1, has_rf: 1,
    has_egt: 0, app_build: 'x', session_bytes: 1000, log_bytes: 1000, binaries_bytes: 1000,
});
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const json = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (path === '/_gate/status') return json({ state: 'active', label: '#TEST' });
    if (path === '/api/sessions') return json({ sessions: [ROW(1), ROW(2), ROW(3)] });
    const file = join(OUT, path.endsWith('/') ? path + 'index.html' : path);
    if (!existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const profile = mkdtempSync(join(tmpdir(), 'sync-panel-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--lang=ja', 'about:blank'], { stdio: 'ignore' });
try {
    const portFile = join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await wait(100);
    const port = readFileSync(portFile, 'utf8').split('\n')[0];
    const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise(r => { ws.onopen = r; });
    let seq = 0; const open = new Map();
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { open.get(d.id)?.(d); open.delete(d.id); } };
    const send = (method, params = {}) => new Promise(r => { const id = ++seq; open.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
    const js = async (expression) => {
        const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? 'evaluate failed');
        return r.result.result.value;
    };
    await send('Page.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `
        localStorage.setItem('e46m3csl:disclaimer-ack','1'); localStorage.setItem('e46m3csl:guide-seen','1');
        localStorage.setItem('preview-notice:v3','x'); localStorage.setItem('owner-sync:account','#TEST');` });

    // The operator's window (about 855 wide in CSS pixels is narrow; theirs was a desk), a short
    // laptop, and the smallest wide layout.
    for (const [w, h] of [[1500, 900], [1440, 900], [1280, 640], [900, 600]]) {
        console.log(`\n${w} × ${h}, no session on this device`);
        await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
        await send('Page.navigate', { url: origin + '/' });
        let pressed = false;
        for (let i = 0; i < 100 && !pressed; i++) {
            await wait(100);
            pressed = await js(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.title === 'SESSION SYNC' && b.getClientRects().length); if (!b) return false; b.click(); return true; })()`);
        }
        check('SYNC is there to press', pressed);
        if (!pressed) continue;
        await wait(700);
        // Can a point inside this element be seen AND hit? Off-screen, clipped, and covered all fail.
        const helpers = `
            const head = [...document.querySelectorAll('span')].find(s => s.textContent === 'SESSION SYNC');
            const panel = head.parentElement.parentElement; const body = panel.children[1];
            const hit = (el) => { if (!el) return 'absent'; const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
                const at = document.elementFromPoint(x, y); return at && (el === at || el.contains(at)) ? 'ok' : 'at y=' + Math.round(y) + ' of ' + innerHeight; };
            const row = () => [...body.querySelectorAll('button')].find(b => /取り込む|Restore|Bring/i.test(b.textContent));`;
        const box = await js(`(() => { ${helpers} const r = panel.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; })()`);
        check('the whole panel is inside the window', box.top >= 0 && box.left >= 0 && box.bottom <= h && box.right <= w, JSON.stringify(box));
        const first = await js(`(() => { ${helpers} return hit(row()); })()`);
        check('a stored session can be brought in without scrolling or asking for the list', first === 'ok', first);
        // 2026-12-17: at 320 wide, 取り込む stood as a column of single characters even on a
        // 1500-wide desk. Each row's actions read on one line: a text box no taller than one line.
        const wrapped = await js(`(() => { ${helpers}
            const acts = [...body.querySelectorAll('tbody button')];
            if (!acts.length) return 'no row actions';
            const bad = acts.filter(b => { const lh = parseFloat(getComputedStyle(b).lineHeight) || parseFloat(getComputedStyle(b).fontSize) * 1.5;
                const rg = document.createRange(); rg.selectNodeContents(b); const lines = new Set([...rg.getClientRects()].map(r => Math.round(r.top)));
                return lines.size > 1 || b.getBoundingClientRect().height > lh * 1.5; });
            return bad.length ? bad.map(b => JSON.stringify(b.textContent) + ' ' + Math.round(b.getBoundingClientRect().height) + 'px').join(', ') : 'ok'; })()`);
        check('every row action (取り込む, 削除) reads on one line', wrapped === 'ok', wrapped);
        const end = await js(`(async () => { ${helpers} body.scrollTop = body.scrollHeight; await new Promise(r => setTimeout(r, 100)); return hit(body.lastElementChild.querySelector('button') ?? body.lastElementChild); })()`);
        check('scrolled to its end, the last section is on screen', end === 'ok', end);
        if (SHOTS) {
            await js(`(() => { ${helpers} body.scrollTop = 0; })()`);
            const s = await send('Page.captureScreenshot', { format: 'png' });
            writeFileSync(join(SHOTS, `sync-${w}x${h}.png`), Buffer.from(s.result.data, 'base64'));
        }
    }
    ws.close();
} finally {
    const gone = new Promise(r => chrome.once('exit', r));
    chrome.kill();
    await gone; await wait(300);
    server.close(); server.closeAllConnections?.();
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* Windows may hold it a moment longer */ }
}
console.log(fails ? `\nverify:sync-panel: ${fails} FAILED` : '\nverify:sync-panel: all checks pass');
process.exit(fails ? 1 : 0);
