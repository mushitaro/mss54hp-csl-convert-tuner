/**
 * The definition handed to a program on the owner's own computer (functions/api/definitions/handoff.ts).
 *
 * What a wrong answer costs: other people's work goes to someone it was not given to. The gate is
 * the real one, in front of the handler as functions/_middleware.ts puts it; m3 and the database
 * are stand-ins.
 */
import { createHash, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { onRequestGet } from '../functions/api/definitions/handoff.ts';

let fails = 0;
const check = (n, c, d) => { console.log('  ' + (c ? 'PASS' : 'FAIL') + '  ' + n + (c ? '' : ' — ' + (d ?? ''))); if (!c) fails++; };

const ME = 'account-0001', OTHER = 'account-0002';
const graph = '{"v":1}';
const rows = { [ME]: { revision: 3, sha256: createHash('sha256').update(graph).digest('hex'), json_gz: [...gzipSync(graph)] } };
const asked = [];
const RUNS_DB = { prepare: () => ({ bind: (owner) => ({ first: async () => { asked.push(owner); return rows[owner] ?? null; } }) }) };
const env = { RUNS_DB, OWN_DEVICE_ACCOUNTS: ME, M3_CLIENT_SECRET: 's'.repeat(48) };
const HERE = 'https://x/api/definitions/handoff';
const logged = [];
for (const m of ['log', 'warn', 'error', 'info']) {
    const real = console[m].bind(console);
    console[m] = (...a) => { if (!/^ {2}(PASS|FAIL)|^\n/.test(String(a[0]))) logged.push(a.join(' ')); real(...a); };
}

const verifier = randomBytes(32).toString('base64url');
const challengeOf = (v) => createHash('sha256').update(v).digest('base64url');
const browser = (owner, { port = '5000', challenge = challengeOf(verifier), extra = '', e = env, lang = 'ja' } = {}) => onRequestGet({
    request: new Request(`${HERE}?port=${encodeURIComponent(port)}&challenge=${encodeURIComponent(challenge)}${extra}`, { headers: { 'accept-language': lang } }),
    env: e, data: owner ? { owner: { id: owner, label: '#TEST' } } : {},
});
const program = (code, v = verifier, e = env) => onRequestGet({
    request: new Request(HERE, { headers: { 'x-handoff-code': code, ...(v === null ? {} : { 'x-handoff-verifier': v }) } }), env: e, data: {},
});
const linkIn = async (res) => (await res.text()).match(/href="([^"]+)"/)?.[1] ?? '';
const codeFor = async (opts) => new URL(await linkIn(await browser(ME, opts))).searchParams.get('code');

console.log('\n[the browser]');
{
    const res = await browser(ME);
    const link = await linkIn(res.clone());
    check('the named account gets a page to press, not a redirect', res.status === 200 && !res.headers.has('location'));
    check('...whose one link goes to this computer', /^http:\/\/127\.0\.0\.1:5000\/\?code=[A-Za-z0-9_-]+$/.test(link), link);
    check('...that no other page can frame, cache or script', res.headers.get('x-frame-options') === 'DENY'
        && /default-src 'none'.*frame-ancestors 'none'/.test(res.headers.get('content-security-policy'))
        && /no-store/.test(res.headers.get('cache-control')) && res.headers.get('referrer-policy') === 'no-referrer');
    check('...and that does not carry the definition or the account id', !/v":1|account-0001/.test(await res.text()));
    check('it reads in English too', /Hand it over/.test(await (await browser(ME, { lang: 'en-US' })).text()));
    check('an account that is not named: 404', (await browser(OTHER)).status === 404);
    check('with the setting absent, nobody is named', (await browser(ME, { e: { ...env, OWN_DEVICE_ACCOUNTS: undefined } })).status === 404);
    const out = await browser(null);
    const to = decodeURIComponent(out.headers.get('location') ?? '');
    check('nobody signed in: to the sign-in on this host, and back here', out.status === 302 && to.startsWith('/_gate/start?return=/api/definitions/handoff?port=5000&'), to);
    check('...once', (await browser(null, { extra: '&back=1' })).status === 401);
    for (const port of ['80', '65536', '5000@evil.example', '5000/', '', 'x', '5000.5']) {
        check(`port ${JSON.stringify(port)} is refused`, (await browser(ME, { port })).status === 404);
    }
    check('a challenge that is not a SHA-256 is refused', (await browser(ME, { challenge: '"><script>' })).status === 404);
    check('no secret, or a short one: 503', (await browser(ME, { e: { ...env, M3_CLIENT_SECRET: undefined } })).status === 503
        && (await browser(ME, { e: { ...env, M3_CLIENT_SECRET: 'short' } })).status === 503);
}

console.log('\n[the program]');
{
    const code = await codeFor();
    asked.length = 0;
    check('a code with no verifier gets nothing', (await program(code, null)).status === 404);
    check('...nor with another program\'s', (await program(code, randomBytes(32).toString('base64url'))).status === 404);
    const weak = await codeFor({ challenge: challengeOf('1234') });
    check('...nor with a verifier short enough to be found', (await program(weak, '1234')).status === 404);
    let opened = 0;
    for (let i = 0; i < code.length; i++) {
        const c = code.slice(0, i) + (code[i] === 'A' ? 'B' : 'A') + code.slice(i + 1);
        // The last character's spare bits are not part of the bytes; those spell the same code.
        if (Buffer.from(c, 'base64url').equals(Buffer.from(code, 'base64url'))) continue;
        if ((await program(c)).status !== 404) opened++;
    }
    check('a code changed in any one character gets nothing', opened === 0, `${opened} opened`);
    check('an empty, short, broken or huge code gets nothing', (await Promise.all(['', 'AAAA', '%%%', 'A'.repeat(100_000)].map(c => program(c)))).every(r => r.status === 404));
    const elsewhere = await codeFor({ e: { ...env, M3_CLIENT_SECRET: 't'.repeat(48) } });
    check('a code sealed under another secret gets nothing', (await program(elsewhere)).status === 404);
    check('none of these reached the database', asked.length === 0);
    check('an account taken off the list since gets nothing', (await program(code, verifier, { ...env, OWN_DEVICE_ACCOUNTS: OTHER })).status === 404);

    const real = Date.now;
    Date.now = () => real() + 119_000;
    check('it is good for two minutes', (await program(code)).status === 200);
    Date.now = () => real() + 121_000;
    check('...and not after', (await program(code)).status === 404);
    Date.now = real;

    const res = await program(code);
    const body = await res.json();
    check('the right code and verifier get this account\'s graph', body.sha256 === rows[ME].sha256 && body.revision === 3 && asked.every(o => o === ME));
    check('...not to be cached', /no-store/.test(res.headers.get('cache-control')));
    check('nothing was written to the log', logged.length === 0, logged[0]);
}

console.log('\n[behind the gate]');
{
    const [gate] = (await import('../functions/_middleware.ts')).onRequest;
    const through = async (init) => {
        const data = {};
        const ctx = { request: new Request('https://mss54hp-csl-convert-tuner-preview.pages.dev/api/definitions/handoff', init), env: { ...env, GATE_MODE: 'open' }, data };
        ctx.next = () => onRequestGet(ctx);
        return gate(ctx);
    };
    const headers = { 'x-handoff-code': await codeFor(), 'x-handoff-verifier': verifier };
    check('the program is answered without a cookie', (await through({ headers })).status === 200);
    const preflight = await through({ method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'GET', 'access-control-request-headers': 'x-handoff-code' } }).catch(() => null);
    check('another site\'s page is given no permission to read it', !preflight?.headers.has('access-control-allow-origin'));
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
