/**
 * The cam command over the REAL link, while a record runs.
 *
 *     npm run verify:vanos-link                this tree
 *     npm run verify:vanos-link -- <tree>      another source tree
 *
 * The other VANOS checks give the controller a link of their own, which takes every command at once. On the car
 * the command goes through WebSerialDmeLink, on the same line as the record's samples, and until 2026-12-31 it
 * never got there: a sample held the link and the command was turned away with "Another DME operation is already
 * in progress". Here the link, the poll loop and the controller are the app's; only the DME and the wire are not.
 */
import { build } from 'esbuild';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { virtualTime } from './sim/sim-dme.mjs';
import { CamDme } from './sim/cam-dme.mjs';
import { wireOver } from './sim/wire.mjs';

const tree = resolve(process.argv[2] ?? '.');
const { outputFiles } = await build({
    stdin: {
        contents: `export { WebSerialDmeLink } from './dme-link/webSerialDmeLink';
            export { BufferedByteTransport } from './dme-link/bufferedByteTransport';
            export { runLivePoll } from './dme-link/liveSupervisor';
            export { LOG_PROFILES } from './log-engine/logProfile';
            export { CamTestController } from './vanos/camController';`,
        resolveDir: `${tree}/src/lib`, loader: 'ts',
    },
    bundle: true, format: 'esm', write: false, alias: { '@': `${tree}/src` },
});
const file = `${mkdtempSync(`${tmpdir()}/vanos-link-`)}/app.mjs`;
writeFileSync(file, outputFiles[0].text);
virtualTime();
const { WebSerialDmeLink, BufferedByteTransport, runLivePoll, LOG_PROFILES, CamTestController } = await import(pathToFileURL(file).href);
const Wire = wireOver(BufferedByteTransport);

