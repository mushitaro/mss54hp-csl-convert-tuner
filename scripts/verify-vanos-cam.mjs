/**
 * VANOS step 1, the cam test (Motion M5, 2026-12-18): the DS2 cam command and the controller that
 * sends it, held to review answers 07 and 08 and the D1 gate (design §3.5, §11.1, §12).
 *
 *   the command   payload [pin, signed angle, 0] for both pins, −20..+80 °KW, refused outside;
 *                 the four feedback codes; the map reader gives this image's own cells;
 *   the ramp      whole-degree steps no larger than the step size, ending on the target; nothing
 *                 when there is nowhere to go; storable windows 0..60 / 0..45;
 *   arrival       only samples after the DME accepted the command count, two in a row, both banks
 *                 present, the commanded cam's override bit (status bit 2) up and its actual within
 *                 tolerance — a sample from before the command, one bank missing, or the cam at the
 *                 MAP's target instead of the command are all "not arrived" (review answer 07);
 *   return        override bits down on both cams and each actual at its map target, twice, after
 *                 the stop — not "the keep-alive was stopped" (review answer 08);
 *   stops         each stop condition on its own: EGT, lean, ignition retard against a reference,
 *                 cam gap; none on a quiet sample;
 *   the gate      a plan is armed only parked, numbered 1..n, every angle storable, and a driving
 *                 plan only after the idle test; a step only when warm, both cams fresh, RO under
 *                 the step's ceiling; "next" only to the step after the current one, never after a
 *                 stop; nothing outside the plan is ever sent (D1);
 *   the limits    a plan is armed only with every angle within 15 degrees of the car's map at the
 *                 step's place; 5 degrees a step without a simulation, 10 % of simulated air a step
 *                 and +15 % in all with one; a driving step names its place; a full-load step only
 *                 where the angle was compared at part load; nothing without a map;
 *   letting go    under load above the step's range of engine speed; when the DME drops the hold
 *                 while this side still holds; a link lost while the return is being checked ends
 *                 as "not confirmed";
 *   a sample      counts as "at the step" or "on the map" by the car's own bits and angles;
 *   the stop path every way out — a stop condition, a refusal, an exception, a timeout, a lost link,
 *                 the operator — ends with the keep-alive stopped and no timer left; the ladder
 *                 confirms the return by the first rung that works (keep-alive stopped, diagnostic
 *                 mode ended) and, when none does, sends the map's own angle and says so.
 *
 * On a simulated car and a simulated clock: nothing here reaches a DME.
 *
 *     node --experimental-strip-types --import ./scripts/ts-resolve.mjs scripts/verify-vanos-cam.mjs
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeStandardMeasurementBlock } from '../src/ported/ds2-tool/liveValueBlocks.ts';
import {
    VanosPin, VANOS_CMD_MIN_DEG, VANOS_CMD_MAX_DEG, buildVanosTargetPayload, describeVanosAck, VanosAckCode,
} from '../src/ported/ds2-tool/ds2.ts';
import {
    camStateOf, judgeArrival, judgeReturn, planRamp, isStorable, stopCondition, VANOS_ST_DS2_OVERRIDE,
} from '../src/lib/vanos/camCommand.ts';
import { CamTestController } from '../src/lib/vanos/camController.ts';
import { readVanosMap, vanosMapTarget, VANOS_MAP_LAYOUT } from '../src/lib/vanos/vanosMaps.ts';

let failed = 0;
function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failed++;
}
const throws = (fn) => { try { fn(); return false; } catch { return true; } };

// ── the command ──────────────────────────────────────────────────────────────────────────────
console.log('\n-- the command');
check('intake +40 is [07, 28, 00]', buildVanosTargetPayload(VanosPin.INTAKE, 40).join() === '7,40,0');
check('exhaust −10 is [0A, F6, 00]', buildVanosTargetPayload(VanosPin.EXHAUST, -10).join() === '10,246,0');
check('the DME range ends are sent, one past them is refused before sending',
    !throws(() => buildVanosTargetPayload(VanosPin.INTAKE, VANOS_CMD_MIN_DEG))
    && !throws(() => buildVanosTargetPayload(VanosPin.INTAKE, VANOS_CMD_MAX_DEG))
    && throws(() => buildVanosTargetPayload(VanosPin.INTAKE, VANOS_CMD_MAX_DEG + 1))
    && throws(() => buildVanosTargetPayload(VanosPin.EXHAUST, VANOS_CMD_MIN_DEG - 1))
    && throws(() => buildVanosTargetPayload(VanosPin.INTAKE, NaN)));
check('feedback 0 is accepted, 2 / 3 / 4 and unknown are refusals that retrying cannot fix',
    describeVanosAck(VanosAckCode.ACCEPTED).accepted
    && [2, 3, 4, 9].every(c => !describeVanosAck(c).accepted && describeVanosAck(c).retryable === false));

// ── the map reader ───────────────────────────────────────────────────────────────────────────
console.log('\n-- the map reader');
{
    const img = new Uint8Array(65536);
    for (const cam of ['intake', 'exhaust']) {
        const L = VANOS_MAP_LAYOUT[cam];
        for (let i = 0; i < 16; i++) {
            const rpm = 600 + i * 500; img[L.x + 2 * i] = rpm >> 8; img[L.x + 2 * i + 1] = rpm & 0xFF;
            const y = Math.round((i * 100 / 15) * 32768 / 100); img[L.y + 2 * i] = y >> 8; img[L.y + 2 * i + 1] = y & 0xFF;
            for (let j = 0; j < 16; j++) img[L.data + i * 16 + j] = cam === 'intake' ? (i + j) & 0xFF : (256 - j) & 0xFF;
        }
    }
    const m = readVanosMap(img, 'intake');
    const e = readVanosMap(img, 'exhaust');
    check('axes and signed cells are read in place', m && m.rpm[1] === 1100 && Math.abs(m.load[15] - 100) < 0.01 && m.values[2][3] === 5 && e.values[0][1] === -1);
    check('the lookup is the cell at a breakpoint, bilinear between, clamped outside',
        vanosMapTarget(m, 1100, m.load[2]) === 3 && Math.abs(vanosMapTarget(m, 1350, m.load[2]) - 3.5) < 1e-9
        && vanosMapTarget(m, 100, -5) === 0 && vanosMapTarget(m, 99999, 200) === 30);
    check('a short image or a non-ascending axis is not this layout', readVanosMap(img.slice(0, 1000), 'intake') === null
        && readVanosMap((() => { const c = img.slice(); c[VANOS_MAP_LAYOUT.intake.x + 2] = 0; return c; })(), 'intake') === null);
    const here = fileURLToPath(new URL('..', import.meta.url));
    const day = join(here, 'archive', 'd1');
    const bin = existsSync(day) ? readdirSync(day, { withFileTypes: true }).filter(d => d.isDirectory()).flatMap(d => readdirSync(join(day, d.name), { withFileTypes: true }).filter(x => x.isDirectory()).map(x => join(day, d.name, x.name, 'base.bin'))).find(existsSync) : null;
    if (bin) {
        const real = readVanosMap(new Uint8Array(readFileSync(bin)), 'intake');
        check('an archived car image reads as this layout with angles inside 0..60', !!real && real.values.flat().every(v => v >= -20 && v <= 80));
    }
}

// ── the ramp ─────────────────────────────────────────────────────────────────────────────────
console.log('\n-- the ramp');
check('up by 2 ends exactly on the target', planRamp(10, 17, 2).join() === '12,14,16,17');
check('down by 2', planRamp(30, 24, 2).join() === '28,26,24');
check('nowhere to go is no steps', planRamp(20, 20, 2).length === 0);
check('no step larger than the step size', planRamp(-20, 80, 3).every((v, i, a) => Math.abs(v - (i ? a[i - 1] : -20)) <= 3));
check('storable windows are 0..60 intake and 0..45 exhaust', isStorable('intake', 0) && isStorable('intake', 60) && !isStorable('intake', 61)
    && isStorable('exhaust', 45) && !isStorable('exhaust', 46) && !isStorable('exhaust', -1) && !isStorable('intake', NaN));

// ── arrival and return (review answers 07, 08) ───────────────────────────────────────────────
console.log('\n-- arrival and return');
const OV = 0x88 | VANOS_ST_DS2_OVERRIDE;
const R = (atMs, ei, es, ai, as, est = 0x88, ast = 0x88) => ({ atMs, evan1Ist: ei, evanSoll: es, avan1Ist: ai, avanSoll: as, evan1St: est, avan1St: ast });
{
    const cmd = { seq: 1, intake: 40, exhaust: null, acceptedAtMs: 1000 };
    check('two good samples before the command do not count',
        !judgeArrival(cmd, [R(900, 40, 20, 10, 10, OV), R(950, 40, 20, 10, 10, OV)]).ok);
    check('two good samples after the command arrive', judgeArrival(cmd, [R(1100, 40, 20, 10, 10, OV), R(1200, 40.5, 20, 10, 10, OV)]).ok);
    check('one is not enough', !judgeArrival(cmd, [R(1100, 40, 20, 10, 10, OV)]).ok);
    const half = judgeArrival(cmd, [R(1100, 40, 20, 10, 10, OV), { ...R(1200, 40, 20, undefined, 10, OV) }, R(1300, 40, 20, 10, 10, OV)]);
    check('a sample with one bank missing breaks the run', !half.ok && half.run === 1);
    check('the cam at the MAP target, not the command, is not arrived',
        judgeArrival(cmd, [R(1100, 20, 20, 10, 10, OV), R(1200, 20, 20, 10, 10, OV)]).problem === 'notTracking');
    check('at the angle but the override bit down is not arrived (the DME is following its map)',
        judgeArrival(cmd, [R(1100, 40, 40, 10, 10, 0x88), R(1200, 40, 40, 10, 10, 0x88)]).problem === 'notOverridden');
    check('the cam left to the map away from its target is not arrived',
        judgeArrival(cmd, [R(1100, 40, 20, 18, 10, OV), R(1200, 40, 20, 18, 10, OV)]).problem === 'otherMoving');
    check('the latch down is not arrived', judgeArrival(cmd, [R(1100, 40, 20, 10, 10, 0x80 | 4), R(1200, 40, 20, 10, 10, 0x80 | 4)]).problem === 'notLatched');
    check('returned: bits down and each cam at its map target twice after the stop',
        judgeReturn(2000, [R(2100, 20.5, 20, 10, 10), R(2200, 20, 20, 10, 10)]).ok);
    check('not returned while a bit 2 is still up, even at the right angle',
        judgeReturn(2000, [R(2100, 20, 20, 10, 10, OV), R(2200, 20, 20, 10, 10, OV)]).problem === 'stillOverridden');
    check('not returned on samples from before the stop', !judgeReturn(2000, [R(1900, 20, 20, 10, 10), R(1950, 20, 20, 10, 10)]).ok);
}

// ── stop conditions ──────────────────────────────────────────────────────────────────────────
console.log('\n-- stop conditions');
{
    const base = { ...R(0, 40, 20, 10, 10, OV), exhaustTemp: 600, stft1: 1.0, stft2: 1.0, ignition: 20 };
    const cmd = { intake: 40, exhaust: null };
    check('a quiet sample stops nothing', stopCondition(base, cmd, 21) === null);
    check('EGT over the ceiling', stopCondition({ ...base, exhaustTemp: 900 }, cmd, 21) === 'egt');
    // From the bytes the DME sends, not from a number typed here: a reading that cannot go past
    // 255 would pass the check above and never stop a drive.
    const answer = (raw) => { const b = new Uint8Array(35); b[14] = raw; return decodeStandardMeasurementBlock(b).exhaustTemp; };
    const every = Array.from({ length: 128 }, (_, raw) => answer(raw));
    const stops = every.filter(t => stopCondition({ ...base, exhaustTemp: t }, cmd, 21) === 'egt');
    check('every temperature the DME can report over 850 stops, and none at or under it',
        stops.length === every.filter(t => t > 850).length && stops.length > 0 && Math.min(...stops) <= 866);
    check('the reading goes past 255 and past the ceiling', every.some(t => t > 255 && t < 850) && Math.max(...every) > 1000);
    check('either bank leaner than 1.15', stopCondition({ ...base, stft2: 1.16 }, cmd, 21) === 'lean');
    check('ignition 4° or more under the reference, and not checked without one',
        stopCondition({ ...base, ignition: 16.5 }, cmd, 21) === 'ignition' && stopCondition({ ...base, ignition: 16.5 }, cmd, null) === null);
    check('the commanded cam 8° from the command', stopCondition({ ...base, evan1Ist: 31 }, cmd, 21) === 'camGap');
    check('the map cam 8° from its map target', stopCondition({ ...base, avan1Ist: 19 }, cmd, 21) === 'camGap');
}

// ── the controller on a simulated car ────────────────────────────────────────────────────────
console.log('\n-- the controller');

/**
 * A simulated car and clock. `release` is how the override drops: 'keepAlive' — 2.5 s after the
 * last keep-alive; 'diag' — only when the diagnostic mode is ended (a polling datalog keeps the
 * session); 'never'.
 */
