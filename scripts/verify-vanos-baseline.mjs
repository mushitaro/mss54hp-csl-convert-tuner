/**
 * VANOS step 0 (Motion M2, 2026-12-18): where the drives went, counted in three tiers, and what can
 * be checked with the way the driver drove.
 *
 *   the region    the driven-region code ported from OpenWAM gives the same answers here: the cell of
 *                 a sample, passes and stays, a gap breaking a stay and a pull, gears, a tip-in pull's
 *                 full-load part, holds, merging runs and refusing different axes;
 *   the tiers     passed ⊇ VE-usable ⊇ model-usable, cell by cell. VE-usable is TUNER's filter, matched
 *                 by timestamp; each model condition fails a sample on its own and is counted under
 *                 its own reason; a slow-lane channel read one sample in eight still counts while
 *                 recent, and stops counting when stale;
 *   the runs      leaving a run out takes its samples out of every count and lists it with its
 *                 reason; putting it back gives exactly the counts before (review answer 04);
 *   the checks    a part-load cell with VE-usable samples is a hold with passes per setting; one
 *                 passed through with none kept is "none usable"; a full-load cell crossed by a 5th
 *                 gear acceleration (~180 rpm/s) is a pull, two per setting (the λ integrator can be
 *                 read only that slowly, D9 and D13); one crossed only in 3rd (~520 rpm/s) or 4th
 *                 (~280 rpm/s) is refused as too fast and proposed in 5th, at the rate scaled by
 *                 the ratio squared; C2 and D2 disagreeing makes a cell measure-only; a cell off the
 *                 binary's breakpoints is refused; biggest effect first.
 *
 * And when they are on this PC, two kinds of real drive:
 *   - OpenWAM's four drives of 2026-07-17/18 (the ones the region code was written on): gears 1-4,
 *     115 km/h top speed — the same as OpenWAM's own test;
 *   - TUNER's archived VE drives (archive/d1, gitignored): the three tiers over a whole run through
 *     the real filter and the real rf_korr annotation, nested in every cell, and a run left out and
 *     put back. Read, never copied.
 *
 *     node --experimental-strip-types --import ./scripts/ts-resolve.mjs scripts/verify-vanos-baseline.mjs
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    drivenRegion, gearOf, mergeRegions, nearestIndex, REGION_DEFAULTS, slope,
} from '../src/lib/vanos/drivenRegion.ts';
import { tierRun, buildBaseline, setExcluded, MODEL_REASONS } from '../src/lib/vanos/baseline.ts';
import { todaysChecks, cellEffects } from '../src/lib/vanos/checks.ts';

let failed = 0;
function check(name, ok, detail = '') {
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  (${detail})` : ''}`);
    if (!ok) failed++;
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const here = fileURLToPath(new URL('.', import.meta.url));

/** kf_rf_soll's axes as the app labels them (constants.ts AXIS_RPM / AXIS_LOAD). */
const AXES = {
    rpm: [600, 870, 1100, 1300, 1400, 1600, 1800, 2100, 2200, 2400, 2700, 2900, 3100, 3900, 4600, 5300, 6300, 6900, 7300, 7900],
    ro: [0.1, 0.15, 0.2, 0.39, 0.61, 0.81, 1.0, 1.1, 1.2, 1.39, 1.61, 2.39, 3.2, 5.0, 7.5, 10.01, 14.99, 20.0, 25.0, 30.0, 45.0, 64.99, 85.01, 100.0],
};
const col = rpm => AXES.rpm.indexOf(rpm);
const row = ro => AXES.ro.indexOf(ro);
const sample = (t, rpm, ro, speed, usable = true) => ({ t, rpm, ro, speed, usable });
const speedIn = (gear, rpm) => (rpm / 1000) * REGION_DEFAULTS.gearing.kmhPerKrpmAtRatio1 / REGION_DEFAULTS.gearing.ratios[gear - 1];

