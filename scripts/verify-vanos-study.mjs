/**
 * verify:vanos-study — VANOS estimates of version 2 and on, as they arrive in a session's notebook
 * (lib/vanos/estimateV2.ts, lib/vanos/notebookEstimate.ts).
 *
 * The schema is OpenWAM's, byte for byte, when that checkout is on this PC; the real version 3 (the
 * intake axis with 7,000 rpm out and 3,500 rpm in, computed from session #984's car image) parses,
 * changes the axis and so is never writable, and its two VANOS tables are #984's car image byte for
 * byte; a file whose axis lists lie, or that misses a field, is refused; the notebook entry the desk
 * makes from it passes the store's rule, unpacks to the same sha256, and a damaged one is reported,
 * not used; only the estimates on the open session's car image count; NEXT carries the ones on the
 * child's BASE and no others; a finished session asks for its NEXT only once and only when its
 * estimate says so; each test cell becomes a step-1 plan of its cam only, in °KW, that the cam
 * controller arms after the idle test and refuses before it; held steps are set against the expected
 * range only at the cell's rpm and the step's angle; and nothing on the write path imports any of it.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { axisChanges, checkBaseV2, compareTest, estimateMayWrite, fillView, orderTestCells, parseEstimateV2, planFor, proposalAxes, testFillView } from '../src/lib/vanos/estimateV2.ts';
import { cellEffects } from '../src/lib/vanos/checks.ts';
import { scoreSteps } from '../src/lib/vanos/score.ts';
import { CHANGE_TABLES, axesFor, checkBuild, nearestVanosCell, planChange, rebuildOnAxes, readVanosAxes } from '../src/lib/vanos/change.ts';
import { buildImageReport } from '../src/lib/binary-engine/buildImage.ts';
import { readLogicPatches } from '../src/lib/binary-engine/patcher.ts';
import { carriedEstimates, forCarImage, missedEstimates, sessionEstimates, unpackEstimate, wantsNext } from '../src/lib/vanos/notebookEstimate.ts';
import { entryProblem } from '../src/lib/notebook/rules.ts';
import { CamTestController } from '../src/lib/vanos/camController.ts';
import { isStorable } from '../src/lib/vanos/camCommand.ts';
import { ONE_OPENING, mapRoAt, readRoFactor } from '../src/lib/vanos/opening.ts';
import { lookup } from '../src/lib/vanos/simLayers.ts';
import { APP_CONFIG } from '../src/config/constants.ts';

let failed = 0;
const check = (name, ok, extra = '') => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`);
    if (!ok) failed++;
};
const sha = b => createHash('sha256').update(b).digest('hex');

// The schema lives in OpenWAM; its working copy may be on another branch, so the branch the motion
// work is on is read from git when the file is not in the working copy.
const OPENWAM = process.env.OPENWAM_REPO ?? 'C:/Users/kazuh/OpenWAM';
const SCHEMA_PATH = 'Source/LightVE/estimate/vanos_estimate.v2.schema.json';
const schemaThere = () => {
    if (existsSync(`${OPENWAM}/${SCHEMA_PATH}`)) return readFileSync(`${OPENWAM}/${SCHEMA_PATH}`);
    for (const ref of [process.env.OPENWAM_BRANCH, 'claude/project-thread-nu2tod', 'origin/claude/project-thread-nu2tod'].filter(Boolean)) {
        try { return execFileSync('git', ['-C', OPENWAM, 'show', `${ref}:${SCHEMA_PATH}`], { stdio: ['ignore', 'pipe', 'ignore'] }); } catch { /* next */ }
    }
    return null;
};
const DATA = 'C:/Users/kazuh/OpenWAM-data/active/vanos_estimate_v3_20261218';
// The DME's factor between the two openings (src/lib/vanos/opening.ts): from the car image the
// folder holds, else the app's own table of it (the same twelve numbers as the 0401 image's curve).
const TABLE_FACTOR = { rpm: APP_CONFIG.MSS54HP.INTERPOLATION_TABLE.map(p => p.rpm), values: APP_CONFIG.MSS54HP.INTERPOLATION_TABLE.map(p => p.factor) };
const factorOf = (dir) => {
    const car = `${dir}/session/car.bin`;
    const read = existsSync(car) ? readRoFactor(new Uint8Array(readFileSync(car))) : null;
    return { f: read ?? TABLE_FACTOR, from: read ? 'the car image in the folder' : 'the app\'s table (no car image in the folder)' };
};
const here = readFileSync('src/lib/vanos/vanos_estimate.v2.schema.json');