// The mechanics below (ramp, arrival, the stop ladder) are driven with 20-degree moves, so the plan
// limits are opened for them. The limits themselves are checked with the defaults, further down.
const MECH = { windowDeg: 30, maxStepDegNoSim: 30 };
function world({ release = 'keepAlive', ignore = false, refuseAt = null, throwAt = null, speed = 0, load = 1, coolant = 90, map = { intake: 20, exhaust: 10 }, lambda = 1.0, opts = MECH, partLoad = () => false, noMap = false } = {}) {
    let t = 0;
    const timers = new Map();
    let id = 0;
    const car = { cmd: { intake: null, exhaust: null }, pos: { ...map }, lastKa: -1e9, speed, load, lambda, coolant, rpm: 800 };
    const sent = [];
    const link = {
        async setVanosTarget(pin, a) {
            sent.push({ cam: pin === VanosPin.INTAKE ? 'intake' : 'exhaust', a, t, follow: ctl.state.phase === 'mapFollow' });
            car.lastKa = t;   // a command is session traffic too; the datalog's polling is not, in this world
            if (throwAt !== null && sent.length === throwAt) throw new Error('echo mismatch');
            if (refuseAt !== null && sent.length === refuseAt) return describeVanosAck(4);
            if (!ignore) car.cmd[pin === VanosPin.INTAKE ? 'intake' : 'exhaust'] = a;
            return describeVanosAck(0);
        },
        async keepAlive() { car.lastKa = t; return true; },
        async endDiagnosticMode() { if (release !== 'never') car.cmd = { intake: null, exhaust: null }; },
    };
    const io = { quiet: false };
    function tick() {
        t += 100;
        for (const [k, tm] of timers) if (t >= tm.due) { tm.due += tm.ms; tm.fn(); void k; }
        if (release === 'keepAlive' && t - car.lastKa > 2500) car.cmd = { intake: null, exhaust: null };
        for (const cam of ['intake', 'exhaust']) {
            const target = car.cmd[cam] ?? map[cam];
            const d = target - car.pos[cam];
            car.pos[cam] += Math.abs(d) <= 8 ? d : Math.sign(d) * 8;
        }
        if (io.quiet) return;   // no samples reach the app (the link is gone, or no record runs)
        ctl.onSample({
            rpm: car.rpm, rawLoad: car.load, coolantTemp: car.coolant, vehicleSpeed: car.speed, exhaustTemp: 400,
            stft1: car.lambda, stft2: car.lambda,
            evan1Ist: car.pos.intake, evanSoll: map.intake, avan1Ist: car.pos.exhaust, avanSoll: map.exhaust,
            evan1St: 0x88 | (car.cmd.intake !== null ? 4 : 0), avan1St: 0x88 | (car.cmd.exhaust !== null ? 4 : 0),
        });
    }
    const deps = {
        link,
        now: () => t,
        async sleep(ms) { await null; for (let e = 0; e < ms; e += 100) tick(); },
        setInterval(fn, ms) { const k = ++id; timers.set(k, { fn, ms, due: t + ms }); return k; },
        clearInterval(k) { timers.delete(k); },
        mapTarget: () => (noMap ? null : { ...map }),
        partLoadCompared: partLoad,
    };
    const ctl = new CamTestController(deps, opts, false);
    const run = async (ms) => { for (let e = 0; e < ms; e += 100) { tick(); await null; } };
    return { ctl, car, sent, timers, run, link, io, now: () => t };
}

