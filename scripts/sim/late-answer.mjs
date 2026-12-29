/**
 * What the link takes for an answer when the DME answers late.
 *
 *     npm run verify:late-answer                this tree; fails if a wrong value is ever handed on
 *     npm run verify:late-answer -- <tree>      another source tree: its counts only
 *
 * A DS2 answer does not say which question it belongs to. So an answer that comes after the link has stopped
 * waiting can be taken for the answer to the next question. Here one answer is late by 50 ms to 8 s, in the
 * middle of a log, of a READ, of a write's read-back and of the writing itself, and every answer the link accepts is
 * compared with what the DME would say to that very question.
 *
 * Two kinds of DME, because nobody has seen which one the real one is: `queue` keeps the questions that
 * arrive while it is busy and answers them in turn, `drop` does not hear them. Nothing here shows that a
 * real DME is ever this late.
 */
import { build } from 'esbuild';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { SimDme, healthyPair, virtualTime } from './sim-dme.mjs';
import { buildDs2Frame, Ds2Control, Ds2Status, Mss54HpDataTuneLayout } from '../../src/ported/ds2-tool/ds2.ts';
import { computeNonErasedSpans } from '../../src/lib/dme-link/fastEntry.ts';

const tree = resolve(process.argv[2] ?? '.');
const { outputFiles } = await build({
    stdin: {
        contents: "export { WebSerialDmeLink } from './webSerialDmeLink'; export { BufferedByteTransport } from './bufferedByteTransport';",
        resolveDir: `${tree}/src/lib/dme-link`, loader: 'ts',
    },
    bundle: true, format: 'esm', write: false, alias: { '@': `${tree}/src` },
});
const file = `${mkdtempSync(`${tmpdir()}/late-answer-`)}/link.mjs`;
writeFileSync(file, outputFiles[0].text);
virtualTime();
const { WebSerialDmeLink, BufferedByteTransport } = await import(pathToFileURL(file).href);

const byteMs = (baud) => 11_000 / baud;
const THINK_MS = 40;
const { slave, master } = Mss54HpDataTuneLayout;
const DATA = [slave.address, master.address];
/** Different everywhere, so that bytes from the wrong address always show. */
const pattern = (salt) => {
    const out = new Uint8Array(65536);
    let x = salt;
    for (let i = 0; i < out.length; i++) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; out[i] = x >>> 16; }
    return out;
};
const OLD = pattern(7), NEW = pattern(99);

/** The DME itself: the simulated one, with a tune in it that can be erased and written. */
class Car extends SimDme {
    data = [OLD.slice(0, 32768), OLD.slice(32768)];
    /** The address of a telegram that is acknowledged and not programmed. */
    ignored = null;
    sector(a) {
        const i = DATA.findIndex(base => a >= base && a < base + 32768);
        return i < 0 ? super.sector(a) : [this.data[i], a - DATA[i]];
    }
    byteAt(a) {
        const s = this.sector(a);
        return s ? s[0][s[1]] : (Math.imul(a, 2654435761) >>> 13) & 0xFF;
    }
    answer(control, p, address) {
        const ok = (x) => buildDs2Frame(0x12, Ds2Status.ACKNOWLEDGE, Uint8Array.from(x));
        if (control === Ds2Control.READ_IO_STATUS) {
            return ok(Array.from({ length: { 3: 35, 19: 90, 83: 52 }[p[0]] ?? 120 }, (_, i) => (i * 11 + p[0]) & 127));
        }
        if (control === Ds2Control.WRITE_MEMORY && p[0] === 6 && address >= 0xA00000) {
            for (const d of this.data) d.fill(0xFF);
            this.erased = this.session = true;
            return ok([...p.subarray(0, 4), 0, 1]);
        }
        if (control === Ds2Control.WRITE_MEMORY && (p[0] === 14 || p[0] === 15)) return ok([...p.subarray(0, 4), 0, 1]);
        if (control === Ds2Control.WRITE_MEMORY && p[0] === 2 && address === this.ignored) {
            const next = address + p.length - 5;
            return ok([2, (next >> 16) & 255, (next >> 8) & 255, next & 255, p.length - 5, 1]);
        }
        return super.answer(control, p, address);
    }
}

