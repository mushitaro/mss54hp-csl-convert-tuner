/**
 * The reads of the DME link (src/lib/dme-link/dmeReader.ts) on a simulated wire: what goes out, what is
 * asked again, and what the app is told when it fails. The simulation answers; it is no evidence about a car.
 *
 *     npm run verify:dme-reader
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { outputFiles: [bundle] } = await build({
    stdin: { contents: `export * from '@/lib/dme-link/dmeReader'; export * from '@/lib/dme-link/ds2'; export { isCancelledCause } from '@/lib/dme-link/types';`, resolveDir: root, loader: 'ts' },
    alias: { '@': path.join(root, 'src') }, bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'warning',
});
const {
    DmeReader, TRIES, readsOnly, wasDeclined, isCancelledCause, buildDs2Frame, calculateLoginKey, buildKeyPayload, buildSeedRequestPayload,
} = await import(`data:text/javascript;base64,${Buffer.from(bundle.contents).toString('base64')}`);

let fails = 0;
const check = (name, ok, detail = '') => {
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` — ${detail}`}`);
    if (!ok) fails++;
};
const failure = (promise) => promise.then(() => null, (e) => e);
const hex = (b) => Buffer.from(b).toString('hex');

/** A wire that gives back what is sent, with a DME on it. `tamper` may change the echo or the answer. */
class Wire {
    deliveryMs = 2;
    sent = [];
    unlocked = false;
    tamper = null;
    queue = [];
    waiting = null;
    error = null;
    purge() { this.queue = []; }
    bufferedLength() { return this.queue.length; }
    hasReadError() { return this.error !== null; }
    peekReadError() { return this.error; }
    async recoverRead() { this.error = null; this.queue = []; }
    reopenIsInPlace() { return true; }
    async write(bytes) {
        this.sent.push(Uint8Array.from(bytes));
        const reply = { echo: Uint8Array.from(bytes), answer: this.answer(bytes) };
        this.tamper?.(bytes, reply);
        this.arrive(reply.echo);
        if (reply.answer) setTimeout(() => this.arrive(reply.answer), reply.afterMs ?? 1);
    }
    arrive(bytes) {
        this.queue.push(...bytes);
        this.waiting?.();
    }
    readExact(count, timeoutMs) {
        return new Promise((resolve, reject) => {
            const done = (finish) => { clearTimeout(timer); this.waiting = null; finish(); };
            const timer = setTimeout(() => done(() => reject(new Error(`Timed out waiting for ${count} byte(s)`))), timeoutMs);
            this.waiting = () => { if (this.queue.length >= count) done(() => resolve(Uint8Array.from(this.queue.splice(0, count)))); };
            this.waiting();
        });
    }
    answer(t) {
        const [, , command, ...rest] = t;
        const data = rest.slice(0, -1);
        const frame = (status, payload = []) => buildDs2Frame(0x12, status, Uint8Array.from(payload));
        if (command === 0x90 && data[0] === 0x42) {
            if (this.unlocked) return frame(0xA0, [0]);
            return (this.seed = frame(0xA0, Array.from({ length: 42 }, (_, i) => (i * 13 + 3) & 0xFF)));
        }
        if (command === 0x90) {
            this.unlocked = hex(Uint8Array.from(data)) === hex(buildKeyPayload(calculateLoginKey(5, this.seed)));
            return frame(this.unlocked ? 0xA0 : 0xB0);
        }
        if (command === 0x06) return frame(0xA0, Array.from({ length: data[4] }, (_, i) => (data[3] + i) & 0xFF));
        if (command === 0x0B) return frame(0xA0, [data[0], 1, 2, 3]);
        return frame(0xA0);
    }
    commands() { return this.sent.map((t) => t[2]); }
}
const newTiming = () => ({ log: [], exchangeStart() { this.log.push('start'); }, label(l) { this.log.push(l); }, echoComplete() { this.log.push('echo'); }, exchangeEnd() { this.log.push('end'); }, retry() { this.log.push('retry'); } });
function bench() {
    const wire = new Wire();
    const timing = newTiming();
    return { wire, timing, reader: new DmeReader(wire, timing, () => {}) };
}