const idle = { kind: 'idle', steps: [{ n: 1, intake: 40, exhaust: null, moveMaxRo: 5 }, { n: 2, intake: 40, exhaust: 20, moveMaxRo: 5 }] };
const inPlan = (sent, plan, map) => sent.filter(s => !s.follow).every(s => plan.steps.some(st => st[s.cam] !== null
    && s.a >= Math.min(st[s.cam], map[s.cam], ...plan.steps.map(x => x[s.cam] ?? map[s.cam])) && s.a <= Math.max(st[s.cam], map[s.cam], ...plan.steps.map(x => x[s.cam] ?? map[s.cam]))));

{
    const w = world();
    await w.run(300);
    check('a driving plan is refused before the idle test', w.ctl.arm({ ...idle, kind: 'drive' }).refusal === 'idleTestFirst');
    check('a plan numbered other than 1..n is refused', w.ctl.arm({ kind: 'idle', steps: [{ n: 2, intake: 30, exhaust: null, moveMaxRo: 5 }] }).refusal === 'badNumbering');
    check('a plan that hands a commanded cam back to the map in a later step is refused (no telegram releases one cam)',
        w.ctl.arm({ kind: 'idle', steps: [{ n: 1, intake: 30, exhaust: null, moveMaxRo: 5 }, { n: 2, intake: null, exhaust: 20, moveMaxRo: 5 }] }).refusal === 'cantHandBack');
    check('a plan with an angle the map cannot store is refused', w.ctl.arm({ kind: 'idle', steps: [{ n: 1, intake: 70, exhaust: null, moveMaxRo: 5 }] }).refusal === 'notStorable');
    check('"next" with no plan does nothing', (await w.ctl.next(1)).refusal === 'noPlan' && w.sent.length === 0);
    check('the idle plan arms parked', w.ctl.arm(idle).ok && w.ctl.state.phase === 'armed');
    check('"next" to step 2 from step 0 does nothing', (await w.ctl.next(2)).refusal === 'wrongStep' && w.sent.length === 0);
    w.car.load = 30;
    await w.run(200);
    check('above the step\'s RO ceiling nothing is sent', (await w.ctl.next(1)).refusal === 'loadTooHigh' && w.sent.length === 0);
    w.car.load = 1; w.car.coolant = 60;
    await w.run(200);
    // No coolant condition (owner, 2026-12-26): the DME has none for a cam command, so 60 °C goes.
    const r1 = await w.ctl.next(1);
    check('step 1 is sent, ramped, and arrives', r1.ok && w.ctl.state.phase === 'holding' && w.ctl.state.step === 1,
        `sent ${w.sent.map(s => s.a).join(' ')}`);
    check('the ramp went 20→40 by 2°', w.sent.map(s => s.a).join() === '22,24,26,28,30,32,34,36,38,40');
    check('the keep-alive runs while holding', w.ctl.state.keepAliveOn && w.timers.size === 1);
    check('"next" to step 1 again does nothing', (await w.ctl.next(1)).refusal === 'wrongStep');
    const r2 = await w.ctl.next(2);
    check('step 2 moves the exhaust from its actual and arrives', r2.ok && w.ctl.state.step === 2 && w.sent.filter(s => s.cam === 'exhaust').map(s => s.a).join() === '12,14,16,18,20');
    check('nothing outside the plan was sent', inPlan(w.sent, idle, { intake: 20, exhaust: 10 }));
    const st = await w.ctl.stop('operator');
    check('stop: confirmed back on the map by stopping the keep-alive', st.phase === 'stopped' && st.releasedBy === 'keepAliveStopped', st.message);
    check('stop: how long the return took is kept (idle test item ②)', st.releasedAfterMs !== null && st.releasedAfterMs >= 2500 && st.releasedAfterMs <= 3200, `${st.releasedAfterMs} ms`);
    check('stop: no timer left', w.timers.size === 0 && !w.ctl.state.keepAliveOn);
    check('"next" after a stop does nothing', (await w.ctl.next(3)).refusal === 'stopped');
    const n = w.sent.length;
    await w.run(3000);
    check('after the stop nothing more is sent', w.sent.length === n);
}