console.log('\n[the schema]');
const there = schemaThere();
if (there) {
    const lf = b => b.toString('utf8').replace(/\r\n/g, '\n');
    check('vendored byte for byte from OpenWAM (line endings aside)', lf(here) === lf(there));
} else console.log('skip (no OpenWAM checkout with the schema on this machine)');

if (!existsSync(`${DATA}/estimate.json`)) {
    console.log('\nskip the real estimate (OpenWAM-data not on this machine)');
} else {
    const raw = readFileSync(`${DATA}/estimate.json`);
    const text = raw.toString('utf8');

    console.log('\n[the real version 3]');
    const p = parseEstimateV2(text);
    check('parses', p.ok, p.ok ? '' : p.errors.join('; '));
    const s = p.estimate;
    check('computed from session #984 (a draft, so it is for #984 itself)', s.identity.session?.seq === 984 && s.identity.session.attach === 'this' && s.identity.session.to.seq === 984);
    check('it moves the intake axis: 7,000 out, 3,500 in; the exhaust axis stays', axisChanges(s)
        && JSON.stringify(s.maps.intake.axis_removed) === '[7000]' && JSON.stringify(s.maps.intake.axis_added) === '[3500]'
        && s.maps.exhaust.axis_added.length === 0 && s.maps.exhaust.axis_removed.length === 0);
    // Owner, 2026-12-18: other breakpoints no longer stop a write; the file's own flag is what it says.
    check('other breakpoints no longer decide: the flag does', !estimateMayWrite(s) && estimateMayWrite({ ...s, writable: true }));
    check('the reason is on the file', typeof s.not_writable_because === 'string' && s.not_writable_because.length > 20);
    const offered = proposalAxes(s);
    check('the breakpoints offered to CHANGE: the intake rpm axis only, as the proposal has it',
        offered?.axes.length === 1 && offered.axes[0].cam === 'intake' && !offered.axes[0].y
        && offered.axes[0].x.join() === s.maps.intake.proposal.x_axis.join(), JSON.stringify(offered?.axes));
    check('...said in words: 7,000 out, 3,500 in', /7,000 rpm/.test(offered?.label ?? '') && /3,500 rpm/.test(offered?.label ?? ''), offered?.label);
    const pi = s.maps.intake.proposal;
    check('the proposal puts 100 in the 3,100 rpm column and 70 in the new 3,500 rpm column on the wide-open row',
        pi.values[15][pi.x_axis.indexOf(3100)] === 100 && pi.values[15][pi.x_axis.indexOf(3500)] === 70);

    const car = `${DATA}/session/car.bin`;
    if (existsSync(car)) {
        const image = new Uint8Array(readFileSync(car));
        check('the file names that car image', sha(image) === s.identity.session.car_image_sha256);
        const c = checkBaseV2(s, image);
        check('its two VANOS tables are that car image\'s, axes and bytes', c.every(x => !x.outOfImage && x.axesMatch && x.differingBytes === 0));
        const moved = image.slice(); moved[s.base.tables.KF_AVAN1_SOLL.address + 7] ^= 1;
        check('one changed exhaust byte is seen', checkBaseV2(s, moved)[1].differingBytes === 1);

        console.log('\n[version 3 on the car image: axes and values written together, up to the check before the device]');
        const live = (cam, d) => (cam === 'intake' ? d - 70 : 128 - d);
        const y = readVanosAxes(image, 'intake').ro.map(r => Math.round((r * 32768) / 100));
        const rebuilt = rebuildOnAxes(image, 'intake', offered.axes[0].x, y);
        const want = s.maps.intake.car_on_proposal_axis.values.flat().map(d => live('intake', d));
        const off = rebuilt.map((v, i) => v - want[i]).filter(d => d !== 0);
        check('TUNER\'s rebuild of the car\'s intake map on those axes is OpenWAM\'s car_on_proposal_axis, cell for cell', off.length === 0,
            off.length ? `${off.length} cells differ, largest ${Math.max(...off.map(Math.abs))}°` : '');
        const on = axesFor(image, 'intake', offered.axes);
        const cell = nearestVanosCell(image, 'intake', 3500, 99, on);
        check('a step held at 3,500 rpm, RO 99 lands in the new 3,500 column, wide-open row', cell.rpm === 3500 && cell.row === 15, `${cell.rpm} × ${cell.ro}`);
        const tried = live('intake', 85);
        const plan = planChange(image, { vanos: [{ cam: 'intake', row: cell.row, col: cell.col, degKw: tried, why: 'test' }], rf: [], axes: offered.axes });
        check('the plan refuses nothing and carries the axis', plan.refused.length === 0 && plan.axes.length === 1, JSON.stringify(plan.refused));
        // Taking 7,000 out turns two straight pieces into one between 6,800 and 7,800; putting 3,500 in
        // moves nothing but the rounding to a whole degree the map stores (under half a degree).
        const rm = plan.axisShift.find(a => a.rpm === 7000);
        check('it says where taking 7,000 out moves the DME\'s target, and the rest is the whole-degree rounding at 3,500',
            !!rm && plan.axisShift.every(a => (a.rpm > 6800 && a.rpm < 7800) || (a.rpm === 3500 && a.maxDeg <= 0.5)), JSON.stringify(plan.axisShift));
        const ab = image.buffer.slice(image.byteOffset, image.byteOffset + image.byteLength);
        const p = readLogicPatches(ab);
        const { buffer, report } = buildImageReport({
            source: ab, base: ab, newMap: null,
            toggles: { applyPatch: p.applyPatch, applyWotDisable: p.applyWotDisable, applyTankVentDisable: p.applyTankVentDisable, applyRfKorrHold: !!p.applyRfKorrHold,
                writeWarmup: false, restoreWotFuel: false, restoreVe: false, restoreWarmup: false, writeVe: false },
            extras: { calibrationEdits: { edits: plan.edits, conflictSpans: [] }, vanosRfSeed: plan.rfSeed },
        });
        const built = new Uint8Array(buffer);
        const r = checkBuild(plan, image, built, report);
        check('built on the car image, the check before the device passes', r.ok, JSON.stringify(r.problems.slice(0, 3)));
        check('...the image holds the new axis at 0x18D0', readVanosAxes(built, 'intake').rpm.join() === offered.axes[0].x.join());
        check('...and the tried angle at 3,500 rpm wide open', ((built[CHANGE_TABLES.KF_EVAN1_SOLL.data + 15 * 16 + cell.col] << 24) >> 24) === tried);
    }

    console.log('\n[a wrong file is refused]');
    const j = JSON.parse(text);
    check('axis lists that do not match the two axes', !parseEstimateV2(JSON.stringify({ ...j, maps: { ...j.maps, intake: { ...j.maps.intake, axis_added: [3300] } } })).ok);
    const { test, ...noTest } = j; void test;
    check('a missing test', !parseEstimateV2(JSON.stringify(noTest)).ok);
    check('another schema', !parseEstimateV2(JSON.stringify({ ...j, schema: 'vanos-estimate/1' })).ok);
    check('not JSON', !parseEstimateV2('{').ok);

    console.log('\n[the notebook entry]');
    const session = s.identity.session;
    const entry = (over = {}) => ({
        id: crypto.randomUUID(), sessionId: session.id, at: 1_800_000_000_000, by: 'desk',
        body: {
            kind: 'estimate', schema: 'vanos-estimate/2', version: s.identity.version, title: s.identity.title,
            sha256: sha(raw), bytes: raw.length, base: session.car_image_sha256, attach: 'this',
            gz: gzipSync(raw, { level: 9 }).toString('base64'), ...over,
        },
    });
    const good = entry();
    check('passes the store\'s rule', entryProblem(good) === null, entryProblem(good) ?? '');
    check(`fits one entry (${good.body.gz.length} characters)`, good.body.gz.length < 64_000);
    check('only the desk writes one', entryProblem({ ...good, by: 'chat' }) !== null);
    const u = await unpackEstimate(good);
    check('unpacks to the same file and reads as version 2', u.kind === 'v2' && u.sha256 === sha(raw) && u.estimate.identity.version === s.identity.version);
    const lied = await unpackEstimate(entry({ sha256: '0'.repeat(64) }));
    check('a sha256 that does not match is reported, not used', lied.kind === 'bad');
    const broken = await unpackEstimate(entry({ gz: Buffer.from('not gzip').toString('base64') }));
    check('a file that does not unpack is reported, not used', broken.kind === 'bad');

    console.log('\n[which session, which car]');
    const other = entry({ base: 'a'.repeat(64), version: 2 });
    const list = await sessionEstimates([other, good]);
    check('newest version first', list[0].version === 3 && list[1].version === 2);
    check('only the estimates on this car image count', forCarImage(list, session.car_image_sha256).length === 1 && forCarImage(list, null).length === 0);
    const child = crypto.randomUUID();
    const kids = carriedEstimates([good, other], child, session.car_image_sha256, 5);
    check('NEXT carries the one on the child\'s BASE, pointing back, and no other',
        kids.length === 1 && kids[0].sessionId === child && kids[0].body.carriedFrom === good.id && kids[0].body.attach === 'this' && entryProblem(kids[0]) === null);
    const nextEntry = entry({ attach: 'next' });
    const done = { id: session.id, status: 'archived' };
    check('a finished session with an estimate for its NEXT asks for that child', wantsNext(done, [nextEntry], session.car_image_sha256, []));
    check('...but not when a child on those bytes exists', !wantsNext(done, [nextEntry], session.car_image_sha256, [{ parentSessionId: session.id, baseSha256: session.car_image_sha256.toUpperCase() }]));
    check('...nor a draft that can still show it, nor on other bytes',
        !wantsNext({ ...done, status: 'draft' }, [nextEntry], session.car_image_sha256, [])
        && !wantsNext(done, [nextEntry], 'b'.repeat(64), []));
    // #984 (2026-12-19): v3 was sent as `this` to a draft whose log had fixed MODE VE; only a child can show it.
    check('an estimate sent as `this` to a session that cannot show it asks for the child too',
        wantsNext(done, [good], session.car_image_sha256, [])
        && wantsNext({ ...done, status: 'draft', process: 'VE', hasLog: true }, [good], session.car_image_sha256, []));

    console.log('\n[BASELINE and RESULT read version 2 (design-flow test, 2026-12-19)]');
    const f3 = factorOf(DATA).f;
    const fv = fillView(s, f3).fill.cells;
    check('BASELINE gets a cell per computed (rpm, RO), C2 and D2 at reverse flow 1',
        fv.length > 0 && fv.every(c => 'C2' in c.estimate.proposal || 'D2' in c.estimate.proposal)
        && cellEffects({ fill: { cells: fv } }).length === fv.length);
    const tv = testFillView(s, f3).fill.cells;
    const heldAt = (kw, ratio) => ({ n: 2, intake: kw, exhaust: null, rpm: 3120, ro: 98, heldN: 40, baseN: 40, ratio, missing: null });
    const rows = scoreSteps({ fill: { cells: tv } }, [heldAt(15, 1.10), heldAt(15, 1.11), heldAt(30, 1.20)]);
    const r85 = rows.find(r => r.intake === 15), r100 = rows.find(r => r.intake === 30);
    check('RESULT grades a step held at 85 against the 85 calculations, and one at 100 against the 100 ones',
        !!r85 && !!r100 && r85.models.length === 6 && r100.models.length === 6
        && r85.models.some(m => Math.abs(m.estimatePct - 12.95) < 1e-9) && r100.models.some(m => Math.abs(m.estimatePct - 26.13) < 1e-9));

    console.log('\n[the test as a step-1 plan]');
    const c3100 = s.test.cells.find(c => c.rpm === 3100 && c.cam === 'intake');
    const plan = planFor(s, c3100);
    // The file's steps are 70 / 85 / 100 / 70 (0 / 15 / 30 °KW), simulated at +7.4..+12.9 % and
    // +11.9..+26.1 %: larger than the limits a plan is held to (10 % a step, +15 % in all, 15° from the
    // car's map), and all three cells are full-load cells. So nothing of this version can be driven as
    // it is: the plan is the reference alone, and each test step is named with why. The app puts no
    // step and no value of its own in their place (tried and taken out on 2026-12-21: the simulation
    // of a step is what the desk computed with that step's angle). Version 5 carries generated steps.
    const kws = plan.steps.map(st => st.intake);
    check('a driving plan, numbered from 1', plan.kind === 'drive' && plan.steps.length >= 1 && plan.steps.every((st, i) => st.n === i + 1), JSON.stringify(kws));
    check('version 3\'s 85 (+12.9 % at once) and 100 (after it) are left out and named; the plan is the reference alone', JSON.stringify(kws) === '[0]' && (plan.leftOut ?? []).length === 2 && /85/.test(plan.leftOut[0]) && /100/.test(plan.leftOut[1]), JSON.stringify(plan.leftOut));
    check('the exhaust stays on the map in every step', plan.steps.every(st => st.exhaust === null));
    check('every angle is one the map can store', plan.steps.every(st => isStorable('intake', st.intake)));
    check('the cams move only at the file\'s low opening', plan.steps.every(st => st.moveMaxRo === s.test.move_max_ro));
    const exPlan = planFor(s, { ...c3100, cam: 'exhaust', car_angles: { ...c3100.car_angles, exhaust: 87 }, steps: [{ angle_display: 87, role: 'reference', expected: null }, { angle_display: 92, role: 'test', expected: null }] });
    check('an exhaust cell moves the exhaust only, 87 → 92 (41 → 36 °KW), a step the file did not compute staying without a range',
        exPlan.steps.every(st => st.intake === null) && JSON.stringify(exPlan.steps.map(st => st.exhaust)) === '[41,36]' && exPlan.steps[1].expectedPct === null);

    const deps = {
        link: { async setVanosTarget() { return { ok: true }; }, async keepAlive() { return true; }, async endDiagnosticMode() {} },
        now: () => 0, async sleep() {}, setInterval: () => 1, clearInterval() {}, mapTarget: () => ({ intake: 0, exhaust: 41 }),
    };
    const parked = { rpm: 800, rawLoad: 3, coolantTemp: 90, vehicleSpeed: 0, evan1Ist: 0, evanSoll: 0, avan1Ist: 41, avanSoll: 41, evan1St: 0x88, avan1St: 0x88 };
    const ctl = new CamTestController(deps, {}, false);
    ctl.onSample(parked);
    check('the controller refuses it before the idle test', ctl.arm(plan).refusal === 'idleTestFirst');
    ctl.markIdleTestPassed();
    const c3500 = s.test.cells.find(c => c.rpm === 3500);
    const p3500 = planFor(s, c3500);
    const before = ctl.arm(p3500);
    // What is left of the 3,500 rpm cell after the steps outside the limits are taken out: if it still
    // moves the cam, it is a full-load step and waits for the part-load comparison; if not, it arms.
    const moves3500 = p3500.steps.some(st => st.intake !== c3500.car_angles.intake - 70);
    check('the 3,500 rpm full-load cell: refused until the intake was compared at part load in that band (or, with nothing left to move, armed as the reference alone)',
        moves3500 ? before.refusal === 'partLoadFirst' : before.ok, `${before.message} | intake ${p3500.steps.map(st => st.intake).join(' ')}`);
    for (const c of s.test.cells) {
        // The car's map where the cell is: the angles the file says the car holds there.
        const here = { intake: c.car_angles.intake - 70, exhaust: 128 - c.car_angles.exhaust };
        const ctl2 = new CamTestController({ ...deps, mapTarget: () => here, partLoadCompared: () => true }, {}, false);
        ctl2.onSample({ ...parked, evan1Ist: here.intake, evanSoll: here.intake, avan1Ist: here.exhaust, avanSoll: here.exhaust }); ctl2.markIdleTestPassed();
        const p = planFor(s, c);
        const armed = ctl2.arm(p);
        check(`${c.rpm} · RO ${c.ro} · ${c.cam}: the plan made from the file arms, parked, after the idle test and the part-load comparison`, armed.ok,
            `${armed.message} | ${c.cam} ${p.steps.map(st => st[c.cam]).join(' ')} | left out: ${(p.leftOut ?? []).join(' / ') || 'none'}`);
    }
    console.log('\n[the car against the calculation]');
    // RO 98: the file's cells are full-load cells, and a full-load cell counts only steps held at full load (TEST_MATCH).
    const held = (rpm, intake, ratio, exhaust = null) => ({ n: 1, intake, exhaust, rpm, ro: 98, heldN: 20, baseN: 20, ratio, missing: null });
    const r = compareTest({ test: s.test, roFactor: f3 }, [
        held(3110, 15, 1.10),            // 3,100 · 85: inside +7.4..+12.9
        held(3090, 15, 1.12),
        held(3100, 30, 1.30),            // 3,100 · 100: above +11.9..+26.1
        held(3480, 30, 1.10),            // 3,500 · 100: the calculation says −, the car +: opposite
        held(3700, 15, 0.90),            // 3,700 · 85: inside −12.7..−8.0
        held(2000, 15, 1.50),            // another rpm: ignored
        held(3100, 15, 1.50, 20),        // the exhaust was moved too: not this test, ignored
        held(3100, 15, null),            // no ratio: ignored
    ]);
    const at = (rpm, a) => r.find(x => x.rpm === rpm && x.cam === 'intake' && x.angle_display === a);
    check('3,100 · 85: two runs, mean +11 %, inside', at(3100, 85).runs.length === 2 && Math.abs(at(3100, 85).meanPct - 11) < 1e-9 && at(3100, 85).verdict === 'inside');
    check('3,100 · 100: above the range', at(3100, 100).verdict === 'above');
    check('3,500 · 100: opposite direction', at(3500, 100).verdict === 'reversed');
    check('3,500 · 85: not held yet', at(3500, 85).verdict === 'noMeasurement');
    check('3,700 · 85: inside', at(3700, 85).verdict === 'inside');
    check('the reference steps get no verdict', r.every(x => x.angle_display !== 70));
}