const cases = [
    async () => {
        const { wire, timing, reader } = bench();
        await reader.login();
        check('the login telegrams are the ones the car has accepted',
            hex(wire.sent[0]) === hex(buildDs2Frame(0x12, 0x90, buildSeedRequestPayload(5)))
            && hex(wire.sent[1]) === hex(buildDs2Frame(0x12, 0x90, buildKeyPayload(calculateLoginKey(5, wire.seed)))) && wire.unlocked);
        const bytes = await reader.memory(0, 0x1234, 122, TRIES.image);
        check('memory comes back as it was asked for', bytes.length === 122 && bytes[0] === 0x34);
        check('the telegram on the wire', hex(wire.sent.at(-1).slice(0, 8)) === '120906000012347a', hex(wire.sent.at(-1)));
        check('a block comes without its status', hex(await reader.block(3, 'Block', TRIES.sample)) === '03010203');
        check('every exchange is timed and named', timing.log.slice(-4).join() === 'start,block3,echo,end', timing.log.slice(-4).join());
        const text = '21132300ABCD'.padEnd(57, ' ') + '7837112'.padEnd(13, ' ');
        wire.tamper = (_, reply) => { reply.answer = buildDs2Frame(0x12, 0xA0, new TextEncoder().encode(text)); };
        const program = await reader.programReference({ programReference: { number: 19, address: 0x4000 } });
        check('the software number is the seven characters this app has always shown', program.bmwProgramVersion.text === '7837112', program.bmwProgramVersion.text);
        wire.tamper = null;
        const before = wire.sent.length;
        await reader.login();
        check('a second login asks again, and ends no diagnosis', wire.sent[before][2] === 0x90 && !wire.commands().includes(0x9F));
        await reader.endDiagnosis();
        await reader.block(3, 'Block', 1);
        check('after the end of the diagnosis the next read logs in first', wire.commands().slice(-3).join() === [0x9F, 0x90, 0x0B].join(), wire.commands().slice(-3).join());
    },
    async () => {
        const refused = Array.from({ length: 256 }, (_, c) => c).filter((c) => readsOnly(null, Uint8Array.of(c)) === 'read');
        check('only seven commands may be sent', refused.join() === [0x06, 0x0A, 0x0B, 0x0D, 0x90, 0x9E, 0x9F].join(), refused.join());
    },
    async () => {
        const { wire, timing, reader } = bench();
        await reader.login();
        let n = 0;
        wire.tamper = (_, reply) => { if (n++ === 0) reply.answer[5] ^= 0x10; };
        const from = performance.now();
        const bytes = await reader.memory(0, 0, 122, TRIES.sample);
        check('a damaged answer is asked again, and at once', bytes[2] === 2 && n === 2 && performance.now() - from < 500 && timing.log.includes('retry'), `${n} sent, ${performance.now() - from} ms`);
        n = 0;
        wire.tamper = (_, reply) => { n++; reply.echo[3] = 0; };
        const e = await failure(reader.memory(0x05, 0, 1, 1));
        check('a damaged echo is analysed, for the check of the cable the dialog offers', /unexpected K-line echo/.test(e?.message) && typeof e.cause?.kind === 'string', e?.message);
    },
    async () => {
        const { wire, reader } = bench();
        await reader.login();
        wire.tamper = (_, reply) => { reply.answer = buildDs2Frame(0x12, 0xB0, new Uint8Array(0)); };
        const before = wire.sent.length;
        const e = await failure(reader.memory(1, 0, 16, TRIES.image));
        check('a refusal is said with its status, and not asked again', /rejected by DME \(status 0xb0\)/.test(e?.message) && wasDeclined(e) && wire.sent.length === before + 1, e?.message);
    },
    async () => {
        const { wire, reader } = bench();
        await reader.login();
        const before = wire.sent.length;
        const e = await failure(reader.memory(0, 0, 122, TRIES.image, AbortSignal.abort()));
        check('a cancelled read is told apart from a failed one', isCancelledCause(e?.cause) && wire.sent.length === before, e?.message);
    },
    async () => {
        const { wire, reader } = bench();
        wire.tamper = (t, reply) => { if (t[2] === 0x90 && t[3] !== 0x42) reply.answer = buildDs2Frame(0x12, 0xB0, new Uint8Array(0)); };
        const e = await failure(reader.memory(1, 0, 16, 1));
        check('a refused login is not taken for a refused address', /^Login rejected/.test(e?.message) && !wasDeclined(e), e?.message);
        check('and the read behind it was never sent', !wire.commands().includes(0x06));
    },
    async () => {
        const { wire, reader } = bench();
        await reader.login();
        const stop = new AbortController();
        wire.tamper = (_, reply) => { stop.abort(); reply.answer = null; };
        const before = wire.sent.length;
        const e = await failure(reader.memory(0, 0, 122, TRIES.image, stop.signal));
        const next = await failure(reader.memory(0, 0, 122, TRIES.image, stop.signal));
        check('Cancel Read stops the repeats', e !== null && next?.message === 'Read cancelled' && wire.sent.length === before + 1, `${e?.message} / ${next?.message}`);
    },
    async () => {
        const { wire, reader } = bench();
        await reader.login();
        let first = true;
        // Later than BMW's 500 ms, within the 2000 ms this app has always waited.
        wire.tamper = (_, reply) => { if (first) reply.afterMs = 1200; first = false; };
        const before = wire.sent.length;
        const bytes = await reader.block(4, 'Block', 1);
        check('an answer after 1.2 s is still the answer', bytes[0] === 4 && wire.sent.length === before + 1);
    },
    async () => {
        const { wire, reader } = bench();
        await reader.login();
        let n = 0;
        wire.tamper = (_, reply) => { if (n++ < 3) reply.answer = buildDs2Frame(0x12, 0xA1, new Uint8Array(0)); };
        check('a DME that says it is working is asked until it has the answer', (await reader.block(0x91, 'Adaptations', TRIES.single))[0] === 0x91 && n === 4, `${n}`);
    },
];
// Each on its own wire, so the waits run side by side.
await Promise.all(cases.map((run) => run()));
console.log(fails ? `\n${fails} FAILED` : '\nAll passed.');
process.exit(fails ? 1 : 0);