console.log('[the region — ported from OpenWAM, same answers]');
{
    check('exact breakpoint', nearestIndex(AXES.rpm, 3100) === col(3100));
    check('between 3100 and 3900 goes to the nearer', nearestIndex(AXES.rpm, 3400) === col(3100) && nearestIndex(AXES.rpm, 3600) === col(3900));
    check('a tie goes to the lower', nearestIndex([10, 20], 15) === 0);
    check('NaN has no cell', nearestIndex(AXES.rpm, NaN) === -1);
    let gearsOk = true;
    for (let g = 1; g <= 6; g++) if (gearOf(3000, speedIn(g, 3000), REGION_DEFAULTS) !== g) gearsOk = false;
    check('each gear is found from its own speed', gearsOk);
    check('a clutch slip between gears is no gear', gearOf(3000, (speedIn(2, 3000) + speedIn(3, 3000)) / 2, REGION_DEFAULTS) === null);
    check('slope of a line', near(slope([0, 1, 2], [100, 500, 900]), 400, 1e-9));

    const v = speedIn(4, 2900);
    const s = [
        sample(0.0, 2900, 30, v), sample(0.5, 2900, 30, v), sample(1.0, 2900, 30, v, false),
        sample(1.5, 3900, 30, v),
        sample(2.0, 2900, 30, v), sample(2.5, 2900, 30, v),
        sample(10.0, 2900, 30, v), sample(10.5, 2900, 30, v),
    ];
    const r = drivenRegion(s, AXES);
    const c = r.cells.find(x => x.row === row(30) && x.col === col(2900));
    check('a cell counts samples, usable apart, and three passes (leaving and a gap both start one)',
        c.samples === 7 && c.usable === 6 && c.passes === 3, JSON.stringify(c));
    check('the longest stay is the first, 1.0 s, and the gap is not time in the cell',
        near(c.longestStayS, 1.0, 1e-9) && near(c.totalS, 2.5, 1e-9));

    const p = [];
    let t = 0;
    for (let rpm = 2400; rpm <= 4200; rpm += 175) { p.push(sample(t, rpm, 100, speedIn(4, rpm))); t += 0.426; }
    p.push(sample(t, 3000, 20, speedIn(5, 3000))); t += 0.426;
    for (let k = 0; k < 12; k++) { p.push(sample(t, 3000, 20 + (k % 2), speedIn(5, 3000))); t += 0.426; }
    const rp = drivenRegion(p, AXES);
    const p4 = rp.pulls.filter(x => x.gear === 4);
    check('one full-load pull in 4th at the constructed rate', p4.length === 1 && near(p4[0].rpmPerS, 175 / 0.426, 0.5)
        && p4[0].fullLoad?.startRpm === 2400);
    const tipIn = drivenRegion([2000, 2100, 2300, 2700, 3100, 3500].map((rpm, k) => sample(k * 0.5, rpm, k < 2 ? 30 : 100, speedIn(3, rpm))), AXES).pulls[0];
    check('a tip-in pull reports its full-load part apart', tipIn?.fullLoad?.startRpm === 2300 && near(tipIn.fullLoad.rpmPerS, 800, 1e-6));
    check('a hold of ~5 s in 5th', rp.holds.some(h => h.gear === 5 && near(h.seconds, 12 * 0.426, 1e-6)));
    let threw = false;
    try { mergeRegions([r, drivenRegion([sample(0, 2900, 30, 60)], { rpm: [1000, 2900], ro: [30] })]); } catch { threw = true; }
    check('runs on different axes are refused, never re-binned', threw);

    // The five faults the independent review found in this code (2026-12-21).
    // A road speed read once in 32 samples and carried between (the VE profile): a 3rd-gear pull.
    const carried = [];
    for (let k = 0, held = 0; k < 20; k++) {
        const rpm = 2400 + k * 170;
        if (k % 32 === 0) held = speedIn(3, rpm);
        carried.push(sample(k * 0.35, rpm, 100, held));
    }
    const rc = drivenRegion(carried, AXES);
    check('a carried road speed names no wrong gear: once the rpm has moved 8 % from where it was read, the gear is not judged',
        rc.gears.every(g => g.gear === 3) && rc.pulls.every(x => x.gear === 3), JSON.stringify(rc.gears.map(g => [g.gear, g.samples])));
    const fresh = drivenRegion(carried.map(x => ({ ...x, speed: speedIn(3, x.rpm) })), AXES);
    check('...and with the speed read on every sample the same pull is one pull in 3rd, end to end',
        fresh.pulls.length === 1 && fresh.pulls[0].gear === 3 && fresh.pulls[0].startRpm === 2400 && fresh.pulls[0].endRpm === 2400 + 19 * 170);
    const cruise = drivenRegion(Array.from({ length: 12 }, (_, k) => sample(k * 0.35, 3000 + (k % 2) * 20, 20, speedIn(5, 3000))), AXES);
    check('...a steady cruise at one speed is still judged', cruise.gears.length === 1 && cruise.gears[0].gear === 5 && cruise.gears[0].samples === 12);
    // A hold that begins while pulling away (under 10 km/h).
    const away = [sample(0, 1200, 20, 6), ...Array.from({ length: 14 }, (_, k) => sample(0.4 + k * 0.4, 2000, 20, speedIn(2, 2000)))];
    check('a hold that follows a sample under 10 km/h is kept (it used to be dropped whole)',
        drivenRegion(away, AXES).holds.some(h => near(h.seconds, 13 * 0.4, 1e-6)));
    // One sample 20 rpm under the one before.
    const dip = [2400, 2600, 2800, 2780, 3000, 3200, 3400].map((rpm, k) => sample(k * 0.4, rpm, 100, speedIn(4, rpm)));
    const dipPulls = drivenRegion(dip, AXES).pulls;
    check('a 20 rpm dip does not cut a pull in two', dipPulls.length === 1 && dipPulls[0].startRpm === 2400 && dipPulls[0].endRpm === 3400, JSON.stringify(dipPulls.map(x => [x.startRpm, x.endRpm])));
    check('...a real fall of 200 rpm still ends it',
        drivenRegion([2400, 2800, 3200, 3000, 3400, 3800].map((rpm, k) => sample(k * 0.4, rpm, 100, speedIn(4, rpm))), AXES).pulls.map(x => `${x.startRpm}-${x.endRpm}`).join() === '2400-3200,3000-3800');
    // Two samples with the same time stamp.
    const same = [0, 0.4, 0.4, 0.8, 1.2, 1.6].map((tt, k) => sample(tt, 2400 + k * 150, 100, speedIn(4, 2400 + k * 150)));
    check('two samples with one time stamp do not end a pull', drivenRegion(same, AXES).pulls.length === 1);
    // A full-load part of two samples.
    const two = [2000, 2200, 2400, 2600, 2800, 3000].map((rpm, k) => sample(k * 0.4, rpm, k >= 4 ? 100 : 40, speedIn(4, rpm)));
    check('a full-load part of two samples is not a full-load pull (its rate would be planned on)', drivenRegion(two, AXES).pulls[0]?.fullLoad === null);
}