{
    const w = world({ release: 'diag' });
    await w.run(300);
    w.ctl.arm(idle);
    await w.ctl.next(1);
    const st = await w.ctl.stop('operator');
    check('a datalog that keeps the session: the second rung (end the diagnostic mode) brings it back', st.phase === 'stopped' && st.releasedBy === 'diagnosticEnded', st.message);
}

{
    const w = world({ release: 'never' });
    await w.run(300);
    w.ctl.arm(idle);
    await w.ctl.next(1);
    const st = await w.ctl.stop('operator');
    check('an override that never drops: the map\'s angle is sent and the screen says so', st.phase === 'mapFollow' && /キーを OFF/.test(st.message), st.message);
    await w.run(5000);
    const follow = w.sent.filter(s => s.follow);
    check('following the map ramps back to the map angle', follow.length > 0 && w.car.pos.intake === 20, `intake at ${w.car.pos.intake}`);
    w.ctl.dispose();
    check('dispose leaves no timer', w.timers.size === 0);
}

{
    const w = world({ lambda: 1.0 });
    await w.run(300);
    w.ctl.arm(idle);
    await w.ctl.next(1);
    w.car.lambda = 1.2;
    await w.run(300);
    await w.run(4000);
    check('lean while holding stops by itself and confirms the return', w.ctl.state.stopReason === 'lean' && w.ctl.state.phase === 'stopped' && w.timers.size === 0, w.ctl.state.message);
}