console.log('\n[a version with generated test cells (version 5 on), when the PC holds one]');
// The desk generates the test from every computed cell where the proposal moves a cam: one cam a
// cell, steps toward the proposal's angle inside the limits, part-load cells included. The newest
// such folder in OpenWAM-data/active is read, or the one VANOS_ESTIMATE_DIR names.
const active = 'C:/Users/kazuh/OpenWAM-data/active';
const later = process.env.VANOS_ESTIMATE_DIR ?? (!existsSync(active) ? undefined : readdirSync(active)
    .map(n => ({ n, v: Number(/^vanos_estimate_v(\d+)_/.exec(n)?.[1] ?? 0) }))
    .filter(x => x.v >= 5 && existsSync(`${active}/${x.n}/estimate.json`)).sort((a, b) => b.v - a.v || (a.n < b.n ? 1 : -1))
    .map(x => `${active}/${x.n}`)[0]);
if (!later) {
    console.log('  SKIP  no version 5 or later in OpenWAM-data/active yet');
} else {
    const p5 = parseEstimateV2(readFileSync(`${later}/estimate.json`, 'utf8'));
    check(`${later}: parses`, p5.ok, p5.ok ? '' : p5.errors.slice(0, 5).join(' | '));
    if (p5.ok) {
        const e5 = p5.estimate, cells = e5.test.cells;
        const part = cells.filter(c => c.ro < 85), fullLoad = cells.filter(c => c.ro >= 85);
        console.log(`  version ${e5.identity.version}: ${cells.length} test cells (${part.length} part load, ${fullLoad.length} full load), ${cells.reduce((n, c) => n + c.steps.filter(st => st.role === 'test').length, 0)} test steps`);
        check('it has part-load cells, each test step with a computed range', part.length > 0 && part.every(c => c.steps.some(st => st.role === 'test') && c.steps.filter(st => st.role === 'test').every(st => st.expected)));
        const keys = cells.map(c => `${c.rpm}/${c.ro >= 85 ? 'full' : c.ro}/${c.cam}`);
        check('one cell per rpm, RO and cam (full load once per rpm and cam)', new Set(keys).size === keys.length, keys.filter((k, i) => keys.indexOf(k) !== i).join(' '));
        const { f: f5, from } = factorOf(later);
        const fill5 = fillView(e5, f5).fill.cells;
        // The two openings (2026-12-27): the file's `ro` is kf_rf_soll's opening, and the PC's
        // program reads the car's cam angle at that opening times the DME's factor. The app must read
        // the same angle there, or an unchanged proposal looks like a cam move below 2,400 rpm.
        {
            const carAt = (cam, c, fac) => lookup(e5.maps[cam].car, c.rpm, mapRoAt(fac, c.rpm, c.ro));
            const diffs = (fac) => part.flatMap(c => ['intake', 'exhaust'].map(cam => Math.abs(carAt(cam, c, fac) - c.car_angles[cam])));
            const two = Math.max(0, ...diffs(f5)), one = Math.max(0, ...diffs(ONE_OPENING));
            check('the car\'s cam angles the file gives at its part-load test cells are the app\'s reading of the car\'s map at the cell\'s opening on the map (within half a degree: a file may round to whole degrees)',
                two <= 0.5, `largest difference ${two.toFixed(2)}° with the factor from ${from}; read with one opening, as until 2026-12-27, ${one.toFixed(2)}°`);
            const low = fill5.filter(c => c.ro <= 0.81);
            const far = (cells) => Math.max(0, ...cells.flatMap(c => ['intake', 'exhaust'].map(cam => Math.abs(c.angles.proposal[cam] - c.angles.stock[cam])).filter(Number.isFinite)));
            if (low.length) console.log(`  rows of RO 0.81 and less: ${low.length} points; the proposal is at most ${far(low).toFixed(2)}° from the car's angle as the app reads it (one opening: ${far(fillView(e5, ONE_OPENING).fill.cells.filter(c => c.ro <= 0.81)).toFixed(2)}°)`);
        }
        const listed = c => fill5.some(f => f.rpm === c.rpm && (c.ro >= 85 ? f.ro >= 85 : Math.abs(f.ro - c.ro) <= 0.1));
        check('every test cell is a cell of the results (so the list of today\'s checks can offer it)', cells.every(listed), cells.filter(c => !listed(c)).map(c => `${c.rpm}/${c.ro}`).join(' '));
        const deps = {
            link: { async setVanosTarget() { return { ok: true }; }, async keepAlive() { return true; }, async endDiagnosticMode() {} },
            now: () => 0, async sleep() {}, setInterval: () => 1, clearInterval() {},
        };
        const parked = { rpm: 800, rawLoad: 3, coolantTemp: 90, vehicleSpeed: 0, evan1St: 0x88, avan1St: 0x88 };
        const bad = [];
        for (const c of cells) {
            const here = { intake: c.car_angles.intake - 70, exhaust: 128 - c.car_angles.exhaust };
            const ctl5 = new CamTestController({ ...deps, mapTarget: () => here, partLoadCompared: () => true }, {}, false);
            ctl5.onSample({ ...parked, evan1Ist: here.intake, evanSoll: here.intake, avan1Ist: here.exhaust, avanSoll: here.exhaust }); ctl5.markIdleTestPassed();
            const p = planFor(e5, c);
            const armed = ctl5.arm(p);
            if (p.leftOut || p.steps.length !== c.steps.length || !armed.ok) bad.push(`${c.rpm}/${c.ro}/${c.cam}: ${(p.leftOut ?? []).join(' / ')} ${armed.ok ? '' : armed.message}`);
        }
        check('every cell is its own steps as a plan, nothing left out, and arms on the car\'s map (parked, after the idle test and the part-load comparison)', bad.length === 0, bad.slice(0, 6).join(' || '));
        const all = { possible: fill5.map(f => ({ cell: { rpm: f.rpm, ro: f.ro, effect: 1 }, form: f.ro >= 85 ? 'pull' : 'hold' })), notPossible: [], proposals: [], wanted: [] };
        const ord = orderTestCells(e5, all);
        const firstFull = ord.findIndex(o => o.cell.ro >= 85);
        check('offered in driving order: every part-load cell before the first full-load cell', ord.every(o => o.today.offered) && (firstFull < 0 || ord.slice(firstFull).every(o => o.cell.ro >= 85)));
    }
}