// ── A synthetic run in TUNER's own sample shape ──────────────────────────────────────────────────
/** A VE-profile sample: cams every sample, block 19 (tank vent, freeze) one sample in eight. */
function point(i, over = {}) {
    const p = {
        time: i * 0.35, rpm: 2900, rawLoad: 30, vehicleSpeed: speedIn(4, 2900),
        stft1: 1.02, stft2: 1.04, exhaustTemp: 640,
        evan1Ist: 10, evanSoll: 10.5, avan1Ist: 30, avanSoll: 29,
    };
    if (i % 8 === 0) { p.tankVent = 0; p.lambdaFreeze = 0; }
    return { ...p, ...over };
}
const loadOf = p => p.correctedLoad ?? p.rawLoad;
const annotate = (raw, open = false) => raw.map(p => ({ ...p, correctedLoad: p.rawLoad, rfKorrGateOpen: open }));

console.log('\n[the tiers]');
{
    const raw = Array.from({ length: 40 }, (_, i) => point(i));
    const all = tierRun(raw, annotate(raw), loadOf);
    check('a clean run is model-usable throughout, block 19 one in eight notwithstanding', all.every(s => s.usable && s.model), JSON.stringify(all.find(s => !s.model)));
    check('the lambda feedback is the mean of the two banks', near(all[0].lambda, 1.03, 1e-12));

    const kept = annotate(raw).filter((_, i) => i % 2 === 0);
    const half = tierRun(raw, kept, loadOf);
    check('VE-usable is what TUNER kept, matched by timestamp', half.filter(s => s.usable).length === 20);
    check('a sample TUNER dropped is not model-usable and carries no model reason', half.filter(s => !s.usable).every(s => !s.model && s.reasons.length === 0));

    const one = (over, annotateOver = {}) => {
        const r = [point(0), point(1, over)];
        const a = annotate(r).map((p, i) => (i === 1 ? { ...p, ...annotateOver } : p));
        return tierRun(r, a, loadOf)[1];
    };
    const expect = (name, s, reason) => check(name, !s.model && s.reasons.includes(reason), JSON.stringify(s.reasons));
    expect('rf_korr gate open', one({}, { rfKorrGateOpen: true }), 'rfKorrOpen');
    expect('no rf_korr verdict', one({}, { rfKorrGateOpen: undefined }), 'rfKorrUnknown');
    expect('an intake cam 3° from its target', one({ evan1Ist: 13.6 }), 'camNotArrived');
    expect('an exhaust cam 3° from its target', one({ avan1Ist: 32.1 }), 'camNotArrived');
    expect('a cam reading missing', one({ avanSoll: undefined }), 'camMissing');
    expect('no exhaust temperature', one({ exhaustTemp: undefined }), 'egtMissing');

    // Block 19 read once at t = 0 and never again: recent for 5 s, then stale.
    const sparse = Array.from({ length: 30 }, (_, i) => { const p = point(i); if (i > 0) { delete p.tankVent; delete p.lambdaFreeze; } return p; });
    const st = tierRun(sparse, annotate(sparse), loadOf);
    const at = sec => st.find(s => near(s.t, sec, 0.01));
    check('a slow-lane reading 4.9 s old still counts', at(4.9).model);
    check('6.0 s old it does not, and both slow channels say so',
        !at(6.3).model && at(6.3).reasons.includes('tankVentMissing') && at(6.3).reasons.includes('lambdaFreezeMissing'));
    const purging = Array.from({ length: 10 }, (_, i) => point(i, i % 8 === 0 ? { tankVent: 2.5 } : {}));
    check('a purging valve (TETV > 0) fails until the next reading', tierRun(purging, annotate(purging), loadOf).every(s => s.reasons.includes('tankVentOpen')));
}