{
    const w = world({ refuseAt: 3 });
    await w.run(300);
    w.ctl.arm(idle);
    const r = await w.ctl.next(1);
    await w.run(4000);
    check('a refusal from the DME mid-ramp stops, with the DME\'s words', !r.ok && w.ctl.state.stopReason === 'refused' && /作動条件/.test(w.ctl.state.message) && w.sent.length === 3 && w.timers.size === 0);
}

{
    const w = world({ throwAt: 2 });
    await w.run(300);
    w.ctl.arm(idle);
    const r = await w.ctl.next(1);
    await w.run(4000);
    check('an exception mid-ramp goes through the same stop', !r.ok && w.ctl.state.stopReason === 'exception' && w.timers.size === 0);
}

{
    const w = world({ ignore: true });
    await w.run(300);
    w.ctl.arm({ kind: 'idle', steps: [{ n: 1, intake: 26, exhaust: null, moveMaxRo: 5 }] });
    const r = await w.ctl.next(1);
    check('a small command the cams never follow times out as a stop, and says why', !r.ok && w.ctl.state.stopReason === 'arrivalTimeout' && /bit 2/.test(w.ctl.state.message), w.ctl.state.message);
    check('...with no timer left', w.timers.size === 0);
}

{
    const w = world({ ignore: true });
    await w.run(300);
    w.ctl.arm(idle);
    const r = await w.ctl.next(1);
    check('a large command the cams never follow stops on the cam gap before the gap reaches 10°', !r.ok && w.ctl.state.stopReason === 'camGap'
        && Math.max(...w.sent.map(x => x.a)) - 20 <= 9, `last sent ${w.sent.at(-1)?.a}`);
}

{
    const w = world();
    await w.run(300);
    w.ctl.arm(idle);
    await w.ctl.next(1);
    w.io.quiet = true;
    w.ctl.onLinkLost();
    await w.run(200);
    check('a lost link stops the keep-alive and says the return cannot be confirmed from here', w.ctl.state.stopReason === 'linkLost' && w.timers.size === 0 && /確かめられません/.test(w.ctl.state.message)
        && w.ctl.state.seenLater === null);
    // The link is back and a record runs again: the samples say what the car did (2026-12-23).
    await w.run(2600);
    w.io.quiet = false;
    await w.run(300);
    check('…and when samples come again, two in a row with no override and the cams on the map are "seen back later"', w.ctl.state.phase === 'stopped' && w.ctl.state.seenLater === 'back'
        && w.ctl.state.releasedBy === null && /戻っていることを確かめました/.test(w.ctl.state.message), w.ctl.state.message);
}

{
    // A car that keeps the command when nothing reaches it: seen when the samples come again, and
    // the diagnostic mode is ended then.
    const w = world({ release: 'diag' });
    await w.run(300);
    w.ctl.arm(idle);
    await w.ctl.next(1);
    w.io.quiet = true;
    w.ctl.onLinkLost();
    await w.run(3000);
    const heldWhileAway = w.car.cmd.intake !== null;
    w.io.quiet = false;
    await w.run(300);
    const sawHeld = w.ctl.state.seenLater;
    await w.run(400);
    check('a car still holding the cam when samples come again has its diagnostic mode ended, and the account says so', heldWhileAway && (sawHeld === 'held' || sawHeld === 'heldThenBack')
        && w.car.cmd.intake === null && w.ctl.state.seenLater === 'heldThenBack' && /診断モードを終えました/.test(w.ctl.state.message), `${sawHeld} → ${w.ctl.state.seenLater}: ${w.ctl.state.message}`);
}

{
    const w = world({ release: 'diag' });
    await w.run(300);
    w.ctl.arm(idle);
    await w.ctl.next(1);
    w.io.quiet = true;
    w.ctl.onRecordEnded();
    await w.run(200);
    check('the record ending while held ends the diagnostic mode, and says the return was not seen', w.ctl.state.stopReason === 'recordEnded'
        && w.car.cmd.intake === null && w.timers.size === 0 && /確かめていません/.test(w.ctl.state.message));
}