console.log('\n[a child made for an earlier version takes the newer one its parent got later (scene G, 2026-12-21)]');
{
    // The entries' files are not unpacked here: the rule is about which entries are carried.
    const car = 'c'.repeat(64), parentId = 'parent', childId = 'child';
    const est = (id, version, over = {}) => ({
        id, sessionId: parentId, at: 1_800_000_000_000 + version, by: 'desk',
        body: { kind: 'estimate', schema: 'vanos-estimate/2', version, title: `v${version}`, sha256: String(version).repeat(64).slice(0, 64), bytes: 1, base: car, attach: 'next', gz: '', ...over },
    });
    const v3 = est('e3', 3, { attach: 'this' }), v4 = est('e4', 4), v5 = est('e5', 5);
    const plan = { id: 'p1', sessionId: parentId, at: 1, by: 'desk', body: { kind: 'plan', v: 1 } };
    const made = carriedEstimates([plan, v3, v4], childId, car, 10);
    check('NEXT carried versions 3 and 4 into the child', made.length === 2 && made.every(e => e.sessionId === childId && e.body.attach === 'this'));
    const missed = missedEstimates([plan, v3, v4, v5], made, childId, car, 20);
    check('version 5, sent to the parent afterwards, is the one entry the child misses',
        missed.length === 1 && missed[0].body.version === 5 && missed[0].body.carriedFrom === 'e5' && missed[0].sessionId === childId && missed[0].body.attach === 'this');
    check('...and nothing is carried twice', missedEstimates([plan, v3, v4, v5], [...made, ...missed], childId, car, 30).length === 0);
    check('the same file sent again under a new entry is not carried again',
        missedEstimates([v5, est('e5b', 5)], missed, childId, car, 40).length === 0);
    {
        // Two writes in a row: the grandchild's BASE is neither the simulation's nor its parent's.
        const second = 'e'.repeat(64);
        const grand = carriedEstimates(made, 'grandchild', second, 70, car);
        check('an estimate carried into a session goes on into the next one, whatever the BIN has become (one chain is one car)',
            grand.length === made.filter(e => e.body.kind === 'estimate').length && grand.every(e => e.body.carriedFrom));
        check('...but one the parent merely held on other bytes does not', carriedEstimates([est('e9', 9, { base: 'd'.repeat(64) })], 'grandchild', second, 80, car).length === 0);
    }
    check('an estimate on another car image stays behind', missedEstimates([est('e6', 6, { base: 'd'.repeat(64) })], made, childId, car, 50).length === 0);
    check('a child with an empty notebook takes all on its car image', missedEstimates([v3, v4, v5], [], childId, car, 60).length === 3);
    const page = readFileSync('src/app/page.tsx', 'utf8');
    check('the page catches a child up only while it is a draft with no log, and never the child NEXT just made',
        /currentSession\.status !== 'draft' \|\| currentSession\.hasLog\) return;[\s\S]{0,900}missedEstimates\(/.test(page)
        && /vanosCatchUpTried\.current\.add\(created\.id\);/.test(page));
}