console.log('\n[the runs]');
{
    const runA = Array.from({ length: 60 }, (_, i) => point(i));
    const runB = Array.from({ length: 30 }, (_, i) => point(i, { rpm: 2400, avan1Ist: i % 3 === 0 ? 40 : 30 }));
    const runC = Array.from({ length: 20 }, (_, i) => point(i, { rawLoad: 14.99 }));
    const runs = [
        { run: 1, samples: tierRun(runA, annotate(runA), loadOf) },
        { run: 2, samples: tierRun(runB, annotate(runB).filter((_, i) => i % 5 !== 0), loadOf) },
        { run: 3, samples: tierRun(runC, annotate(runC, true), loadOf) },
    ];
    const before = buildBaseline(runs, AXES);
    const nested = before.cells.every(c => c.samples >= c.usable && c.usable >= c.model);
    check('every cell: passed ≥ VE-usable ≥ model-usable', nested);
    check('totals add up over three runs', before.passed === 110 && before.veUsable === 104, `${before.passed} ${before.veUsable}`);
    const c2400 = before.cells.find(c => c.col === col(2400));
    check('run 2: 24 VE-usable, of which the 8 with the exhaust cam 10° off are not model-usable',
        c2400.usable === 24 && c2400.model === 16, JSON.stringify(c2400));
    check('run 3 is all rf_korr-open: its cell has VE-usable samples and no model-usable ones',
        before.cells.find(c => c.row === row(14.99)).model === 0 && before.reasons.rfKorrOpen === 20);
    check('every reason is a known one', Object.keys(before.reasons).every(r => MODEL_REASONS.includes(r)));

    const out = setExcluded(runs, 2, '途中で戻した');
    const without = buildBaseline(out, AXES);
    check('leaving run 2 out takes its cell away and lists it with the reason',
        !without.cells.some(c => c.col === col(2400)) && without.excluded.length === 1 && without.excluded[0].reason === '途中で戻した'
        && without.included.join() === '1,3');
    check('the run is not deleted', out.length === 3 && out[1].samples === runs[1].samples);
    const back = buildBaseline(setExcluded(out, 2, null), AXES);
    check('putting it back gives exactly the counts before', JSON.stringify(back) === JSON.stringify(before));
}