{
    const w = world({ speed: 40 });
    await w.run(300);
    check('a plan is not armed while moving', w.ctl.arm(idle).refusal === 'notParked');
    w.car.speed = 0;
    await w.run(200);
    w.ctl.markIdleTestPassed();
    const drive = { kind: 'drive', steps: [{ n: 1, intake: 30, exhaust: null, moveMaxRo: 20, at: { rpm: 2000, ro: 15 } }] };
    check('after the idle test a driving plan arms parked', w.ctl.arm(drive).ok);
    w.car.speed = 60;
    const r = await w.ctl.next(1);
    check('and its step is sent while driving, inside the plan', r.ok && inPlan(w.sent, drive, { intake: 20, exhaust: 10 }));
    check('a plan cannot be re-armed while something is commanded', w.ctl.arm(drive).refusal === 'notIdle');
    await w.ctl.stop();
}

{
    const w = world();
    await w.run(300);
    w.ctl.arm(idle);
    const stopNow = await w.ctl.stop('operator');
    check('stop before anything was sent: nothing to release, no timer', stopNow.phase === 'stopped' && stopNow.releasedBy === 'none' && w.timers.size === 0 && w.sent.length === 0);
}

// ── the plan limits, with the defaults (design §11.1; independent review 2026-12-21) ──────────
console.log('\n-- the plan limits');
{
    const D = {};   // the defaults: 15 degrees from the map, 5 degrees a step without a simulation, 10 % a step and +15 % in all with one
    const w = world({ opts: D });
    await w.run(300);
    check('an angle more than 15 degrees from the car\'s map is refused', w.ctl.arm(idle).refusal === 'outsideWindow', w.ctl.state.message);
    check('without a simulation, a step of more than 5 degrees is refused',
        w.ctl.arm({ kind: 'idle', steps: [{ n: 1, intake: 26, exhaust: null, moveMaxRo: 5 }] }).refusal === 'stepTooLarge', w.ctl.state.message);
    check('...and 5 degrees, then 5 more, arms',
        w.ctl.arm({ kind: 'idle', steps: [{ n: 1, intake: 25, exhaust: null, moveMaxRo: 5 }, { n: 2, intake: 30, exhaust: null, moveMaxRo: 5 }] }).ok);
    w.ctl.markIdleTestPassed();
    const at = { rpm: 3100, ro: 30 };
    check('a driving step that names no place is refused',
        w.ctl.arm({ kind: 'drive', steps: [{ n: 1, intake: 25, exhaust: null, moveMaxRo: 5 }] }).refusal === 'noPoint');
    check('with a simulation, a step that changes the air by more than 10 % is refused',
        w.ctl.arm({ kind: 'drive', steps: [{ n: 1, intake: 32, exhaust: null, moveMaxRo: 5, at, expectedPct: { min: 8, max: 12 } }] }).refusal === 'stepTooLarge', w.ctl.state.message);
    check('...and a plan that ends more than +15 % above the map is refused',
        w.ctl.arm({ kind: 'drive', steps: [
            { n: 1, intake: 26, exhaust: null, moveMaxRo: 5, at, expectedPct: { min: 5, max: 8 } },
            { n: 2, intake: 32, exhaust: null, moveMaxRo: 5, at, expectedPct: { min: 10, max: 16 } },
        ] }).refusal === 'totalTooLarge', w.ctl.state.message);
    check('...and a 12-degree move in two steps of 5 % and 9 % arms (the simulation, not the degrees, sets the size)',
        w.ctl.arm({ kind: 'drive', steps: [
            { n: 1, intake: 26, exhaust: null, moveMaxRo: 5, at, expectedPct: { min: 3, max: 5 } },
            { n: 2, intake: 32, exhaust: null, moveMaxRo: 5, at, expectedPct: { min: 6, max: 9 } },
        ] }).ok, w.ctl.state.message);
    const full = { kind: 'drive', steps: [{ n: 1, intake: 20, exhaust: null, moveMaxRo: 5, at: { rpm: 3100, ro: 100 }, expectedPct: { min: 0, max: 0 } },
        { n: 2, intake: 25, exhaust: null, moveMaxRo: 5, at: { rpm: 3100, ro: 100 }, expectedPct: { min: 2, max: 4 } }] };
    check('a full-load step is refused until the same cam was compared at part load in that band of rpm (part load first, full load last)', w.ctl.arm(full).refusal === 'partLoadFirst', w.ctl.state.message);
    const wx = world({ opts: D, partLoad: (cam, rpm) => cam === 'exhaust' && rpm === 3100 });
    await wx.run(300);
    wx.ctl.markIdleTestPassed();
    check('...the other cam compared there does not count', wx.ctl.arm(full).refusal === 'partLoadFirst', wx.ctl.state.message);
    const w2 = world({ opts: D, partLoad: (cam, rpm) => cam === 'intake' && rpm === 3100 });
    await w2.run(300);
    w2.ctl.markIdleTestPassed();
    check('...and arms once it was (the map\'s own angle needs none)', w2.ctl.arm(full).ok, w2.ctl.state.message);
    check('going back to the map\'s own angle from +9 % and on to another step is not held to the step size (a stop goes back at once too)',
        w2.ctl.arm({ kind: 'drive', steps: [
            { n: 1, intake: 20, exhaust: null, moveMaxRo: 5, at, expectedPct: { min: 0, max: 0 } },
            { n: 2, intake: 26, exhaust: null, moveMaxRo: 5, at, expectedPct: { min: 6, max: 9 } },
            { n: 3, intake: 32, exhaust: null, moveMaxRo: 5, at, expectedPct: { min: 10, max: 14.5 } },
            { n: 4, intake: 20, exhaust: null, moveMaxRo: 5, at, expectedPct: { min: 0, max: 0 } },
        ] }).ok, w2.ctl.state.message);
    const w3 = world({ opts: D, noMap: true });
    await w3.run(300);
    check('with no map read, nothing is armed', w3.ctl.arm({ kind: 'idle', steps: [{ n: 1, intake: 25, exhaust: null, moveMaxRo: 5 }] }).refusal === 'noMap');
}