let failed = 0;
const check = (name, ok, seen = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${seen === '' ? '' : ` — ${seen}`}`); if (!ok) failed++; };
const now = () => performance.now();
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const settled = (p) => p.then(value => ({ value }), error => ({ error }));
const MAP = { intake: 60, exhaust: 20 };

/** A car, a cable and a record running on it, as useDmeLink starts one. */
async function recording(options = {}, busy = 'queue') {
    const car = new CamDme(options), wire = new Wire(car, busy);
    const link = new WebSerialDmeLink({ transport: wire });
    await link.connect();
    link.setLiveExchanges(LOG_PROFILES.VANOS.exchanges);
    const run = { car, wire, link, samples: [], gaps: [], on: true, listeners: [], ended: null };
    const loop = runLivePoll({
        poll: () => link.pollLiveMeasurement(),
        reconnect: (reason) => link.reconnect(reason),
        disconnect: () => link.disconnect(),
        shouldContinue: () => run.on,
        onSample: s => { run.samples.push({ ...s, at: now() }); for (const f of run.listeners) f(s); },
        onGap: e => run.gaps.push(e),
        startIdentity: null, now, sleep,
    });
    run.stop = async () => { run.on = false; run.ended = await loop; };
    await sleep(3000);
    return run;
}
function controller(run, deps = {}) {
    const c = new CamTestController({
        link: { setVanosTarget: (p, a) => run.link.setVanosTarget(p, a), keepAlive: () => run.link.keepAlive(), endDiagnosticMode: () => run.link.endDiagnosticMode() },
        now, sleep, setInterval: (f, ms) => { let on = true; const again = () => setTimeout(() => { if (on) { f(); again(); } }, ms); again(); return () => { on = false; }; },
        clearInterval: (stop) => stop?.(),
        mapTarget: () => MAP, ...deps,
    });
    run.listeners.push(s => c.onSample(s));
    return c;
}
const period = (xs) => { const d = xs.slice(1).map((x, i) => x.at - xs[i].at).sort((a, b) => a - b); return { median: d[d.length >> 1], max: d.at(-1) }; };

// 1. The parked test: intake 5 degrees from the map, held, let go. Once by silence, once by 0x9F.
{
    const run = await recording();
    const c = controller(run, { releaseWith: () => way });
    let way = null;
    // Long enough for every lane of the list to come round (one read in 32 samples).
    await sleep(30_000);
    const plain = period(run.samples);
    for (const [name, w] of [['first try', null], ['second try, ending the diagnostic mode first', 'diagnosticEnded']]) {
        way = w;
        await sleep(1500);
        const before = run.car.commands.length;
        const armed = c.arm({ kind: 'idle', steps: [{ n: 1, intake: MAP.intake - 5, exhaust: null, moveMaxRo: 30 }] });
        check(`parked, ${name}: the plan is taken`, armed.ok, armed.ok ? '' : armed.message);
        const out = await c.next(1);
        const got = run.car.commands.slice(before);
        check(`parked, ${name}: the angle reaches the DME and the cam follows`, out.ok && got.length > 0 && got.every(x => x.answer === 0) && run.car.cmd.intake === 55,
            `${got.length} commands on the wire, "${out.message}"`);
        await sleep(2000);
        const s = await c.stop('testEnd');
        check(`parked, ${name}: the cam is seen back on the map`, s.phase === 'stopped' && s.releasedBy === 'diagnosticEnded' && run.car.cmd.intake === null,
            `by ${s.releasedBy}, ${Math.round(s.releasedRungMs ?? NaN)} ms`);
    }
    check('parked: the record went on, nothing was taken for a lost link', run.gaps.length === 0 && run.samples.every(s => s.rpm === 850), `${run.samples.length} samples`);
    const all = period(run.samples);
    check('parked: a command costs a sample no more than its own telegram', all.median - plain.median < 20 && all.max < plain.max + 250,
        `median ${Math.round(plain.median)} → ${Math.round(all.median)} ms, longest ${Math.round(plain.max)} → ${Math.round(all.max)} ms`);
    await run.stop();
}

// 2. A command at every moment of a sample: how long it waits, and whether any answer goes to the wrong question.
{
    const run = await recording();
    const waits = [], bad = [];
    for (let i = 0; i < 120; i++) {
        await sleep(400 + (i * 37) % 500);
        const t = now(), angle = 40 + i % 20;
        const { value, error } = await settled(run.link.setVanosTarget(i % 2 ? 0x07 : 0x0A, angle));
        waits.push(now() - t);
        if (error || !value.accepted || run.car.cmd[i % 2 ? 'intake' : 'exhaust'] !== angle) bad.push(error?.message ?? 'not taken');
    }
    check('any moment: every command is taken', bad.length === 0, bad.length ? `${bad.length} of 120: ${bad[0]}` : '120 of 120');
    waits.sort((a, b) => a - b);
    // The longest telegram of the list is 0.17 s; the command itself takes 0.06 s.
    check('any moment: the answer is back within 0.35 s', waits.at(-1) < 350, `median ${Math.round(waits[60])} ms, longest ${Math.round(waits.at(-1))} ms`);
    const one = await Promise.all([run.link.setVanosTarget(0x07, 41), run.link.setVanosTarget(0x0A, 11), run.link.endDiagnosticMode()].map(settled));
    check('three at once: taken one after the other', one.every(x => !x.error) && run.car.commands.slice(-2).map(x => x.angle).join() === '41,11', one.map(x => x.error?.message ?? 'ok').join(', '));
    check('any moment: the record went on', run.gaps.length === 0 && run.samples.every(s => s.rpm === 850 && s.vehicleSpeed === 0 && s.evanSoll === 60), `${run.samples.length} samples`);
    // The heartbeat must not cost the record its next sample either.
    for (let i = 0; i < 40; i++) { await sleep(97); void run.link.keepAlive(); }
    check('a heartbeat beside the record: nothing taken for a lost link', run.gaps.length === 0);

    // 3. Everything else is turned away as before, and does not wait behind a sample or run into one.
    const read = await settled(run.link.readPartialBin());
    check('a READ during a record is still turned away at once', /already in progress/.test(read.error?.message ?? ''), read.error?.message);
    await run.stop();
    const reading = settled(run.link.readPartialBin());
    await sleep(2000);
    const n = run.car.commands.length;
    const cam = await settled(run.link.setVanosTarget(0x07, 50));
    check('a cam command during a READ is turned away and never sent', /already in progress/.test(cam.error?.message ?? '') && run.car.commands.length === n, cam.error?.message);
    run.link.abort();
    await reading;
}

// 4. On the road the DME itself decides: above K_DS2_VMAX of either processor it takes no command.
for (const [name, vmax, taken] of [['as delivered', {}, false], ['only the slave raised', { slave: 255 }, false], ['only the master raised', { master: 255 }, false], ['both raised', { slave: 255, master: 255 }, true]]) {
    const run = await recording({ vmax });
    Object.assign(run.car.engine, { kmh: 80, rpm: 3000 });
    await sleep(1000);
    const { value, error } = await settled(run.link.setVanosTarget(0x07, 50));
    check(`80 km/h, limit ${name}: the command is ${taken ? 'taken' : 'refused by the DME'}`, taken ? value?.accepted === true : value?.accepted === false && value.code === 0xA2, error?.message ?? value?.message);
    check(`80 km/h, limit ${name}: the record went on`, run.gaps.length === 0 && run.samples.at(-1).vehicleSpeed === 80);
    await run.stop();
}

// 5. The cable goes while a command waits: it ends with an error, not with silence.
{
    const run = await recording();
    run.on = false;
    const cam = settled(run.link.setVanosTarget(0x07, 50));
    await run.link.disconnect();
    const { value, error } = await cam;
    check('a command waiting when the link closes is answered', !!error || !!value, error?.message ?? 'taken before the close');
    await run.stop();
}

// 6. The answer to a command comes late, or never: no sample may take it for its own.
for (const busy of ['queue', 'drop']) for (const by of [300, 1200, 1900, 2100, 2600, 4000, 60_000]) {
    const run = await recording({}, busy);
    run.wire.late = (_, bytes) => (bytes[2] === 0x0C ? by : 0);
    const cam = await settled(run.link.setVanosTarget(0x07, 50));
    run.wire.late = null;
    await sleep(15_000);
    // A value that could not be read is absent from its sample; a wrong one is there and is not the car's.
    const wrong = (x, right) => x !== undefined && x !== right;
    const bad = run.samples.filter(s => wrong(s.rpm, 850) || wrong(s.evanSoll, 60) || wrong(s.vehicleSpeed, 0)).length;
    const back = (run.samples.at(-1)?.at ?? 0) > now() - 2500;
    // A DME that keeps the questions and is silent for a minute is a lost link, and is reported as one.
    check(`answer ${by} ms late (${busy}): no wrong value in the record`, bad === 0 && (back || by === 60_000),
        `${cam.error ? cam.error.message : 'taken'}; ${run.gaps.filter(g => g.kind === 'lost').length} times lost`);
    run.on = false;
    await run.link.disconnect().catch(() => { });
}

// 7. The page stands still for three seconds inside an answer (the owner's head unit, 2026-12-31): the deadline is
//    noticed late, before the bytes that came meanwhile are handed over. A DME that says nothing is still silent.
{
    class Pipe extends BufferedByteTransport { }
    const clock = Date.now;
    const stalled = async (bytes) => {
        const pipe = new Pipe(), from = now();
        const got = settled(pipe.readExact(4, 500));
        setTimeout(() => { Date.now = () => clock() + 3000; }, 100);
        if (bytes) setTimeout(() => pipe.receive(Uint8Array.from([1, 2, 3, 4])), 520);
        const out = await got;
        Date.now = clock;
        return { ...out, took: now() - from };
    };
    const come = await stalled(true), silent = await stalled(false);
    check('a page that stood still takes the answer that was already there', come.value?.length === 4, come.error?.message ?? `${come.took} ms`);
    check('and a silent DME is still reported', !!silent.error && silent.took < 1000, `${silent.error?.message}, ${silent.took} ms`);
}

console.log(failed ? `FAIL: ${failed}` : 'verify:vanos-link: all passed');
process.exit(failed ? 1 : 0);