console.log('\n[the checks]');
{
    // Part load: one hold cell driven with VE-usable samples (2900 × 30 %), one passed with none kept
    // (2900 × 25 %), one never reached (2100 × 30 %). Full load: 3100 crossed by a 5th-gear pull at
    // ~180 rpm/s, 2400 crossed only by a 3rd-gear pull at ~520 rpm/s, 3900 only by a 4th-gear pull
    // at ~280 rpm/s, 1800 never.
    const period = 0.35;
    const raw = [];
    let t = 0;
    const push = (rpm, ro, gear, usable = true) => { raw.push({ ...point(0), time: t, rpm, rawLoad: ro, vehicleSpeed: speedIn(gear, rpm), keep: usable }); t += period; };
    for (let k = 0; k < 10; k++) push(2900, 30, 4);                // pass 1, 10 usable
    push(3900, 30, 4);
    for (let k = 0; k < 6; k++) push(2900, 30, 4);                 // pass 2, 6 usable
    for (let k = 0; k < 5; k++) push(2900, 25, 4, false);          // passed, none kept
    t += 5;
    for (const ro of [44, 52, 45, 56, 46, 58]) push(2500, ro, 4);  // passed with the pedal moving: more than 5 points a sample
    t += 5;
    for (let rpm = 2700; rpm <= 3500; rpm += 180 * period) push(Math.round(rpm), 100, 5);
    t += 5;
    for (let rpm = 2000; rpm <= 2800; rpm += 520 * period) push(Math.round(rpm), 100, 3);
    t += 5;
    for (let rpm = 3600; rpm <= 4300; rpm += 280 * period) push(Math.round(rpm), 100, 4);
    const kept = annotate(raw.filter(p => p.keep));
    const base = buildBaseline([{ run: 1, samples: tierRun(raw, kept, loadOf) }], AXES);

    const fill = (rpm, ro, c2, d2, direction = 'up') => ({
        rpm, ro, table_pct: 50, direction, write_candidate_pct: null,
        angles: { stock: { intake: 70, exhaust: 87 }, proposal: { intake: 76, exhaust: 85 },
            steps: [{ intake: 73, exhaust: 86 }, { intake: 76, exhaust: 85 }, { intake: 76, exhaust: 85 }] },
        estimate: { proposal: { C2: { inlet_gain_pct: c2 }, D2: { inlet_gain_pct: d2 } } },
    });
    const estimate = { fill: { cells: [
        fill(2900, 30, 3.1, 2.4), fill(2900, 25, 1.0, 1.2), fill(2100, 30, 4.0, 3.0),
        fill(3100, 100, 2.5, 2.6), fill(2400, 100, 41, 38), fill(3900, 100, 6, 6), fill(1800, 100, 5, 5),
        fill(1800, 20, 1.19, -2.91, 'split'), fill(3000, 30, 9, 9), fill(3500, 30, 2, 2), fill(2500, 50, 2, 2),
    ] } };
    const effects = cellEffects(estimate);
    check('the effect is the larger of C2 and D2; three settings (two steps and stock)',
        effects[0].effect === 3.1 && effects[0].settings === 3);
    check('C2 and D2 disagreeing makes the cell measure-only', effects.find(e => e.ro === 20).measureOnly);

    const today = todaysChecks(estimate, base, AXES);
    const find = (list, rpm, ro) => list.find(x => x.cell.rpm === rpm && x.cell.ro === ro);
    const hold = find(today.possible, 2900, 30);
    // Part load is read by visits, three per setting (design 0.13): nothing is held. The record came
    // through 2,900 × 30 twice in a way the app could have followed (the second visit loses its
    // first samples to the wait after leaving the range and to starting again).
    check('a driven part-load cell is a pass: 3 visits per setting, 9 for three settings; this record came through twice',
        hold?.form === 'pass' && hold.perSetting === 3 && hold.total === 9 && hold.visitsSeen === 2, JSON.stringify(hold));
    check('a part-load cell passed with the pedal moving (RO more than 5 points a sample) is "not steady": the app could not have followed',
        find(today.notPossible, 2500, 50)?.reason === 'notSteady', JSON.stringify(find(today.notPossible, 2500, 50) ?? find(today.possible, 2500, 50)));
    check('a part-load cell passed through with none kept is "none usable"', find(today.notPossible, 2900, 25)?.reason === 'noUsable');
    check('a part-load cell never reached is "not driven"', find(today.notPossible, 2100, 30)?.reason === 'notDriven');
    const pull = find(today.possible, 3100, 100);
    check('a full-load cell crossed in 5th at ~180 rpm/s is a pull, 2 per setting (map angles included: 6 in all)',
        pull?.form === 'pull' && pull.gear === 5 && pull.perSetting === 2 && pull.total === 6, JSON.stringify(pull));
    const fast = find(today.notPossible, 2400, 100);
    check('crossed only by a 3rd-gear pull at ~520 rpm/s: refused as too fast to read', fast?.reason === 'pullsTooFast' && fast.gear === 3, JSON.stringify(fast));
    const prop = today.proposals.find(p => p.cell.rpm === 2400);
    check('…and proposed in 5th (4th would still be ~280 rpm/s), the rate scaled by (1.00 / 1.67)²',
        prop?.gear === 5 && near(prop.expectedRpmPerS, fast.rpmPerS * (1.0 / 1.67) ** 2, 1e-9), JSON.stringify(prop));
    const fast4 = find(today.notPossible, 3900, 100);
    const prop4 = today.proposals.find(p => p.cell.rpm === 3900);
    check('crossed only by a 4th-gear pull at ~280 rpm/s: too fast as well, proposed in 5th',
        fast4?.reason === 'pullsTooFast' && fast4.gear === 4 && prop4?.gear === 5, JSON.stringify([fast4, prop4]));
    check('a full-load cell no pull crossed is "not driven"', find(today.notPossible, 1800, 100)?.reason === 'notDriven');
    // Counted on the test's own grid: a sample goes to the nearest point of it. The samples at
    // 2,900 rpm are the 2,900 cell's, not the 3,000 cell's 100 rpm away (until 2026-12-22 a point
    // took every sample within 150 rpm and 2 RO, so one drive counted for two cells).
    check('a sample counts for the nearest cell of the test\'s grid only: 3,000 rpm × RO 30 has none of the samples at 2,900',
        find(today.notPossible, 3000, 30)?.reason === 'notDriven', JSON.stringify(find(today.possible, 3000, 30)));
    check('…and one with no sample near it (3,500 rpm, RO 30) is "not driven"', find(today.notPossible, 3500, 30)?.reason === 'notDriven');
    check('biggest effect first', today.possible.every((p, i, a) => i === 0 || a[i - 1].cell.effect >= p.cell.effect));
    check('3,300 rpm at full load was crossed by the 5th-gear pull; 3,700 only by the 4th-gear one, which is too fast',
        today.wanted.find(w => w.rpm === 3300).covered && !today.wanted.find(w => w.rpm === 3700).covered);
}