/** The wire: an echo, the thinking, the answer, each byte at its time. One answer comes late. */
class Wire extends BufferedByteTransport {
    busyUntil = 0;
    sent = 0;
    hostBaud = 9600;
    /** Every how many answers one is late, or which one. */
    late = null;
    constructor(car, busy) { super(); this.car = car; this.busy = busy; }
    async open() { this.hostBaud = 9600; this.clearBuffer(); }
    async close() { }
    async reopen(baud) { this.hostBaud = baud; this.clearBuffer(); }
    async reopenGranted() { this.car.dmeBaud = 9600; await this.open(); return true; }
    reopenIsInPlace() { return true; }
    async recoverRead() { this.pumpError = null; this.clearBuffer(); }
    deliver(bytes, from, baud) {
        // As a cable hands them over: in pieces, not byte by byte.
        for (let i = 0; i < bytes.length; i += 30) {
            const piece = Uint8Array.from(bytes.slice(i, i + 30));
            setTimeout(() => { if (this.hostBaud === baud) this.receive(piece); }, from + (i + piece.length) * byteMs(baud) - performance.now());
        }
    }
    async write(bytes) {
        const now = performance.now(), baud = this.hostBaud, { car } = this;
        const n = this.sent++;
        const heard = now + bytes.length * byteMs(baud);
        this.deliver(bytes, now, baud);
        if (baud !== car.dmeBaud) return;
        if (heard < this.busyUntil && this.busy === 'drop') return;
        const lateBy = this.late?.(n, bytes) ?? 0;
        const start = Math.max(heard, this.busyUntil) + THINK_MS + lateBy;
        const p = bytes.subarray(3, bytes.length - 1);
        const address = p.length >= 4 ? (p[1] << 16) | (p[2] << 8) | p[3] : null;
        const reply = car.answer(bytes[2], p, address);
        this.busyUntil = start + reply.length * byteMs(baud);
        this.deliver(reply, start, baud);
    }
}

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Counts the answers the link accepted for a question they do not belong to. */
function watch(link, car, tally) {
    const real = link.exchange;
    link.exchange = async function (control, payload, timeout) {
        const frame = await real.call(this, control, payload, timeout);
        if (control === Ds2Control.READ_MEMORY || control === Ds2Control.READ_IO_STATUS) {
            const address = payload.length >= 4 ? (payload[1] << 16) | (payload[2] << 8) | payload[3] : null;
            const right = car.answer(control, payload, address);
            const wrong = !same(frame.payload, right.slice(3, right.length - 1));
            tally.accepted++;
            if (wrong) tally.wrong++;
        }
        return frame;
    };
}

async function connected(busy) {
    const car = new Car(healthyPair('TESTVIN000001', { records: 2 }));
    const wire = new Wire(car, busy);
    const link = new WebSerialDmeLink({ transport: wire });
    await link.connect();
    const tally = { accepted: 0, wrong: 0 };
    watch(link, car, tally);
    return { car, wire, link, tally };
}
/** The n-th telegram from now that `which` says yes to is late. */
const oneLate = (wire, n, by, which = () => true) => {
    let k = 0;
    wire.late = (_, bytes) => (which(bytes) && k++ === n ? by : 0);
};
const settled = (promise) => promise.then(value => ({ value }), error => ({ error }));
const kindIs = (control, segment) => (b) => b[2] === control && (segment === undefined || b[3] === segment);

const DELAYS = Array.from({ length: 160 }, (_, i) => (i + 1) * 50);
const rows = {}, wrongs = [];
const line = (name) => (rows[name] ??= { runs: 0, 'finished': 0, 'stopped with an error': 0, 'WRONG and not said': 0 });