console.log('\n-- letting go by itself');
{
    const plan = { kind: 'drive', steps: [{ n: 1, intake: 25, exhaust: null, moveMaxRo: 20, at: { rpm: 3100, ro: 30 } }] };
    const w = world({ opts: {} });
    await w.run(300);
    w.ctl.markIdleTestPassed();
    w.ctl.arm(plan);
    w.car.speed = 80; w.car.rpm = 3000; w.car.load = 10;
    await w.run(200);
    await w.ctl.next(1);
    w.car.load = 30;
    await w.run(500);
    check('inside the step\'s range of engine speed the angle is held', w.ctl.state.phase === 'holding', w.ctl.state.message);
    w.car.load = 5; w.car.rpm = 4200;
    await w.run(500);
    check('...and off the throttle a higher engine speed lets nothing go (the cams are moved there)', w.ctl.state.phase === 'holding', w.ctl.state.message);
    w.car.load = 30;
    await w.run(300);
    await w.run(4000);
    check('under load above the step\'s range (its point + 800 rpm) the angle is let go', w.ctl.state.stopReason === 'rpmLimit' && w.ctl.state.phase === 'stopped', w.ctl.state.message);
}
{
    const w = world({ opts: {} });
    await w.run(300);
    w.ctl.arm({ kind: 'idle', steps: [{ n: 1, intake: 25, exhaust: null, moveMaxRo: 5 }] });
    await w.ctl.next(1);
    check('(holding)', w.ctl.state.phase === 'holding');
    // The DME lets go by itself while this side still sends its keep-alive.
    w.link.keepAlive = async () => true;
    w.car.cmd = { intake: null, exhaust: null };
    w.car.lastKa = -1e9;
    await w.run(400);
    await w.run(4000);
    check('the DME dropping the hold while this side still holds is a stop, said as such',
        w.ctl.state.stopReason === 'overrideLost' && /DME 側で指令が解除されていました/.test(w.ctl.state.message) && w.timers.size === 0, w.ctl.state.message);
}
{
    const w = world({ release: 'never', opts: {} });
    await w.run(300);
    w.ctl.arm({ kind: 'idle', steps: [{ n: 1, intake: 25, exhaust: null, moveMaxRo: 5 }] });
    await w.ctl.next(1);
    const stopping = w.ctl.stop('operator');
    await w.run(500);
    w.ctl.onLinkLost();
    const st = await stopping;
    check('a link lost while the return is being checked ends as "not confirmed", not as "the hold did not drop"',
        st.phase === 'stopped' && st.releasedBy === null && /確かめられていません/.test(st.message) && !/指令が解除されませんでした/.test(st.message) && w.timers.size === 0, st.message);
}

console.log('\n-- what a sample counts as (camStateOf)');
{
    const cmd = { intake: 25, exhaust: null };
    const none = { intake: null, exhaust: null };
    check('held: the commanded cam\'s bit is up and its angle is at the command; the other is on the map',
        camStateOf(R(0, 25, 20, 10, 10, OV, 0), cmd) === 'held');
    check('not held once the bit is down, whatever the controller believes', camStateOf(R(0, 25, 20, 10, 10, 0, 0), cmd) === null);
    check('not held while the angle is still on its way', camStateOf(R(0, 21, 20, 10, 10, OV, 0), cmd) === null);
    check('on the map: nothing commanded, both bits down, both angles at the map\'s', camStateOf(R(0, 20.5, 20, 10, 10), none) === 'free');
    check('not on the map while a bit is still up', camStateOf(R(0, 20, 20, 10, 10, OV), none) === null);
    check('not on the map while an angle is still returning', camStateOf(R(0, 26, 20, 10, 10), none) === null);
    check('a sample without the cam values counts as neither', camStateOf({ rpm: 3000 }, none) === null && camStateOf({ rpm: 3000 }, cmd) === null);
}

