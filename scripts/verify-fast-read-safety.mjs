/**
 * FAST READ against a simulated DME: what is left in the sector, and what the owner is told, however
 * the run is cut short.
 *
 * Drives the real WebSerialDmeLink through scripts/sim/sim-dme.mjs. The device in there really
 * erases, so "restored" below means the bytes went out over the wire and came back.
 */
import { readFileSync } from 'node:fs';
import { SimDme, healthyPair, virtualTime, AIF_POINTER } from './sim/sim-dme.mjs';
import { WebSerialDmeLink } from '../src/lib/dme-link/webSerialDmeLink.ts';
import { computeNonErasedSpans } from '../src/lib/dme-link/fastEntry.ts';
import { isCancelledCause, isServiceInfoUnverifiedCause } from '../src/lib/dme-link/types.ts';
import { ServiceBlockLayout } from '../src/lib/dme-link/flashCounter.ts';

virtualTime();

let fails = 0;
const check = (n, c, d = '') => { console.log('  ' + (c ? 'PASS' : 'FAIL') + '  ' + n + (c ? '' : ' — ' + d)); if (!c) fails++; };
const same = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
/** Everything but the two prep markers, which the sequence itself writes. */
const sameRecords = (a, b) => {
    const strip = (x) => {
        const y = Uint8Array.from(x);
        for (const base of [0, 8192]) y.fill(0, base + ServiceBlockLayout.prepMarkerOffset, base + ServiceBlockLayout.prepMarkerOffset + 4);
        return y;
    };
    return same(strip(a), strip(b));
};
const seedOf = (pair) => ({
    spans: [...computeNonErasedSpans(pair.subarray(0, 8192), 'master'), ...computeNonErasedSpans(pair.subarray(8192), 'slave')],
    hasMaster: true, hasSlave: true,
});

const VIN = 'TESTVIN0000000001';

/** One read on a fresh link. `on(event, link, sim)` scripts the interruption. */
async function run({ on, pair = healthyPair(VIN, { records: 2 }), guard = {}, seed = seedOf(pair), sim: simOptions } = {}) {
    const kept = [];
    let verified = 0;
    let link;
    const sim = new SimDme(pair, { onRequest: e => on?.(e, link, sim) }, simOptions);
    link = new WebSerialDmeLink({ transport: sim });
    await link.connect();
    link.setFastRead(seed, guard && {
        beforeErase: async (p) => { kept.push({ pair: new Uint8Array(p.slice(0)), erased: sim.erased }); await guard.beforeErase?.(); },
        afterVerified: () => { verified++; },
    });
    const from = sim.telegrams.length;
    sim.reading = true;
    let error = null, bytes = null;
    try { bytes = await link.readPartialBin(); } catch (e) { error = e; }
    const sent = sim.telegrams.slice(from);
    return {
        sim, link, pair, kept, error, bytes, sent,
        get verified() { return verified; },
        erases: sent.filter(t => t.kind === 'erase').length,
        intact: sameRecords(sim.pair(), pair),
    };
}

console.log('\n[one arming is one read]');
{
    // The hook arms every READ afresh, with a guard that keeps that read's own bytes.
    const pair = healthyPair(VIN, { records: 2 });
    const sim = new SimDme(pair);
    const link = new WebSerialDmeLink({ transport: sim });
    await link.connect();
    const changes = () => sim.telegrams.filter(t => ['erase', 'program'].includes(t.kind)).length;
    let kept = 0;
    link.setFastRead(seedOf(pair), { beforeErase: async () => { kept++; }, afterVerified: () => { } });
    await link.readPartialBin();
    const after = changes();
    check('an armed read is the fast one', kept === 1 && after > 0 && link.getLastReadBaud() === 125000);
    sim.dmeBaud = 9600; sim.hostBaud = 9600;
    await link.readPartialBin();
    check('a second one never runs on the first one\'s guard', kept === 1 && changes() === after, `${after} -> ${changes()}`);
}