for (const busy of ['queue', 'drop']) {
    for (const by of DELAYS) {
        // The log: ninety samples with one late answer, at a sample that reads every lane.
        {
            const { wire, link, tally } = await connected(busy);
            await link.pollLiveMeasurement();
            oneLate(wire, by / 50 % 7, by);
            let failed = 0;
            for (let i = 0; i < 40; i++) if ((await settled(link.pollLiveMeasurement())).error) failed++;
            const r = line(`log of 40 samples, ${busy}`);
            r.runs++; r.finished += failed ? 0 : 1; r['stopped with an error'] += failed ? 1 : 0;
            r['WRONG and not said'] += tally.wrong ? 1 : 0;
            r['wrong answers used'] = (r['wrong answers used'] ?? 0) + tally.wrong;
        }
        // READ.
        {
            const { wire, link, tally } = await connected(busy);
            oneLate(wire, [0, 1, 100, 537][by / 50 % 4], by, kindIs(Ds2Control.READ_MEMORY));
            const { value } = await settled(link.readPartialBin());
            const bad = value && !same(new Uint8Array(value), OLD);
            const r = line(`READ, ${busy}`);
            r.runs++; r[value ? 'finished' : 'stopped with an error']++;
            if (bad) r['WRONG and not said']++;
            r['wrong answers used'] = (r['wrong answers used'] ?? 0) + tally.wrong;
        }
    }
    // A write: the acknowledgements wait up to 15 s, so they are made later than that. `ignored` is a DME that
    // says yes and programs nothing at one address: the check after the write has to see it.
    for (const mode of ['full', 'quick']) for (const ignored of [false, true]) {
        const what = { 'read-back late': [kindIs(Ds2Control.READ_MEMORY), DELAYS.filter(d => d % 200 === 0)],
            'acknowledgement late': [kindIs(Ds2Control.WRITE_MEMORY, 2), Array.from({ length: 40 }, (_, i) => 13_000 + i * 250)],
            'finish late': [kindIs(Ds2Control.WRITE_MEMORY, 15), Array.from({ length: 20 }, (_, i) => 13_000 + i * 500)] };
        for (const [name, [which, delays]] of Object.entries(what)) for (const [i, by] of delays.entries()) {
            const { car, wire, link, tally } = await connected(busy);
            const at = [0, 3, 200, 536][i % 4];
            if (ignored) car.ignored = slave.address + 122 * 5;
            oneLate(wire, name === 'finish late' || mode === 'quick' && name === 'read-back late' ? 0 : at, by, which);
            const { value } = await settled(link.writePartialBin(NEW.slice().buffer, {
                verifyMode: mode, spotCheck: [{ offset: 122 * 5, length: 32 }, { offset: 40000, length: 32 }],
            }));
            const holds = same(car.data[0], NEW.subarray(0, 32768)) && same(car.data[1], NEW.subarray(32768));
            const r = line(`write (${mode}), ${name}${ignored ? ', one block not programmed' : ''}, ${busy}`);
            r.runs++; r[value ? 'finished' : 'stopped with an error']++;
            if (value && !holds) r['WRONG and not said']++;
            r['wrong answers used'] = (r['wrong answers used'] ?? 0) + tally.wrong;
            if (process.env.SHOW && !value && holds) wrongs.push(`${name} ${mode} ${busy} ${by}`);
        }
    }
}
// Always late, and late again and again.
for (const busy of ['queue', 'drop']) for (const every of [1, 7, 50]) for (const by of [500, 1900, 2100, 2600, 3300, 4500, 6500]) {
    const { wire, link, tally } = await connected(busy);
    wire.late = (n) => (n % every === 0 ? by : 0);
    for (let i = 0; i < 40; i++) await settled(link.pollLiveMeasurement());
    wire.late = null;
    const { value } = await settled(link.readPartialBin());
    const r = line(`late every ${every} answers, then READ, ${busy}`);
    r.runs++; r[value ? 'finished' : 'stopped with an error']++;
    if (tally.wrong || (value && !same(new Uint8Array(value), OLD))) r['WRONG and not said']++;
    r['wrong answers used'] = (r['wrong answers used'] ?? 0) + tally.wrong;
}
// The adaptations: two blocks of one length, shown side by side.
for (const busy of ['queue', 'drop']) for (const by of DELAYS) {
    const { wire, link, tally } = await connected(busy);
    oneLate(wire, by / 50 % 2, by, kindIs(Ds2Control.READ_IO_STATUS));
    const { value } = await settled(link.readAdaptations());
    await settled(link.readAdaptations());
    const r = line(`adaptations, twice, ${busy}`);
    r.runs++; r[value ? 'finished' : 'stopped with an error']++;
    if (tally.wrong) r['WRONG and not said']++;
    r['wrong answers used'] = (r['wrong answers used'] ?? 0) + tally.wrong;
}
// FAST READ erases the vehicle information and puts back what it read just before. Every telegram of that is
// late in turn. It is stopped once the link says that the sector is proven, or runs on to one read at 9600.
const READS_FIRST = 0, WRITES = 1;
for (const busy of ['queue', 'drop']) for (const part of [READS_FIRST, WRITES]) {
    const delays = part === READS_FIRST ? DELAYS : [2300, 3900, 6000, 14_900, 15_300, 17_000, 31_000, 66_000];
    for (let at = 0, last = false; !last; at++) for (const by of delays) {
        const { car, wire, link, tally } = await connected(busy);
        const before = car.pair();
        let erased = false, proven = false, n = 0;
        link.setFastRead({
            spans: [...computeNonErasedSpans(before.subarray(0, 8192), 'master'), ...computeNonErasedSpans(before.subarray(8192), 'slave')],
            hasMaster: true, hasSlave: true,
        }, { beforeErase: async () => { }, afterVerified: () => { proven = true; link.abort(); } });
        let writing = false, hit = false;
        wire.late = (_, bytes) => {
            if (bytes[2] === Ds2Control.WRITE_MEMORY) { writing = true; erased ||= bytes[3] === 6; }
            if (proven || writing !== (part === WRITES)) return 0;
            // Nothing after the first data read: that is the plain READ, tried above.
            if (bytes[2] === Ds2Control.READ_MEMORY && bytes[4] >= 0x80 && DATA.includes((bytes[4] << 16) | (bytes[5] << 8) | bytes[6])) { link.abort(); return 0; }
            if (n++ !== at) return 0;
            hit = true;
            return by;
        };
        const { error } = await settled(link.readPartialBin());
        if (!hit) { last = true; break; }
        const r = line(`FAST READ, ${part === WRITES ? 'erase to proof' : 'before the erase'}, ${busy}`);
        const changed = car.pair().some((b, k) => b !== before[k] && before[k] !== 0xFF);
        const said = error?.cause?.kind === 'serviceInfoUnverified';
        r.runs++;
        r[said ? 'stopped with an error' : 'finished']++;
        r['left the sector alone'] = (r['left the sector alone'] ?? 0) + (erased ? 0 : 1);
        r['vehicle information changed'] = (r['vehicle information changed'] ?? 0) + (changed ? 1 : 0);
        if (changed && !said) r['WRONG and not said']++;
        if (part === READS_FIRST) r['wrong answers used'] = (r['wrong answers used'] ?? 0) + tally.wrong;
        // Between the first write telegram and the end of the session the link adds nothing of its own. What is read
        // there is only compared, so a wrong answer there ends in an error.
        else r['used while programming'] = (r['used while programming'] ?? 0) + tally.wrong;
    }
}

console.table(rows);
if (wrongs.length) console.log(wrongs.join('\n'));
const bad = Object.values(rows).reduce((n, r) => n + r['WRONG and not said'] + (r['wrong answers used'] ?? 0), 0);
console.log(bad ? `FAIL: ${bad} wrong` : 'verify:late-answer: no wrong value was used');
process.exit(bad && !process.argv[2] ? 1 : 0);
