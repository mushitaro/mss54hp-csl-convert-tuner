/**
 * The session bar holds at the narrowest desk: every control in it whole, nothing over anything else.
 *
 * 2026-12-17: at 900 wide the bar is 555px and its three actions take half of it. The name shrank to
 * "S…", the DME badge "VIN …0001" broke into a stack of three lines, the log's name went to nothing;
 * held to one line, the badge then ran over TESTO CSV. This walks a PRACTICE session (no cable) to the
 * two states the bar has — a BASE read and no log, then a log — and measures the bar in each.
 *
 * Drives a real Chrome over the DevTools Protocol against a finished ACW build. Nothing leaves this
 * machine: the gate is answered here, the DME is the app's own PRACTICE.
 *
 *   npm run build:preview && npm run verify:session-bar        [-- <out dir> <screenshot dir>]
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

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const json = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    // Signed in, so the bar carries SYNC as well: its widest state. The store answers empty.
    if (path === '/_gate/status') return json({ state: 'active', label: '#TEST' });
    if (path.startsWith('/api/')) return json({ sessions: [], diagnostics: [] });
    const file = join(OUT, path.endsWith('/') ? path + 'index.html' : path);
    if (!existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const profile = mkdtempSync(join(tmpdir(), 'session-bar-'));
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
    /** Presses the visible button or label whose text (or title) matches, waiting up to `ms` for it. */
    const press = async (re, ms = 8000) => {
        for (let i = 0; i < ms / 100; i++) {
            const ok = await js(`(() => { const b = [...document.querySelectorAll('button,label')].find(b => b.getClientRects().length && ${re}.test(b.textContent.trim() || b.title)); if (!b || b.disabled) return false; b.click(); return true; })()`);
            if (ok) return true;
            await wait(100);
        }
        return false;
    };
    await send('Page.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.confirm = () => true; window.alert = () => {};
        localStorage.setItem('e46m3csl:disclaimer-ack','1'); localStorage.setItem('e46m3csl:guide-seen','1');
        localStorage.setItem('preview-notice:v2','x'); localStorage.setItem('owner-sync:account','#TEST');` });
    await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 700, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: origin + '/' });
    await wait(2000);

    const walked = await press('/^New Session$/i') && (await wait(400), await press('/^PRACTICE$/i'))
        && (await wait(300), await press('/CONNECTION/')) && (await wait(2000), await press('/^READ$/'));
    check('a PRACTICE session reads its BASE', walked);
    if (!walked) throw new Error('could not reach a session');

    // Every child of the bar: inside the bar, one line, not over the next one, and a control never
    // cut. Text that may give way (truncate) is allowed its ellipsis; a control is not.
    const measure = `(() => {
        const bar = [...document.querySelectorAll('div')].find(d => typeof d.className === 'string' && d.className.includes('h-[26px]') && d.getClientRects().length);
        if (!bar) return { error: 'no session bar' };
        const br = bar.getBoundingClientRect(); const bad = [];
        // What is not seen is not measured: TESTO CSV lays an invisible drop zone over itself.
        const seen = (e) => { for (let x = e; x && x !== bar; x = x.parentElement) if (getComputedStyle(x).opacity === '0') return false; return true; };
        const leaves = [...bar.querySelectorAll('*')].filter(e => e.getClientRects().length && e.getBoundingClientRect().width > 0
            && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && seen(e));
        for (const e of leaves) {
            const r = e.getBoundingClientRect(); const t = e.textContent.trim();
            if (r.left < br.left - 0.5 || r.right > br.right + 0.5) bad.push(t + ': outside the bar');
            if (r.height > 18) bad.push(t + ': ' + Math.round(r.height) + 'px tall, more than one line');
            const control = e.closest('button, label, [class*="cursor-pointer"]');
            if (control && bar.contains(control) && e.scrollWidth > e.clientWidth + 1) bad.push(t + ': control cut');
        }
        for (const c of [...bar.querySelectorAll('button')].filter(b => b.getClientRects().length)) {
            const r = c.getBoundingClientRect();
            if (r.left < br.left - 0.5 || r.right > br.right - 15.5) bad.push((c.textContent.trim() || c.title) + ': button not whole inside the padding');
        }
        const kids = [...bar.children].filter(k => k.getClientRects().length && k.getBoundingClientRect().width > 0);
        for (let i = 1; i < kids.length; i++) {
            const a = kids[i - 1].getBoundingClientRect(), b = kids[i].getBoundingClientRect();
            if (b.left < a.right - 0.5) bad.push(JSON.stringify(kids[i - 1].textContent.trim()) + ' runs over ' + JSON.stringify(kids[i].textContent.trim()));
        }
        const name = bar.children[0].getBoundingClientRect().width;
        if (name < 47.5) bad.push('the session name is ' + Math.round(name) + 'px');
        return { bad, overflow: bar.scrollWidth - bar.clientWidth };
    })()`;

    const report = async (label, shot) => {
        await press('/^LAMBDA FEEDBACK$/');
        await wait(800);
        const m = await js(measure);
        console.log(`\n900 × 700, ${label}`);
        check('the bar is there', !m.error, m.error);
        if (m.error) return;
        check('nothing pushed past the bar\'s end', m.overflow <= 0, m.overflow + 'px');
        check('every word whole or ellipsised, every control whole, nothing over its neighbour', m.bad.length === 0, m.bad.join('; '));
        if (SHOTS) {
            const s = await send('Page.captureScreenshot', { format: 'png' });
            writeFileSync(join(SHOTS, `session-bar-900-${shot}.png`), Buffer.from(s.result.data, 'base64'));
        }
    };
    await wait(4000);
    await report('a BASE from the DME and no log (TESTO CSV offered)', 'base');

    const logged = await press('/START TUNE/') && (await wait(5000), await press('/^STOP$/i'));
    check('a PRACTICE log run records', logged);
    await wait(1500);
    if (logged) await report('a BASE and a log', 'log');
    ws.close();
} finally {
    const gone = new Promise(r => chrome.once('exit', r));
    chrome.kill();
    await gone; await wait(300);
    server.close(); server.closeAllConnections?.();
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* Windows may hold it a moment longer */ }
}
console.log(fails ? `\nverify:session-bar: ${fails} FAILED` : '\nverify:session-bar: all checks pass');
process.exit(fails ? 1 : 0);