console.log('\n[a simulation file\'s test cell as a plan: the file\'s own steps, nothing made up (2026-12-21)]');
{
    // The numbers of the first real file (version 3, 2026-12-18), which only the PC holds
    // (verify:vanos-study reads the file itself there): intake 70 / 85 / 100 / 70 at 3,100 rpm, full
    // load, simulated at +7.4..+12.9 % and +11.9..+26.1 %; at 3,700 rpm 85 is −12.7..−8.0 %.
    const { planFor, orderTestCells } = await import('../src/lib/vanos/estimateV2.ts');
    const cell = (rpm, steps, ro = 100, cam = 'intake') => ({ rpm, ro, cam, hold_ro_min: ro >= 85 ? 85 : ro - 2, hold: '', car_angles: { intake: 70, exhaust: 87 },
        steps: [{ angle_display: 70, role: 'reference', expected: null }, ...steps.map(([a, lo, hi]) => ({ angle_display: a, role: 'test', expected: lo === null ? null : { min_pct: lo, max_pct: hi } })), { angle_display: 70, role: 'reference', expected: null }] });
    const est = { test: { move_max_ro: 5 } };
    const p = planFor(est, cell(3100, [[85, 7.4, 12.9], [100, 11.9, 26.1]]));
    check('3,100 rpm full load, +15° at +12.9 %: over the 10 % a step, so it is left out and named, and so is the step after it; no step is put in between',
        JSON.stringify(p.steps.map(st => st.intake)) === '[0]' && p.leftOut.length === 2 && /85/.test(p.leftOut[0]) && /PC の計算/.test(p.leftOut[0]) && /100/.test(p.leftOut[1]), JSON.stringify(p.leftOut));
    const q = planFor(est, cell(3700, [[85, -12.7, -8.0]]));
    check('3,700 rpm: a fall of 12.7 % at once is left out too', q.steps.length === 1 && q.leftOut.length === 1);
    const inside = planFor(est, cell(3100, [[75, 2.1, 4.0], [80, 4.9, 8.3], [85, 7.4, 12.9]], 30));
    check('steps the desk computed inside the limits (5° at a time) are the plan as they are: 0 → 5 → 10 → 15 → 0 °KW, each with its own computed range',
        JSON.stringify(inside.steps.map(st => [st.intake, st.expectedPct?.max])) === '[[0,0],[5,4],[10,8.3],[15,12.9],[0,0]]' && inside.leftOut === undefined && inside.steps.every(st => st.at.ro === 30 && !/間/.test(st.label)),
        JSON.stringify(inside.steps.map(st => [st.intake, st.expectedPct?.max])));
    const far = planFor(est, cell(3100, [[75, 1, 2], [90, 3, 5]], 30));
    check('a step further than 15° from the car\'s map is left out and named', JSON.stringify(far.steps.map(st => st.intake)) === '[0,5,0]' && far.leftOut.length === 1 && /15 度/.test(far.leftOut[0]));
    const over = planFor(est, cell(3100, [[75, 4, 8], [80, 9, 15.5]], 30));
    check('a step simulated above +15 % is left out and named', JSON.stringify(over.steps.map(st => st.intake)) === '[0,5,0]' && /\+15 %/.test(over.leftOut[0]));
    const noSim = planFor(est, cell(2400, [[75, null, null]], 20));
    check('a step the file did not compute stays one step without a range (the controller then holds it to 5° a step)', JSON.stringify(noSim.steps.map(st => [st.intake, st.expectedPct])) === JSON.stringify([[0, { min: 0, max: 0 }], [5, null], [0, { min: 0, max: 0 }]]));

    // The order PLAN offers the file's cells in: from today's checks (the driven region crossed with
    // the simulation's cells), part load first, full load last.
    const E = { test: { move_max_ro: 5, cells: [cell(3100, [[75, 1, 2]]), cell(3100, [[75, 1, 2]], 30), cell(3500, [[75, 1, 2]], 45), cell(3000, [[82, 1, 2]], 20, 'exhaust'), cell(3900, [[75, 1, 2]])] } };
    const eff = (rpm, ro, effect) => ({ rpm, ro, effect });
    const none = orderTestCells(E, null);
    check('before the usual road was driven and read, no cell is offered', none.every(o => !o.today.offered && o.today.why === 'noBaseline'));
    const today = {
        possible: [{ cell: eff(3000, 20, 9), form: 'hold' }, { cell: eff(3100, 100, 5), form: 'pull', gear: 5 }, { cell: eff(3100, 30, 3), form: 'hold' }],
        notPossible: [{ cell: eff(3500, 45, 6), reason: 'notDriven' }, { cell: eff(3900, 100, 4), reason: 'pullsTooFast', gear: 4 }],
        proposals: [{ cell: eff(3900, 100, 4), gear: 5 }], wanted: [],
    };
    const ord = orderTestCells(E, today);
    check('offered: the part-load cells first in the list\'s order (3,000/20 exhaust, 3,100/30), then full load 3,100; then the ones today\'s driving does not reach',
        JSON.stringify(ord.map(o => `${o.cell.rpm}/${o.cell.ro}${o.today.offered ? '' : '×'}`)) === '["3000/20","3100/30","3100/100","3500/45×","3900/100×"]', JSON.stringify(ord.map(o => `${o.cell.rpm}/${o.cell.ro}${o.today.offered ? '' : '×'}`)));
    check('a cell not driven says so; a full-load cell crossed too fast names the gear to drive it in', ord[3].today.why === 'notDriven' && ord[4].today.why === 'pullsTooFast' && ord[4].today.proposedGear === 5);
    check('a full-load cell of the file (RO 100) is the list\'s full-load cell of that rpm; a cell the list does not have is not offered',
        ord[2].today.offered && ord[2].today.form === 'pull' && orderTestCells({ test: { cells: [cell(2000, [[75, 1, 2]], 30)] } }, today)[0].today.why === 'notInResults');
}

console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