console.log('\n[OpenWAM\'s four drives of 2026-07-17/18]');
{
    const dir = join(here, '..', '..', 'OpenWAM', 'CSL_Simulator', 'backend', 'app', 'data', 'telemetry');
    const files = existsSync(dir) ? readdirSync(dir).filter(f => /^2026\d{4}_\d{6}\.json$/.test(f)).sort() : [];
    if (files.length !== 4) {
        console.log('  SKIP  OpenWAM\'s telemetry is not beside this checkout');
    } else {
        const regions = files.map(f => {
            const log = JSON.parse(readFileSync(join(dir, f), 'utf8'));
            return drivenRegion(log.samples.map(x => ({ t: x.t, rpm: x.rpm, ro: x.ro, speed: x.speed, usable: true })), AXES);
        });
        const all = mergeRegions(regions);
        const used = all.gears.map(g => g.gear);
        check('gears 1 to 4 are found, as in OpenWAM\'s test', [1, 2, 3, 4].every(g => used.includes(g)), used.join());
        check('top speed 115 km/h, as in OpenWAM\'s test', all.topSpeedKmh === 115, `${all.topSpeedKmh}`);
    }
}

console.log('\n[TUNER\'s archived VE drives]');
{
    const root = join(here, '..', 'archive', 'd1');
    const found = [];
    if (existsSync(root)) {
        for (const day of readdirSync(root).sort()) {
            const d = join(root, day);
            let entries = [];
            try { entries = readdirSync(d); } catch { continue; }
            for (const id of entries) {
                const run = join(d, id, 'run-1.json');
                const bin = join(d, id, 'base.bin');
                if (existsSync(run) && existsSync(bin)) found.push({ day, id, run, bin });
            }
        }
    }
    // The newest drives that carry the cam telegram: the ones the VANOS record is the VE record of.
    const withCams = found.reverse().filter(f => readFileSync(f.run, 'utf8').includes('"avan1Ist"')).slice(0, 2);
    if (!withCams.length) {
        console.log('  SKIP  no archived drive with cam angles on this PC');
    } else {
        const { processLogData } = await import('../src/lib/log-engine/filter.ts');
        const { DEFAULT_FILTER_CONFIG } = await import('../src/lib/log-engine/filterDefaults.ts');
        const { BinaryParser } = await import('../src/lib/binary-engine/parser.ts');
        const { readEgtTables } = await import('../src/lib/ve-calculator/egtTables.ts');
        const { readRfPtKorrCurves } = await import('../src/lib/ve-calculator/chargeTemp.ts');
        const { VECalculator } = await import('../src/lib/ve-calculator/calculator.ts');
        const runs = withCams.map((f, i) => {
            const raw = JSON.parse(readFileSync(f.run, 'utf8'));
            const buf = readFileSync(f.bin);
            const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
            const parser = new BinaryParser(ab);
            const processed = processLogData(raw, `run-${i + 1}`, DEFAULT_FILTER_CONFIG, undefined, parser.readLambdaLimits());
            const usable = new VECalculator().annotateRfKorr(
                parser.getVETable(), processed.data, readEgtTables(ab),
                { curves: readRfPtKorrCurves(ab) }, processed.rawData);
            return { run: i + 1, samples: tierRun(raw, usable, loadOf), day: f.day };
        });
        const b = buildBaseline(runs, AXES);
        console.log(`    ${runs.map(r => `${r.day}: ${r.samples.length} samples`).join(', ')}`);
        console.log(`    passed ${b.passed}, VE-usable ${b.veUsable}, model-usable ${b.model}, in ${b.cells.length} cells; sample period ${b.samplePeriodS?.toFixed(3)} s`);
        console.log(`    not model-usable, by reason: ${Object.entries(b.reasons).filter(([, n]) => n).map(([r, n]) => `${r} ${n}`).join(', ') || 'none'}`);
        check('real drives: passed ≥ VE-usable ≥ model-usable in every cell', b.cells.every(c => c.samples >= c.usable && c.usable >= c.model));
        check('real drives: TUNER kept some and the model tier is no larger', b.veUsable > 0 && b.model <= b.veUsable);
        const back = buildBaseline(setExcluded(setExcluded(runs, 1, 'test'), 1, null), AXES);
        check('real drives: a run left out and put back gives the same counts', JSON.stringify(back) === JSON.stringify(b));
    }
}

console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