console.log('\n[READ is the fast read]');
{
    // Operator, 2026-12-29: the erase and restore is how READ is meant to be fast. It is not to be
    // moved behind another button or a question.
    const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
    const hook = src('hooks/useDmeLink.ts');
    const part = (from, to) => hook.slice(hook.indexOf(from), hook.indexOf(to, hook.indexOf(from)));
    check('connecting arms it from a stored backup', /setFastRead\?\.\(seed/.test(part('const connect = useCallback', 'const disconnect = useCallback')));
    const read = part('const read = useCallback', 'const write = useCallback');
    check('READ arms it before it reads', read.indexOf('armFastRead(') > 0 && read.indexOf('armFastRead(') < read.indexOf('readPartialBin('));
    const page = src('app/page.tsx');
    check('the page has one read, and no question before it', page.split('dmeLink.read(').length === 2 && !page.includes('fastReadConfirm'));
}

console.log('\n[a run nobody interrupts]');
{
    const r = await run();
    check('returns the 64 KB', r.bytes?.byteLength === 65536, String(r.error));
    check('reaches 125000', r.link.getLastReadBaud() === 125000);
    check('erases both processors once', r.erases === 2, String(r.erases));
    check('the records are back', r.intact);
    check('the bytes were kept once, before the erase', r.kept.length === 1 && r.kept[0].erased === false);
    check('and what was kept is what the sector held', sameRecords(r.kept[0]?.pair ?? [], r.pair));
    check('the all-clear is given once', r.verified === 1, String(r.verified));
    const kinds = r.sent.filter(t => !['read', '0x9e', '0x90', '0xa0'].includes(t.kind)).map(t => t.kind);
    const each = await run({ sim: { eraseBoth: false } });
    check('also on a DME that erases one processor per command', each.bytes?.byteLength === 65536 && each.intact, String(each.error));
    check('recycle before the first erase', kinds.indexOf('recycle') < kinds.indexOf('erase'), kinds.slice(0, 8).join());
}

console.log('\n[Cancel Read, at every telegram between the login and the bulk read]');
{
    // The bulk read is the first read outside the sector; everything before it is preparation.
    const base = await run();
    const n = base.sent.findIndex(t => t.kind === 'read' && t.address === 0xA00000);
    let wrong = [], lost = [], quiet = [], unproven = [];
    for (let k = 1; k <= n; k++) {
        let count = 0;
        const r = await run({ on: (e, link, sim) => {
            if (!sim?.reading) return;
            count++;
            if (count === k) link.abort();
        } });
        if (!isCancelledCause(r.error?.cause)) wrong.push(`${k}:${r.error?.message}`);
        if (!r.intact) lost.push(k);
        if (r.erases && r.verified !== 1) unproven.push(k);
        // Every span is read back AFTER the last program telegram, cancel or no cancel.
        if (r.erases) {
            const lastProgram = r.sent.map(t => t.kind).lastIndexOf('program');
            const looked = r.sent.slice(lastProgram).some(t => t.kind === 'read' && t.address === AIF_POINTER || t.kind === 'read' && t.address < 8192);
            if (!looked) quiet.push(k);
        }
    }
    check(`all ${n} end as a cancel`, wrong.length === 0, wrong.slice(0, 3).join(' | '));
    check('none leaves the sector short', lost.length === 0, lost.join());
    check('every one that erased looked at the result', quiet.length === 0, quiet.join());
    check('and got the all-clear', unproven.length === 0, unproven.join());
    check('the sweep really covers the restore', n > 20, String(n));
}

console.log('\n[the cable or the supply goes, at every telegram after the first erase]');
{
    const base = await run();
    const first = base.sent.findIndex(t => t.kind === 'erase');
    const last = base.sent.findIndex(t => t.kind === 'finish');
    let unwarned = [], allclear = [], total = 0;
    for (let k = first + 1; k <= last; k++) {
        let armedAt = null;
        const r = await run({ on: (e, link, sim) => {
            if (!sim?.reading) return;
            armedAt ??= e.n - 1;
            if (e.n - armedAt === k + 1) sim.cut = true;
        } });
        total++;
        if (!isServiceInfoUnverifiedCause(r.error?.cause)) unwarned.push(`${k}:${r.error?.message?.slice(0, 40)}`);
        if (r.verified) allclear.push(k);
    }
    check(`all ${total} say the vehicle information is unconfirmed`, unwarned.length === 0, unwarned.slice(0, 3).join(' | '));
    check('none gives the all-clear', allclear.length === 0, allclear.join());
}

console.log('\n[the cable is pulled, at every telegram after the first erase]');
{
    // Not silence: every call on the port fails at once, as when the plug comes out of the computer.
    const base = await run();
    const first = base.sent.findIndex(t => t.kind === 'erase');
    const last = base.sent.findIndex(t => t.kind === 'finish');
    const unwarned = [];
    for (let k = first + 1; k <= last; k++) {
        let count = 0;
        const r = await run({ on: (e, link, sim) => { if (sim?.reading && ++count === k + 1) sim.unplugged = true; } });
        if (!isServiceInfoUnverifiedCause(r.error?.cause) || r.verified) unwarned.push(`${k}:${r.error?.message?.slice(0, 40)}`);
    }
    check(`all ${last - first} warn, and none gives the all-clear`, last > first && unwarned.length === 0, unwarned.slice(0, 3).join(' | '));
}

console.log('\n[three moments, each with a cancel, a silence and a pulled cable]');
{
    const base = await run();
    const kinds = base.sent.map(t => t.kind);
    const programs = kinds.flatMap((k, i) => (k === 'program' && i > kinds.lastIndexOf('erase') ? [i] : []));
    const moments = {
        'just after the erase': kinds.lastIndexOf('erase') + 1,
        'half way through the restore': programs[programs.length >> 1],
        'during the comparison': programs.at(-1) + 2,
    };
    const counters = (pair) => [0, 8192].map(at => pair.slice(at + ServiceBlockLayout.counterOffset, at + ServiceBlockLayout.counterOffset + ServiceBlockLayout.counterLength));
    for (const [name, at] of Object.entries(moments)) {
        const hit = async (what) => {
            let count = 0;
            return run({ on: (e, link, sim) => { if (sim?.reading && ++count === at + 1) what(link, sim); } });
        };
        const c = await hit((link) => link.abort());
        const vin = (await new WebSerialDmeLink({ transport: c.sim }).connect()).vin;
        check(`${name}: a cancel ends as one, with the VIN and both counters back`,
            isCancelledCause(c.error?.cause) && c.verified === 1 && vin === VIN
            && counters(c.sim.pair()).every((x, i) => same(x, counters(c.pair)[i])), `${vin} ${c.error?.message}`);
        for (const [way, what] of [['a silence', (_, sim) => { sim.cut = true; }], ['a pulled cable', (_, sim) => { sim.unplugged = true; }]]) {
            const r = await hit(what);
            check(`${name}: ${way} warns, and the copy kept puts everything back`, isServiceInfoUnverifiedCause(r.error?.cause) && r.verified === 0 && await (async () => {
                r.sim.cut = r.sim.unplugged = false; r.sim.dmeBaud = r.sim.hostBaud = 9600;
                const link = new WebSerialDmeLink({ transport: r.sim });
                await link.connect();
                await link.restoreServiceBlock(r.kept[0].pair.buffer);
                return sameRecords(r.sim.pair(), r.pair);
            })(), r.error?.message);
        }
    }
}

console.log('\n[Cancel Read in a read that erases nothing]');
{
    const pair = healthyPair(VIN);
    for (const k of [1, 2, 3, 40, 500]) {
        let link, count = 0;
        const sim = new SimDme(pair, { onRequest: () => { if (sim.reading && ++count === k) link.abort(); } });
        link = new WebSerialDmeLink({ transport: sim });
        await link.connect();
        sim.reading = true;
        const e = await link.readPartialBin().then(() => null, x => x);
        sim.reading = false;
        check(`at telegram ${k} it is a cancel, not a failure`, isCancelledCause(e?.cause) && count <= k + 1, `${e?.message}, ${count} sent`);
        check('and the next read runs', (await link.readPartialBin()).byteLength === 65536);
    }
}

console.log('\n[after a loss, on the same connection]');
{
    let once = false;
    const r = await run({ on: (e, link, sim) => { if (e.erased && e.kind === 'program' && !once) { once = true; sim.cut = true; } } });
    r.sim.cut = false; r.sim.dmeBaud = 9600; r.sim.hostBaud = 9600;
    const eraseCount = () => r.sim.telegrams.filter(t => t.kind === 'erase').length;
    const before = eraseCount();
    const refused = async (fn) => { try { await fn(); return false; } catch (e) { return isServiceInfoUnverifiedCause(e.cause); } };
    check('a write is refused', await refused(() => r.link.writePartialBin(new ArrayBuffer(65536), { verifyMode: 'quick' })));
    check('a counter reset is refused', await refused(() => r.link.resetFlashCounter(async () => { })));
    r.link.setFastRead(seedOf(r.pair), { beforeErase: async () => { }, afterVerified: () => { } });
    const again = await r.link.readPartialBin();
    check('a read still works, slowly', again.byteLength === 65536 && r.link.getLastReadBaud() === 9600);
    check('and nothing erased', eraseCount() === before, `${before} -> ${eraseCount()}`);

    await r.link.restoreServiceBlock(r.kept[0].pair.buffer);
    check('the kept bytes restore every record', sameRecords(r.sim.pair(), r.pair));
    const l2 = new WebSerialDmeLink({ transport: r.sim });
    check('and the VIN reads again', (await l2.connect()).vin === VIN);
    check('writing is allowed again', !(await refused(() => r.link.resetFlashCounter(async () => { throw new Error('stop'); }))));
}

console.log('\n[a glitch the recovery gets over]');
{
    // One telegram that the DME answers but does not store: the span reads back wrong once.
    let hit = false;
    const r = await run({ on: (e, link, sim) => {
        if (e.erased && e.kind === 'finish' && !hit) { hit = true; sim.refuseNext = true; }
    } });
    check('fails, but not as a loss', r.error && !isServiceInfoUnverifiedCause(r.error.cause), r.error?.message);
    check('the records are there', r.intact);
    check('the all-clear is given', r.verified === 1);
}

console.log('\n[runs that must not erase]');
{
    const damaged = healthyPair(VIN); damaged.fill(0xFF, AIF_POINTER, AIF_POINTER + 46);
    const a = await run({ pair: damaged, seed: seedOf(healthyPair(VIN)) });
    check('no VIN in the sector', a.erases === 0 && a.bytes?.byteLength === 65536, a.error?.message);
    const b = await run({ guard: { beforeErase: async () => { throw new Error('quota'); } } });
    check('the bytes could not be kept', b.erases === 0 && b.bytes?.byteLength === 65536, b.error?.message);
    const c = await run({ guard: null });
    check('nobody to keep them', c.erases === 0 && c.bytes?.byteLength === 65536, c.error?.message);
}

console.log(`\n${fails ? `${fails} FAILED` : 'all passed'}`);
process.exit(fails ? 1 : 0);