console.log('\n[who reads an estimate of version 2: the three VANOS tabs, the page (only its breakpoints, for CHANGE) and the notebook]');
{
    const files = [];
    const walk = d => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) && files.push(p); } };
    walk('src');
    const importers = files.filter(f => /from ['"][^'"]*(vanos\/estimateV2|vanos\/notebookEstimate)['"]/.test(readFileSync(f, 'utf8'))).map(f => f.replace(/\\/g, '/'));
    // Look-only readers (the layers, the tabs' shared state), the page, and the flow that makes a
    // test's plan from the file's own steps (useVanosFlow, 2026-12-23); none of them writes. The
    // write is CHANGE's (useVanosChange), which takes only the breakpoints through the page.
    const allowed = ['src/components/vanos/shared.tsx', 'src/components/vanos/VanosFieldTest.tsx', 'src/components/vanos/VanosDifference.tsx',
        'src/components/vanos/VanosSimMap.tsx', 'src/components/vanos/fieldTestCells.ts', 'src/components/vanos/differenceCells.ts', 'src/components/vanos/differenceText.ts',
        'src/hooks/useVanosDifference.ts', 'src/hooks/useVanosFieldTest.ts', 'src/hooks/useVanosTabs.ts', 'src/hooks/useVanosFlow.ts', 'src/lib/vanos/simLayers.ts', 'src/app/page.tsx', 'src/lib/vanos/notebookEstimate.ts'];
    check('only the VANOS tabs, the page and the notebook reader import it', importers.every(f => allowed.includes(f)), importers.join(', '));
    check('the single VANOS panel is gone (three tabs)', !existsSync('src/components/VanosPanel.tsx') && !existsSync('src/components/VanosStudy.tsx'));
    check('the study of version 1 is gone (one format)', !existsSync('src/lib/vanos/study.ts') && !existsSync('src/lib/vanos/vanos_study.schema.json'));
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
