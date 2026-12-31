/**
 * verify:vanos-daily — the VANOS work on the owner's ordinary drive, end to end on a simulated car.
 *
 * The first real drive (2026-12-26) measured nothing: the app refused the parked test below 75 °C of
 * coolant, the assistant never said whether the patches were in, and the screen showed no cell,
 * because every cell came from the simulation file (3,000 rpm and up) and the drive was at 1,500 to
 * 2,950 rpm with the throttle barely open. The owner: 「今回走ったのが僕の日常」「見積または実走で
 * 決めるはずです」. This run is that day again, with the page's own code doing the work
 * (verify:vanos-workflow says how the simulated car, driver, voice and page are built):
 *
 *   1  the car as it was: PATCH and TANK VENT in, WOT TH not; the assistant says so first, gets the
 *      write ready after a yes, a person presses WRITE
 *   2  the ordinary drive, recorded: its engine speeds, openings and coolant against the numbers of
 *      the real one (aggregates only: no trace of a real drive is in this repository)
 *   3  what the screen and the assistant show for it: the cells the drive went through, on the car's
 *      own map points, with or without a simulation
 *   4  the parked test at 68 °C of coolant: it starts, and the DME's learned values are left alone
 *   5  the driving test and the measurement over those cells: 5 degrees at a time, one more step
 *      where the air gained, the other direction where it did not
 *   6  the readings against the simulated car's truth, the list a write would take, the write
 *
 * Five cars: one with no simulation at all (design D8, taken through three days), one whose
 * simulation covers none of the drive, one whose simulation has test cells in part of it, one
 * whose file is shaped like the real sixth: rows computed at the car's own angles where the drive
 * goes, test cells beside them (what the screen shows for it, to step 3), and one whose file also
 * says where a cam moved alone gains no air (the version after the sixth): those driven cells stay
 * on the screen and are not measured (the owner, 2026-12-26), through one measurement of each cam.
 *
 *     node --experimental-strip-types --import ./scripts/vanos-sim/register.mjs scripts/verify-vanos-daily.mjs [--report out.json]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { installClock } from './vanos-sim/clock.mjs';

const clock = installClock();
const store = new Map();
globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear() };
globalThis.window = new EventTarget();

const { SimCar, truthModel } = await import('./vanos-sim/car.mjs');
const { SimPage } = await import('./vanos-sim/page.mjs');
const { TRUTH, buildEstimate, notebookEntry } = await import('./vanos-sim/fixture.mjs');
const { driver, Voice } = await import('./vanos-sim/people.mjs');
const { patchOnImage, readLogicPatches } = await import('../src/lib/binary-engine/patcher.ts');
const { DS2_VMAX } = await import('../src/config/constants.ts');
const { readVanosMap, vanosMapTarget } = await import('../src/lib/vanos/vanosMaps.ts');
const { DRIVEN_SEARCH, planGroup } = await import('../src/lib/vanos/drivenCells.ts');
const { NO_FILL, CHECK_DEFAULTS, todaysChecks } = await import('../src/lib/vanos/checks.ts');
const { offsetAt } = await import('../src/lib/vanos/follow.ts');
const { camAloneView, fillView } = await import('../src/lib/vanos/estimateV2.ts');
const { ONE_OPENING, mapRoAt } = await import('../src/lib/vanos/opening.ts');
const { WRITE_PICK } = await import('../src/lib/vanos/writePick.ts');
const { gridAxes, drivenCells: screenCells, passesAt } = await import('../src/components/vanos/fieldTestCells.ts');
const { CHANGE_TABLES } = await import('../src/lib/vanos/change.ts');

const BASE = new Uint8Array(readFileSync(new URL('../public/mock/csl-0401-community-patch-v1.partial.bin', import.meta.url)));
const reportPath = process.argv.includes('--report') ? process.argv[process.argv.indexOf('--report') + 1] : null;

// ── the record of what was checked ────────────────────────────────────────────────────────────────
const results = [], notes = [];
const note = (id, text) => { notes.push({ id, text }); console.log(`note ${id} ${text}`); };
let part = '';
const section = (name) => { part = name; console.log(`\n[${name}]`); };
function check(id, what, ok, got = '') {
    results.push({ part, id, what, ok: !!ok, got: String(got) });
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${id} ${what}${got !== '' ? ` — ${got}` : ''}`);
}
const r1 = (v) => (v === null || v === undefined ? '—' : (Math.round(v * 10) / 10).toString());
const r2 = (v) => (Math.round(v * 100) / 100).toString();
const pc = (v) => `${v > 0 ? '+' : ''}${r1(v)}`;
const share = (a, f) => (a.length ? a.filter(f).length / a.length : 0);
const pct0 = (v) => `${Math.round(v * 100)} %`;
const camJa = (c) => (c === 'intake' ? '吸気' : '排気');
const tablesOf = (img) => Object.values(CHANGE_TABLES).map(g => Buffer.from(img.slice(g.x, g.data + g.rows * g.cols * g.cell)).toString('hex')).join('|');

/** The real drive of 2026-12-26 in numbers (the session's record, read once; aggregates only). */
const REAL = { coolantC: [65, 77], shareRpm1500to2500: 0.83, shareRpmFrom2950: 0.023, shareRoUnder2p4: 0.95, topKmh: 82, ambientC: -3 };

// ── the cars ──────────────────────────────────────────────────────────────────────────────────────
const image = (patches) => new Uint8Array(patchOnImage(BASE.buffer.slice(BASE.byteOffset, BASE.byteOffset + BASE.byteLength),
    { applyPatch: false, applyWotDisable: false, applyTankVentDisable: false, applyRfKorrHold: false, applyRfKorrGateDrop: false, ...patches }));
/** The owner's car on 2026-12-26: PATCH and TANK VENT in, WOT TH not. */
const AS_DRIVEN = image({ applyPatch: true, applyTankVentDisable: true, applyRfKorrHold: true });
/** The same car after the WOT TH write: the two cars that only show what the screen lists start here. */
const ALL_IN = image({ applyPatch: true, applyTankVentDisable: true, applyRfKorrHold: true, applyWotDisable: true });
/**
 * What the cams do to the air where the ordinary drive goes. Nobody knows this of the real car yet:
 * these three are put here so that the search has each case to meet — a cell that gains the first
 * way (intake 2,200 rpm, exhaust 2,400 rpm), a cell that gains only the other way (intake
 * 2,700 rpm) — and everywhere else nothing to find.
 */
const LOW = [{ rpm: 2200, ro: 1.6, kI: 0.004 }, { rpm: 2700, ro: 1.6, kI: -0.003 }, { rpm: 2400, ro: 1.6, kE: -0.003 }];
const DAILY_TRUTH = truthModel([...TRUTH.anchors, ...LOW], TRUTH.width);
const COOLANT_C = 68;

function world({ sessionId, base, kind, name }) {
    const car = new SimCar({ base, truth: DAILY_TRUTH, vin: 'SIMCAR00000000002' });
    car.t = clock.now;
    car.coolant = COOLANT_C;
    const page = new SimPage({ car, base, clock, sessionId });
    return { car, page, dr: driver(car, clock), voice: new Voice(page, clock), sessionId, base, kind, name };
}
/** The driver's yes: the assistant asks the app for the next test, reads it out, and starts it. */
async function sayYes(w, args = {}) {
    const prep = await w.voice.call('tuner_vanos_prepare', args);
    const start = prep.prepared === true ? await w.voice.call('tuner_vanos_start', { confirmed: true }) : null;
    return { prep, start };
}

/**
 * The ordinary drive: away from a stop, through 2nd, 3rd and 4th with a light foot, the engine
 * between 1,500 and 2,900 rpm, a stretch at a steady speed, a stop. The foot's positions are the
 * driver's habit; which openings and cells follow from them is the car's business (car.mjs).
 */
const LIGHT = { 2: [34, 38, 42], 3: [38, 42, 46], 4: [42, 46] };
async function dailyRound(w) {
    const { dr } = w;
    let n = 0;
    for (const f of LIGHT[2]) { await dr.pass(2, 1500, 2900, f); n++; }
    for (const f of LIGHT[3]) { await dr.pass(3, 1500, 2800, f); n++; }
    for (const f of LIGHT[4]) { await dr.pass(4, 1600, 2500, f); n++; }
    await dr.cruise(60, 20);
    return n;
}
async function dailyDrive(w, rounds = 2) {
    const { dr } = w;
    await dr.park(20);
    for (let k = 0; k < rounds; k++) { await dailyRound(w); await dr.park(8); }
}

const displayKw = (cam, display) => (cam === 'intake' ? display - 70 : 128 - display);
/**
 * One test by voice: the assistant asks the app for the next test (of a cam, when named), reads it
 * out, the driver says yes; then, stage by stage, 「次へ」 and the ordinary drive until the app says
 * every cell has its visits or the driver has done `maxRounds` rounds; 「止めて」 at the end.
 */
async function runTest(w, cam, { maxRounds = 3 } = {}) {
    const { page, dr, voice, car } = w;
    await dr.park(3);
    const sent0 = car.sent.length;
    // At each sample: what the controller was doing, where the cams were, where the car's map had them.
    const ticks = [];
    const poll0 = page.poll;
    page.poll = function () {
        poll0.call(page);
        if (!car.polling) return;
        const st = page.cam.controller.state;
        ticks.push({ phase: st.phase, kmh: car.speed, ist: { ...car.cam }, map: { intake: car.target('intake'), exhaust: car.target('exhaust') } });
    };
    const byVoice = await sayYes(w, cam ? { cam } : {});
    const plan = byVoice.start?.started === true ? page.cam.controller.state.plan : null;
    const stages = [];
    if (plan) for (let n = 1; n <= plan.steps.length; n++) {
        const nx = n === 1 ? { out: { sent: true } } : await voice.next();
        if (nx.out.sent !== true) { stages.push({ n, refused: nx.out.said ?? nx.out.error ?? '' }); break; }
        let prog = null, phase = null, passes = 0;
        for (let k = 0; k < maxRounds; k++) {
            passes += await dailyRound(w);
            const st = await voice.call('tuner_status');
            phase = st.vanos?.camTest?.phase; prog = st.vanos?.camTest?.follow ?? null;
            if (phase === 'stopped' || (prog && prog.places > 0 && prog.placesDone === prog.places)) break;
        }
        stages.push({ n, label: plan.steps[n - 1].label, passes, placesDone: prog?.placesDone ?? null, places: prog?.places ?? null });
        if (phase === 'stopped') break;
    }
    const follow = page.cam.controller.state.follow ? { ...page.cam.controller.state.follow } : null;
    const stop = plan ? await voice.stop() : null;
    await dr.lift(2);
    const after = { ...page.cam.controller.state };
    await dr.park(3);
    // What the car was doing at each command (car.mjs keeps it with the telegram: the car's own truth).
    const telegrams = car.sent.slice(sent0);
    page.poll = poll0;
    const camOf = plan?.follow?.cam ?? cam ?? 'intake';
    const offAt = (x) => Math.abs(x.ist[camOf] - x.map[camOf]);
    const off = ticks.filter(x => x.phase === 'following').map(offAt).sort((a, b) => a - b);
    // Further than the rule's 8 degrees at two samples in a row while following: the app did not let go.
    const stayedFar = ticks.filter((x, i) => i > 0 && x.phase === 'following' && ticks[i - 1].phase === 'following' && offAt(x) > 8 && offAt(ticks[i - 1]) > 8).length;
    return {
        byVoice, plan, stages, stop, after, follow, telegrams, cam: camOf, stayedFar, farSamples: off.filter(v => v > 8).length,
        standingCommands: telegrams.filter(x => x.kmh <= 2).length,
        followed: off.length, offMedian: off[Math.floor(off.length / 2)] ?? null, off90: off[Math.floor(off.length * 0.9)] ?? null, farthestFromMap: off.at(-1) ?? 0,
    };
}
const boxOf = (plan) => (plan?.follow?.box ? `${plan.follow.box.rpmMin}〜${plan.follow.box.rpmMax} rpm・RO ${plan.follow.box.roMin}〜${plan.follow.box.roMax}` : '—');
const lineOf = (name, r) => ({ name, readOut: r.byVoice.prep.readOut ?? r.byVoice.prep.said ?? null, started: r.byVoice.start?.started === true, stages: r.stages, stopped: r.after?.stopReason ?? null, message: r.after?.message ?? null });

const report = { cars: [] };

/** A simulation file like the sixth (2026-12-26): test cells inside the ordinary drive from RO 2.4 up, none below. */
const V6_CELLS = [
    { id: 'L1', cam: 'intake', rpm: 2200, ro: 2.4, move: 10, expected: [[0.5, 2.5], [1.5, 5]] },
    { id: 'L2', cam: 'intake', rpm: 2700, ro: 2.4, move: 5, expected: [[-2, 0.5]] },
    { id: 'L3', cam: 'intake', rpm: 2200, ro: 4.8, move: 5, expected: [[0.5, 2.5]] },
    { id: 'H1', cam: 'intake', rpm: 3100, ro: 30, move: 10, expected: [[2, 4], [5, 8]] },
];
/**
 * A file like the real sixth, which also has rows where it computed the air at the car's own angles
 * and proposes no change (there: every row from RO 1.2 down), and cells where it moves one cam only.
 * Such a row is a value of the file, not a test: where the car is driven there, the cells are still
 * the driving's (the coordinator, 2026-12-26: 「シミュレーションだけを理由に、走った所を画面から消さない」).
 */
const ROWS_CELLS = [...V6_CELLS,
    { id: 'E1', cam: 'exhaust', rpm: 2100, ro: 1.6, move: -10, expected: [[0.3, 1.5], [1, 3]] },
    { id: 'E2', cam: 'exhaust', rpm: 2400, ro: 2.4, move: -5, expected: [[0.3, 1.5]] },
];
const ROWS_STOCK = { rpm: [1600, 1800, 2100, 2200, 2400, 2700, 2900], ro: [0.4, 0.8, 1.2, 1.6, 2.4] };
/**
 * The next version of that file as the simulation's desk described it (2026-12-26): the rows also
 * say what each cam moved alone gains, where that was computed. Nothing at RO 0.4 and 0.8 (intake
 * −0.09…0.00 %, exhaust 0.00…+0.07 %); at RO 1.2 the intake under 0.5 % and the exhaust over 1 %;
 * not computed (null) at RO 0.4 for 1,600, 1,800 and 2,900 rpm, at RO 1.2 and 1.6 from 1,800 rpm,
 * and from RO 2.4 up. (RO 1.6 at 1,600 rpm was added on 2026-12-27: a file's row is kf_rf_soll's
 * opening, so at 1,600 rpm, where the DME's factor is 0.85, the RO 1.6 row stands on the map's
 * RO 1.2 row beside the RO 1.2 row. The case "computed under 0.5 % above RO 0.8, still measured"
 * needs a map point all of whose file points are computed.)
 */
const CALM = (setting, ro, rpm) => {
    const c2 = setting === 'C2';
    if (ro === 0.4) return [2100, 2200, 2400, 2700].includes(rpm) ? { intake: 0, exhaust: 0 } : null;
    if (ro === 0.8) return rpm >= 1600 && rpm <= 2900 ? { intake: c2 ? -0.09 : 0, exhaust: c2 ? 0.07 : 0.02 } : null;
    if (ro === 1.2 || ro === 1.6) return rpm === 1600 ? { intake: c2 ? 0.49 : 0.3, exhaust: c2 ? 1.16 : 1.4 } : null;
    return null;
};
const CARS = [
    { tag: 'A', kind: 'none', name: 'シミュレーションの無い車', base: AS_DRIVEN },
    { tag: 'B', kind: 'above', name: 'シミュレーションが走行の範囲に届かない車（第 5 版のとき）', base: ALL_IN },
    { tag: 'C', kind: 'partly', name: 'シミュレーションが走行の範囲の一部にある車（第 6 版のとき）', base: ALL_IN },
    { tag: 'D', kind: 'rows', name: 'シミュレーションが走行の範囲を計算してあり、RO の低い所ではカムを動かさない車（実物の第 6 版と同じ形）', base: ALL_IN },
    { tag: 'E', kind: 'calm', name: 'シミュレーションが「カムを動かしても空気量が変わらない」と計算した所のある車（次の版のファイルと同じ形）', base: ALL_IN },
];
let drivenWithNoSimulationNear = null;
const fileOptions = (kind) => (kind === 'partly' ? { cells: V6_CELLS, axis: false } : kind === 'rows' ? { cells: ROWS_CELLS, axis: false, stock: ROWS_STOCK }
    : kind === 'calm' ? { cells: ROWS_CELLS, axis: false, stock: ROWS_STOCK, camAlone: CALM } : {});
const fileFor = (page, kind) => buildEstimate(new Uint8Array(page.binaryBuffer), page.session, fileOptions(kind));
const estimateFor = (page, kind) => (kind === 'none' ? null : notebookEntry(fileFor(page, kind), page.session));
/**
 * The next day: the page is closed and opened again on the same session and car. What the app keeps
 * is there (the session's runs and simulation, the car's parked test, driving test and measured
 * results in the browser's storage); what lived only in the page is gone.
 */
async function nextDay(w) {
    const old = w.page;
    if (old.recording) old.stopRecord();
    const runs = old.runs.slice(), carImage = old.carImage;
    old.kill();
    const page = new SimPage({ car: w.car, base: w.base, clock, sessionId: w.sessionId });
    page.runs = runs; page.carImage = carImage;
    const entry = estimateFor(page, w.kind);
    if (entry) await page.addNotebookEntry(entry);
    w.page = page; w.voice = new Voice(page, clock);
    await page.readBaseline(); await page.rerender();
}

for (const { tag, kind, name, base } of CARS) {
    const w = world({ sessionId: `daily-${kind}`, base, kind, name });
    const { car, dr } = w;
    let { page, voice } = w;
    const out = { tag, name, kind, days: 1 };
    report.cars.push(out);
    const t0 = clock.now;
    { const entry = estimateFor(page, kind); if (entry) await page.addNotebookEntry(entry); }

    // ── 1 ─────────────────────────────────────────────────────────────────────────────────────────
    if (kind === 'none') {
        section(`${tag}1 ${w.name}：PATCH の確認（最初に AI が言う）`);
        {
            const st = await voice.call('tuner_status');
            const f = st.vanos?.flow;
            check(`${tag}1.1`, '「チューニングを始めたい」と言われた AI が最初に読むもの：車に入っている項目と、入っていない項目。この車は PATCH と TANK VENT が入っていて、WOT TH と DS2 VMAX が入っていない（2026-12-26 の車と同じ）',
                f?.step === 'patch' && f.patches?.missing?.join() === 'WOT TH,DS2 VMAX' && f.patches.inCar.join() === 'PATCH,TANK VENT' && /WOT TH、DS2 VMAX が車に入っていません（PATCH、TANK VENT は入っています）/.test(f.patches.words),
                `次に行うこと ${f?.step}。「${f?.patches?.words}」`);
            const early = await voice.call('tuner_vanos_prepare');
            check(`${tag}1.2`, 'WOT TH を書き込む前は、テストの準備を頼んでも始まらず、理由を答える', early.prepared === false && /WOT TH、DS2 VMAX が車に入っていません/.test(early.said ?? ''), `「${early.said}」`);
            const ask = await voice.call('tuner_prepare_write', { what: 'wot_th' });
            const on = await voice.call('tuner_prepare_write', { what: 'wot_th', confirmed: true });
            const w0 = await page.write();           // the person presses WRITE
            await clock.advance(10_000); car.keyCycle();
            const re = await voice.call('tuner_connect');
            const f1 = (await voice.call('tuner_status')).vanos?.flow;
            const inCar = readLogicPatches(car.image.buffer.slice(0));
            check(`${tag}1.3`, '「はい」で AI が WOT TH をオンにして WRITE の画面を出し、人が WRITE を押す。キーを戻すと AI が接続し直し、停車中のテストまでに要る三つは入っていると言える。DS2 VMAX は人が頼まなかったので、オンにならない。二つの VANOS マップと VE テーブルは変わらない',
                ask.prepared === false && on.prepared === true && on.wrote === false && w0.written && inCar.applyWotDisable && inCar.applyPatch && inCar.applyTankVentDisable && !inCar.applyDs2Vmax && re.connected === true
                && f1?.patches?.missing?.length === 0 && f1.step === 'record' && tablesOf(car.image) === tablesOf(BASE),
                `「${ask.ask}」→「${on.said}」→ 書き込み後：「${f1?.patches?.words}」次に行うこと ${f1?.step}`);
        }

    }

    // ── 2 ─────────────────────────────────────────────────────────────────────────────────────────
    section(`${tag}2 ${w.name}：日常の走行を記録する`);
    const log = await voice.call('tuner_start_log');
    await dailyDrive(w);
    const stop = await voice.call('tuner_stop_log', { confirmed: true });
    await page.readBaseline();
    const samples = page.runs.flat();
    const moving = samples.filter(s => s.vehicleSpeed > 5);
    const stats = {
        samples: samples.length, minutes: Math.round(clock.now / 60000),
        rpm1500to2500: share(moving, s => s.rpm >= 1500 && s.rpm < 2500), rpmFrom2950: share(moving, s => s.rpm >= 2950),
        roUnder2p4: share(moving, s => s.rawLoad < 2.4), roMax: Math.max(...moving.map(s => s.rawLoad)), topKmh: Math.max(...moving.map(s => s.vehicleSpeed)),
        coolant: [Math.min(...samples.map(s => s.coolantTemp)), Math.max(...samples.map(s => s.coolantTemp))],
    };
    out.drive = stats;
    check(`${tag}2.1`, '記録は声で始まり、声で終わる（止める前に確認する）', log.started === true && stop.stopped === true && samples.length > 300, `${samples.length} サンプル`);
    check(`${tag}2.2`, `模擬の走行は、2026-12-26 の実際の走行と同じ使い方：走行中のサンプルの 8 割前後が 1,500〜2,500 rpm（実際 ${pct0(REAL.shareRpm1500to2500)}）、2,950 rpm 以上はわずか（実際 ${pct0(REAL.shareRpmFrom2950)}）、RO 2.4 未満が 9 割以上（実際 ${pct0(REAL.shareRoUnder2p4)}）、水温は 75 ℃ に届かない（実際 ${REAL.coolantC[0]}〜${REAL.coolantC[1]} ℃）`,
        Math.abs(stats.rpm1500to2500 - REAL.shareRpm1500to2500) <= 0.1 && stats.rpmFrom2950 <= 0.05 && stats.roUnder2p4 >= 0.9 && stats.coolant[1] < 75,
        `1,500〜2,500 rpm ${pct0(stats.rpm1500to2500)}、2,950 rpm 以上 ${r1(stats.rpmFrom2950 * 100)} %、RO 2.4 未満 ${pct0(stats.roUnder2p4)}、RO の最大 ${r1(stats.roMax)}、最高 ${Math.round(stats.topKmh)} km/h、水温 ${stats.coolant[0]} ℃`);


    // ── 3 ─────────────────────────────────────────────────────────────────────────────────────────
    section(`${tag}3 ${w.name}：走った所が、画面と AI の答えに出る`);
    const cov = await voice.call('tuner_vanos_coverage', { maxRows: 60 });
    await page.rerender();
    const order = page.tabs.order;
    const offered = order.filter(o => o.today.offered && o.cell.source === 'driving');
    const maps = { intake: readVanosMap(car.image, 'intake'), exhaust: readVanosMap(car.image, 'exhaust') };
    const onMapPoint = (c) => maps[c.cam].rpm.some(x => Math.abs(x - c.rpm) < 1) && maps[c.cam].load.some(y => Math.abs(y - c.ro) < 0.011);
    const counts = cov.drivenWithoutSimulationCount ?? {};
    out.cells = { intake: counts.intake ?? 0, exhaust: counts.exhaust ?? 0, simulationNotPossible: cov.notPossibleCount ?? 0, simulationPossible: cov.possibleCount ?? 0, words: cov.words };
    const simOffered = order.filter(o => o.today.offered && o.cell.source !== 'driving');
    check(`${tag}3.1`, kind === 'none' ? 'シミュレーションが無くても、走行データのあるセルが出る（設計 D8）'
        : kind === 'above' ? 'シミュレーションのあるセルは、今回の走行では一つも測定できない（2026-12-26 と同じ）。それでも、走行データのあるセルが出る'
            : 'シミュレーションのセルのうち走行の範囲にあるものは測定でき、シミュレーションにテストするセルが無い所（RO 1.6 以下）は、走行データのあるセルとして出る。シミュレーションのセルがあるマップの点は、走行データのあるセルに入らない',
        counts.intake > 0 && counts.exhaust > 0 && offered.length === counts.intake + counts.exhaust
        && (kind === 'none' ? cov.possibleCount === 0 && cov.notPossibleCount === 0
            : kind === 'above' ? cov.possibleCount === 0 && cov.notPossibleCount > 0
                : cov.possibleCount >= 2 && simOffered.length === cov.possibleCount && offered.some(o => o.cell.cam === 'intake' && o.cell.ro <= 1.6)
                    && simOffered.every(x => !offered.some(o => o.cell.cam === x.cell.cam && o.cell.rpm === x.cell.rpm && Math.abs(o.cell.ro - x.cell.ro) < 0.011))),
        `シミュレーションのあるセル：測定できる ${cov.possibleCount}・できない ${cov.notPossibleCount}。走行データのあるセル：吸気 ${counts.intake}・排気 ${counts.exhaust}`);
    check(`${tag}3.2`, 'AI が読み上げる文が、そのことを言う（セルの数と、5° ずつ測定すること）',
        new RegExp(`走行データのあるセルは、吸気 ${counts.intake}・排気 ${counts.exhaust} です`).test(cov.words ?? '') && /5° ずつ/.test(cov.words)
        && (kind === 'none' ? !/シミュレーションのある/.test(cov.words) : kind === 'above' ? /シミュレーションを計算した範囲の外です/.test(cov.words) : new RegExp(`今回の走行データで測定できるのは ${cov.possibleCount} セルです`).test(cov.words)),
        `「${cov.words}」`);
    const carKw = (c) => Math.round(vanosMapTarget(maps[c.cam], c.rpm, c.ro));
    check(`${tag}3.3`, '出るセルは、どれも車の VANOS マップの格子の点（そのカムのマップの回転数と RO の軸の値）で、部分負荷。角度は車のマップの値',
        offered.every(o => o.cell.source === 'driving' && onMapPoint(o.cell) && o.cell.ro < 85 && Math.abs(displayKw(o.cell.cam, o.cell.car_angles[o.cell.cam]) - carKw(o.cell)) <= 0.51),
        offered.slice(0, 8).map(o => `${camJa(o.cell.cam)} ${o.cell.rpm} rpm・RO ${o.cell.ro}`).join('、') + ` …（${offered.length} セル）`);
    {
        // Where this car idles, parked: 800 rpm, RO 0.27. The cells of the two maps nearest to it.
        const idleOf = (cam) => { const m = maps[cam]; const near = (ax, v) => ax.reduce((b, x) => (Math.abs(x - v) < Math.abs(b - v) ? x : b)); return { rpm: near(m.rpm, 800), ro: near(m.load, 0.27) }; };
        const at = { intake: idleOf('intake'), exhaust: idleOf('exhaust') };
        check(`${tag}3.3b`, '停車してアイドリングしていたセルは、走行データのあるセルに入らない（走行ではない。車は、アイドリング中にカムの基準位置を学習するので、そこは測定も書き込みもしない）',
            ['intake', 'exhaust'].every(cam => !order.some(o => o.cell.cam === cam && o.cell.rpm === at[cam].rpm && Math.abs(o.cell.ro - at[cam].ro) < 0.011)),
            `アイドリングのセル：吸気 ${at.intake.rpm} rpm・RO ${r2(at.intake.ro)}、排気 ${at.exhaust.rpm} rpm・RO ${r2(at.exhaust.ro)}`);
    }
    for (const cam of ['intake', 'exhaust']) {
        const ax = gridAxes(page.tabs.test, cam);
        const mine = order.filter(o => o.today.offered && o.cell.cam === cam && o.cell.ro < 85);
        const shown = screenCells(page.tabs.today, cam);
        check(`${tag}3.4${cam === 'intake' ? 'a' : 'b'}`, `実証テストの画面（${camJa(cam)}）：マップの軸に走った所の回転数と RO が入り、セルに通過回数が出る（2026-12-26 は一つも出なかった）`,
            mine.every(o => ax.rpm.includes(o.cell.rpm) && ax.ro.some(y => Math.abs(y - o.cell.ro) < 0.011)) && shown >= mine.length && page.tabs.listed.some(o => o.cell.cam === cam),
            `回転数の軸 ${ax.rpm.join('、')}／RO の軸 ${ax.ro.join('、')}`);
    }
    {
        const f = (await voice.call('tuner_status')).vanos?.flow;
        check(`${tag}3.5`, '次に行うことは、停車中の動作テスト（「今回できる検証がありません」で止まらない）', f?.step === 'idleTest', `次に行うこと ${f?.step}`);
    }

    if (kind === 'rows') {
        const key = (c) => `${c.cam}:${c.rpm}:${r2(c.ro)}`;
        const say = (c) => `${camJa(c.cam)} ${c.rpm} rpm・RO ${r2(c.ro)}`;
        const simAt = new Set(order.filter(o => o.cell.source !== 'driving').map(o => key(o.cell)));
        const listedDriven = order.filter(o => o.cell.source === 'driving');
        const have = new Set(listedDriven.map(o => key(o.cell)));
        const blocked = listedDriven.filter(o => !o.today.offered);
        // The same record read with no simulation at all: what the driving alone gives.
        const read = await page.readBaseline();
        const alone = todaysChecks(NO_FILL, read.baseline, read.axes, { maps: page.cam.maps }).driven;
        drivenWithNoSimulationNear = alone;
        const lost = alone.filter(c => !have.has(key(c)) && !simAt.has(key(c)));
        const onRow = (c) => ROWS_STOCK.rpm.includes(c.rpm) && ROWS_STOCK.ro.some(y => Math.abs(y - c.ro) < 0.011);
        const atRow = offered.filter(o => onRow(o.cell));
        check(`${tag}3.6`, 'シミュレーションのファイルがあっても、走った所は画面から消えない：同じ走行記録をシミュレーション無しで読んだときに出るセルは、ファイルを読んだあとも一つも欠けない（走行データのあるセルのままか、そのカムのシミュレーションのセル）。ファイルが車の角度のまま計算した行（提案が車の角度と同じで、テストするセルが無い行。RO 0.8 以下を含む）でも同じ',
            alone.length > 0 && lost.length === 0 && atRow.some(o => o.cell.ro <= 0.81) && atRow.some(o => o.cell.ro > 0.81),
            `シミュレーション無しで読むと ${alone.length} セル。そのうち欠けたもの ${lost.length}${lost.length ? `（${lost.map(say).join('、')}）` : ''}。ファイルが車の角度のまま計算した点にある、走行データのあるセル ${atRow.length}（${atRow.slice(0, 6).map(o => say(o.cell)).join('、')} …）`);
        {
            const passes = (c) => page.tabs.today.driven.find(d => key(d) === key(c))?.visitsSeen ?? 0;
            const next = (c) => order.some(o => o.cell.source !== 'driving' && o.cell.cam === c.cam && (o.cell.rpm === c.rpm || Math.abs(o.cell.ro - c.ro) < 0.011));
            check(`${tag}3.6b`, 'シミュレーションのセルの隣にあって、今回の走行では測定できない走行データのあるセル（測定の計画では隣のシミュレーションのセルを車の角度のままにするので、カムが追従できない）：画面に通過回数と一緒に残り、「今回は測定できないセル」に理由（アクセルが一定でない）つきで入る。測定の計画には入らない。AI への答えは、測定できる数と分けて数える',
                blocked.length > 0 && blocked.every(o => o.today.why === 'notSteady' && passes(o.cell) > 0 && next(o.cell))
                && ['intake', 'exhaust'].every(cam => !(planGroup(order, cam, [])?.cells ?? []).some(c => blocked.some(o => key(o.cell) === key(c)))
                    && (cov.drivenNotMeasurableTodayCount?.[cam] ?? 0) === blocked.filter(o => o.cell.cam === cam).length),
                blocked.map(o => `${say(o.cell)}（通過 ${passes(o.cell)} 回）`).join('、'));
        }
        const moved = ROWS_CELLS.filter(c => c.cam === 'exhaust');
        check(`${tag}3.7`, 'シミュレーションが片方のカムだけを動かすセル：そのカムではシミュレーションのセルで、走行データのあるセルには入らない。もう片方のカムの、同じ RO の行のセルは、走行データのあるセルのまま',
            moved.every(c => simAt.has(key(c)) && !have.has(key(c))) && moved.every(c => offered.some(o => o.cell.cam === 'intake' && Math.abs(o.cell.ro - c.ro) < 0.011)),
            moved.map(c => `${say(c)}：排気はシミュレーション、吸気は ${offered.filter(o => o.cell.cam === 'intake' && Math.abs(o.cell.ro - c.ro) < 0.011).map(o => `${o.cell.rpm} rpm`).join('・')} が走行データのあるセル`).join('／'));
        const saidN = Number((cov.words ?? '').match(/測定できるのは (\d+) セル/)?.[1] ?? NaN);
        const simPoints = new Set(simOffered.map(o => `${o.cell.rpm}:${r2(o.cell.ro)}`));
        const stockPassed = read.today.driven.length && page.tabs.fill.fill.cells.filter(c => onRow(c) && !simPoints.has(`${c.rpm}:${r2(c.ro)}`) && read.baseline.points.some(p => Math.abs(p.rpm - c.rpm) <= 100 && Math.abs(p.ro - c.ro) <= 0.1)).length;
        check(`${tag}3.8`, 'AI が読み上げる「シミュレーションのあるセルのうち、今回の走行データで測定できるのは N セル」の N は、シミュレーションがカムを動かす点のうち今回測定できる数。車の角度のまま計算しただけの点は、走っていても数えない',
            saidN === simPoints.size && stockPassed > 0 && page.tabs.today.possible.every(p => simPoints.has(`${p.cell.rpm}:${r2(p.cell.ro)}`)),
            `読み上げた数 ${saidN}、今回測定できるシミュレーションのセル ${simOffered.length}（${simOffered.map(o => say(o.cell)).join('、')}）。車の角度のまま計算した点で今回走ったもの ${stockPassed}`);
        for (const cam of ['intake', 'exhaust']) {
            const points = new Set([...page.tabs.today.possible.filter(p => p.form === 'pass').map(p => `${p.cell.rpm}:${r2(p.cell.ro)}`), ...page.tabs.today.driven.filter(d => d.cam === cam).map(d => `${d.rpm}:${r2(d.ro)}`)]);
            check(`${tag}3.9${cam === 'intake' ? 'a' : 'b'}`, `実証テストの画面（${camJa(cam)}）：「走行データあり」のセルの数は、画面のマップで通過回数が出るセルの数と同じ（同じ点を二度数えない）`,
                screenCells(page.tabs.today, cam) === points.size, `画面の数 ${screenCells(page.tabs.today, cam)}、通過回数が出るセル ${points.size}`);
        }
        const first = { intake: planGroup(order, 'intake', []), exhaust: planGroup(order, 'exhaust', []) };
        check(`${tag}3.10`, '測定の順番：どちらのカムも、最初の測定はシミュレーションのセル（空気量が変わる見込みのある所）。走行データのあるセルは、その次',
            first.intake?.from === 'simulation' && first.exhaust?.from === 'simulation' && first.exhaust.cells.every(c => moved.some(m => m.rpm === c.rpm)),
            `吸気：${first.intake?.from}（${first.intake?.cells.length} セル）、排気：${first.exhaust?.from}（${first.exhaust?.cells.map(say).join('、')}）`);
    }
    // The driven cells the simulation computed as "this cam changes no air here" (car E).
    let calmCells = [];
    if (kind === 'calm') {
        const key = (c) => `${c.cam}:${c.rpm}:${r2(c.ro)}`;
        const say = (c) => `${camJa(c.cam)} ${c.rpm} rpm・RO ${r2(c.ro)}`;
        const listed = order.filter(o => o.cell.source === 'driving');
        const have = new Set(listed.map(o => key(o.cell)));
        const read = await page.readBaseline();
        // The same record and the same file without what a cam alone gains (car D's file).
        const before = todaysChecks({ fill: page.tabs.fill.fill }, read.baseline, read.axes, { maps: page.cam.maps }).driven;
        // The rule, said on its own, from the file itself: a map point of a cam is left unmeasured when
        // every point of the file's results nearest to it has a value under every setting, each under
        // the least air gain that is written.
        const file = fileFor(page, kind);
        const near = (axis, v) => axis.reduce((b, x) => (Math.abs(x - v) < Math.abs(b - v) ? x : b));
        const said = new Map();
        for (const cam of ['intake', 'exhaust']) {
            const roAxis = maps[cam].load.filter(y => y < 85);
            for (const ro of new Set(file.results.rows.map(r => r.ro))) {
                if (ro >= 85) continue;
                file.results.rpm.forEach((rpm, k) => {
                    // A file's row is kf_rf_soll's opening; on the cam's map it is that times the DME's factor (opening.ts).
                    const k2 = `${cam}:${near(maps[cam].rpm, rpm)}:${r2(near(roAxis, mapRoAt(page.tabs.test.roFactor, rpm, ro)))}`;
                    said.set(k2, [...(said.get(k2) ?? []), ...file.results.rows.filter(r => r.ro === ro).map(r => r.cam_alone_gain_pct?.[cam][k] ?? null)]);
                });
            }
        }
        const MAX_RO = CHECK_DEFAULTS.noChangeMaxRo;       // the range the owner answered for (card, 2026-12-26)
        const ruleCalm = (c) => { const v = said.get(key(c)); return r2(c.ro) <= MAX_RO && !!v && v.every(x => x !== null && x < WRITE_PICK.minAirPct); };
        const why = (c) => { const v = said.get(key(c)); return !v ? 'ファイルに点が無い' : v.some(x => x === null) ? '計算していない点がある' : `最大 ${r2(Math.max(...v))} %${r2(c.ro) > MAX_RO ? `、RO ${MAX_RO} より上` : ''}`; };
        const calm = listed.filter(o => o.today.why === 'noChange');
        calmCells = calm.map(o => o.cell);
        const passes = (c) => page.tabs.today.driven.find(d => key(d) === key(c))?.visitsSeen ?? 0;
        const lost = before.filter(c => !have.has(key(c)));
        check(`${tag}3.6`, '「空気量が変わらない」の項目があるファイルを読んでも、走った所は画面から消えない：同じ走行記録を、その項目の無い同じファイルで読んだときに出る走行データのあるセルは、一つも欠けない',
            before.length > 0 && lost.length === 0 && listed.length === before.length,
            `項目なしで読むと ${before.length} セル、項目ありで ${listed.length} セル。欠けたもの ${lost.length}${lost.length ? `（${lost.map(say).join('、')}）` : ''}`);
        check(`${tag}3.7`, `測定しないセルは、決まりどおり：RO ${MAX_RO} 以下の行（運営者がカードで答えた範囲）で、そのカムのマップの点に最も近いファイルの点が全部、どの設定でも値を持ち、どれも ${WRITE_PICK.minAirPct} % 未満（書き込みの決まりと同じ数）のセルだけ。そのセルは画面に通過回数と一緒に残り、理由は「空気量が変わらない」、どちらのカムの測定の計画にも入らない`,
            calm.length > 0 && calm.some(o => o.cell.ro <= 0.81) && listed.every(o => (o.today.why === 'noChange') === ruleCalm(o.cell) && (o.today.why !== 'noChange' || !o.today.offered))
            && calm.every(o => passes(o.cell) > 0 && passesAt(page.tabs.today, o.cell.rpm, o.cell.ro, o.cell.cam) > 0)
            && ['intake', 'exhaust'].every(cam => !(planGroup(order, cam, [])?.cells ?? []).some(c => calm.some(o => key(o.cell) === key(c)))),
            `測定しないセル ${calm.length}：${calm.map(o => `${say(o.cell)}（通過 ${passes(o.cell)} 回、${why(o.cell)}）`).join('、')}`);
        {
            const low = listed.filter(o => o.today.why !== 'noChange' && o.cell.ro <= 1.21);
            const above = low.filter(o => r2(o.cell.ro) > MAX_RO && said.get(key(o.cell))?.every(x => x !== null && x < WRITE_PICK.minAirPct));
            check(`${tag}3.8`, `ファイルが計算していない所、空気量が変わると計算した所、RO ${MAX_RO} より上の所（ファイルが ${WRITE_PICK.minAirPct} % 未満と計算していても）は、今までどおり 5° ずつ測定する`,
                low.length > 0 && low.every(o => !ruleCalm(o.cell)) && low.some(o => o.today.offered) && above.length > 0,
                low.map(o => `${say(o.cell)}（${why(o.cell)}${o.today.offered ? '' : '、今回は測定できない'}）`).join('、'));
        }
        {
            const n = (cam) => calm.filter(o => o.cell.cam === cam).length;
            check(`${tag}3.9`, 'AI への答え：測定しないセルの数を、測定するセルの数と分けて答え、読み上げる文が理由を言う',
                (cov.drivenNoAirChangeCount?.intake ?? 0) === n('intake') && (cov.drivenNoAirChangeCount?.exhaust ?? 0) === n('exhaust')
                && new RegExp(`吸気 ${n('intake')}・排気 ${n('exhaust')} は、シミュレーションでカムを動かしても空気量が変わらないセルなので、測定しません`).test(cov.words ?? '')
                && offered.every(o => !calm.some(x => key(x.cell) === key(o.cell))),
                `「${cov.words}」`);
        }
        for (const cam of ['intake', 'exhaust']) {
            const same = screenCells(page.tabs.today, cam) === screenCells({ possible: page.tabs.today.possible, driven: before }, cam);
            check(`${tag}3.10${cam === 'intake' ? 'a' : 'b'}`, `実証テストの画面（${camJa(cam)}）：「走行データあり」のセルの数は、項目の無いファイルのときと同じ`,
                same, `${screenCells(page.tabs.today, cam)} セル`);
        }
        {
            // The two openings (2026-12-27). The real file's rows are kf_rf_soll's (RO 0.39, 0.61, 0.81,
            // 1.0, 1.1, 1.2, 1.39, 1.61, 2.4), not the map's, and it reads the car's angle at the row
            // times the DME's factor. The same recorded drive is read here with a file of those rows:
            // read with one opening (the app until 2026-12-27) an unchanged proposal looks like a cam
            // move below 2,400 rpm, and the driven cell there is in no list (the real drive, 2026-12-26:
            // exhaust 2,100 rpm at RO 0.4 and 0.8, 1,300 rpm at RO 0.8).
            const f = page.tabs.test.roFactor;
            const REAL_ROWS = { rpm: ROWS_STOCK.rpm, ro: [0.39, 0.61, 0.81, 1.0, 1.1, 1.2, 1.39, 1.61, 2.4] };
            const REAL_ALONE = (setting, ro, rpm) => {
                const c2 = setting === 'C2';
                if (ro === 0.39) return [2100, 2200, 2400, 2700].includes(rpm) ? { intake: 0, exhaust: 0 } : null;
                if (ro === 0.61) return { intake: 0, exhaust: 0 };
                if (ro === 0.81) return { intake: c2 ? -0.09 : 0, exhaust: c2 ? 0.07 : 0.02 };
                if (ro === 1.0) return { intake: 0.2, exhaust: rpm >= 2700 ? (c2 ? 0.3 : 0.17) : (c2 ? 1.62 : 0.9) };
                if (ro === 1.1) return { intake: 0.3, exhaust: c2 ? 2.5 : 0.69 };
                if (ro === 1.2) return { intake: c2 ? 0.49 : 0.3, exhaust: c2 ? 1.16 : 3.61 };
                return null;
            };
            const real = buildEstimate(new Uint8Array(page.binaryBuffer), page.session, { cells: ROWS_CELLS, axis: false, stock: REAL_ROWS, camAlone: REAL_ALONE });
            const lists = (fac) => {
                const t = todaysChecks({ fill: fillView(real, fac).fill, camAlone: camAloneView(real, fac) }, read.baseline, read.axes, { maps: page.cam.maps });
                const sim = new Set([...t.possible, ...t.notPossible].flatMap(p => ['intake', 'exhaust'].map(cam => `${cam}:${p.cell.rpm}:${r2(p.cell.ro)}`)));
                return { t, driven: new Set(t.driven.map(key)), sim };
            };
            const alone = todaysChecks(NO_FILL, read.baseline, read.axes, { maps: page.cam.maps }).driven;
            const low = alone.filter(c => c.rpm < 2400);
            const two = lists(f), one = lists(ONE_OPENING);
            const lostOf = (l) => alone.filter(c => !l.driven.has(key(c)));
            // A driven cell may leave the driven list only for a test cell of the file at that map point.
            const testAt = new Set(real.test.cells.filter(c => c.ro < 85).map(c => `${c.cam}:${near(maps[c.cam].rpm, c.rpm)}:${r2(near(maps[c.cam].load.filter(y => y < 85), mapRoAt(f, c.rpm, c.ro)))}`));
            const unexplained = (l) => lostOf(l).filter(c => !testAt.has(key(c)));
            check(`${tag}3.11`, '実物と同じ行（空気量の表の RO）のファイルを読んでも、2,400 rpm より下の走った所が一覧から消えない：シミュレーション無しで読んだときに出るセルは、ファイルにテストするセルがあるマップの点を除いて、全部「走行データのあるセル」に残る。今までの読み方（二つの RO を同じ数として読む）では、同じファイルで消えるセルがある',
                low.length > 0 && unexplained(two).length === 0 && unexplained(one).length > 0,
                `シミュレーション無しで読むと ${alone.length} セル（2,400 rpm より下 ${low.length}）。直した読み方で消えたもの ${unexplained(two).length}。今までの読み方では ${unexplained(one).length}（${unexplained(one).slice(0, 8).map(say).join('、')}）`);
            // The rule for "not measured", from the file itself, with each file point at its opening on the map.
            const saidReal = new Map();
            for (const cam of ['intake', 'exhaust']) {
                const roAxis = maps[cam].load.filter(y => y < 85);
                for (const row of real.results.rows) {
                    if (row.ro >= 85) continue;
                    real.results.rpm.forEach((rpm, k) => {
                        const k2 = `${cam}:${near(maps[cam].rpm, rpm)}:${r2(near(roAxis, mapRoAt(f, rpm, row.ro)))}`;
                        saidReal.set(k2, [...(saidReal.get(k2) ?? []), row.cam_alone_gain_pct?.[cam][k] ?? null]);
                    });
                }
            }
            const ruleReal = (c) => { const v = saidReal.get(key(c)); return r2(c.ro) <= MAX_RO && !!v && v.every(x => x !== null && x < WRITE_PICK.minAirPct); };
            const not = two.t.driven.filter(c => c.noChange), wrong = two.t.driven.filter(c => !!c.noChange !== ruleReal(c));
            check(`${tag}3.12`, `そのファイルで「測定しないセル」になるのは、決まりどおりの所だけ：RO ${MAX_RO} 以下の行で、マップのその点に最も近いファイルの点（ファイルの RO に車の係数を掛けて、マップの RO に直して比べる）が全部、どの設定でも ${WRITE_PICK.minAirPct} % 未満`,
                not.length > 0 && wrong.length === 0,
                `測定しないセル ${not.length}：${not.map(say).join('、')}。走行データのあるセル ${two.t.driven.length}${wrong.length ? `。決まりと違うもの：${wrong.map(say).join('、')}` : ''}`);
            out.twoOpenings = { drivenAlone: alone.length, below2400: low.length, lostNow: unexplained(two).length, lostBefore: unexplained(one).map(say), notMeasured: not.map(say) };
        }
        {
            // What leaving those cells at the car's angle costs their neighbours: said, not judged.
            const was = new Set(before.filter(c => !c.notSteady).map(key));
            const now = listed.filter(o => o.today.why === 'notSteady' && was.has(key(o.cell)));
            const stay = listed.filter(o => o.today.offered).length;
            note(`${tag}3`, `測定するセルは、項目の無いファイルのときの ${was.size} から ${stay} に減った（測定しない ${calm.length}）。測定しないセルを車の角度のままにするので、その隣で今回は測定できなくなったセル：${now.length}${now.length ? `（${now.map(o => say(o.cell)).join('、')}）` : ''}。`);
            out.calm = { before: was.size, measured: stay, notMeasured: calm.length, neighboursBlocked: now.length };
        }
    }
    if (kind === 'above' || kind === 'rows') { out.minutes = Math.round((clock.now - t0) / 60000); for (const h of page.loops) clearInterval(h); continue; }

    // ── 4 ─────────────────────────────────────────────────────────────────────────────────────────
    section(`${tag}4 ${w.name}：水温 ${COOLANT_C} ℃ のまま、停車中の動作テスト`);
    const adapt0 = { ...car.vanosAdapt };
    const cleared = () => car.events.filter(e => /VANOS adaptations cleared/.test(e.what)).length;
    await dr.park(5);
    const idle = await sayYes(w);
    check(`${tag}4.1`, `水温 ${COOLANT_C} ℃ で、停車中の動作テストが始まり、合格する（2026-12-26 は「75 ℃ 未満」で断られた。車のプログラムには VANOS を水温で止める条件が無い）。読み上げる文は水温も学習値も言わない`,
        idle.prep.prepared === true && idle.prep.what === 'idleTest' && !/水温|学習値/.test(idle.prep.readOut) && idle.start?.started === true && idle.start.passed === true,
        `「${idle.prep.readOut}${idle.prep.ask}」→「${idle.start?.said}」`);
    check(`${tag}4.2`, 'VANOS の学習値は消さない（テストの前と同じ値。運営者の決定、2026-12-26）',
        cleared() === 0 && car.vanosAdapt.evan1_adap === adapt0.evan1_adap && car.vanosAdapt.avan1_adap === adapt0.avan1_adap, `吸気 ${car.vanosAdapt.evan1_adap}°・排気 ${car.vanosAdapt.avan1_adap}°、消した回数 ${cleared()}`);
    if (page.cam.needsUnplugCheck) {
        const cable = await sayYes(w);
        page.linkLost(); await clock.advance(5000);
        car.linkUp = true; await voice.call('tuner_connect'); await clock.advance(12000);
        const f = (await voice.call('tuner_status')).vanos?.flow;
        check(`${tag}4.3`, 'ケーブルを抜いたときに車が指令を解除することも確かめて、停車中の確認が済む',
            cable.prep.what === 'unplugCheck' && page.cam.idlePassed && f?.step === 'patch', `次に行うこと ${f?.step}。「${f?.last?.said}」`);
    }
    {
        // The DME takes no cam command above 20 km/h as delivered. A car patched before the switch existed meets it here.
        const f = (await voice.call('tuner_status')).vanos?.flow;
        const early = await voice.call('tuner_vanos_prepare');
        check(`${tag}4.4`, '走行中のテストの前に、まだ入っていない DS2 VMAX だけを、理由と一緒に言う。テストは始まらない',
            f?.step === 'patch' && f.patches.missing.join() === 'DS2 VMAX' && /20 km\/h を超えると DME がカム角の指令を断ります/.test(f.patches.words) && early.prepared === false && early.said === f.patches.words, `「${f?.patches?.words}」`);
        const holdBefore = readLogicPatches(car.image.buffer.slice(0)).applyRfKorrHold;
        const ask = await voice.call('tuner_prepare_write', { what: 'patch' });
        const on = await voice.call('tuner_prepare_write', { what: 'patch', confirmed: true });
        const before = Uint8Array.from(car.image);
        const w1 = await page.write();
        const moved = [...car.image.keys()].filter(i => car.image[i] !== before[i]);
        await clock.advance(10_000); car.keyCycle();
        const re = await voice.call('tuner_connect');
        const f1 = (await voice.call('tuner_status')).vanos?.flow;
        check(`${tag}4.5`, '「はい」で AI が DS2 VMAX だけをオンにし、人が WRITE を押す。変わるのは二つの制限のバイトとチェックサムだけで、K HOLD は人が決めたまま。停車中のテストはやり直さず、走行中の動作テストに進む',
            /^DS2 VMAX は、いまオフです/.test(ask.ask ?? '') && on.prepared === true && on.wrote === false && w1.written && DS2_VMAX.ADDRESSES.every(a => car.image[a] === 0xFF && moved.includes(a))
            && moved.length <= 2 + 8 && readLogicPatches(car.image.buffer.slice(0)).applyRfKorrHold === holdBefore && re.connected === true && page.cam.idlePassed && f1?.step === 'followCheck',
            `「${ask.ask}」→「${on.said}」。変わったバイト ${moved.map(a => '0x' + a.toString(16)).join(' ')}。次に行うこと ${f1?.step}`);
    }


    // ── 5 ─────────────────────────────────────────────────────────────────────────────────────────
    section(`${tag}5 ${w.name}：走行中の動作テストと、カム角の測定（5° ずつ）`);
    out.tests = [];
    const follow = await runTest(w, undefined, { maxRounds: 1 });
    out.tests.push(lineOf('走行中の動作テスト', follow));
    check(`${tag}5.1`, '走行中の動作テスト：走行データのあるセルの範囲で、カム角を変えずに、指令にカムが追従するかを確かめる。日常の走り方のまま合格する',
        follow.byVoice.prep.what === 'followCheck' && follow.byVoice.start?.started === true && follow.plan?.steps.length === 1 && page.cam.followChecked
        && page.cam.followCheck?.passed === true && follow.standingCommands === 0 && follow.stayedFar === 0,
        `「${follow.byVoice.prep.readOut}」範囲 ${boxOf(follow.plan)}。追従の開始 ${follow.follow?.engagements ?? '—'} 回、戻りを確かめた ${follow.follow?.letGoes ?? '—'} 回。追従させていたサンプル ${follow.followed}、カムと車のマップの差：中央値 ${r1(follow.offMedian)}°、9 割が ${r1(follow.off90)}° 以内、最大 ${r1(follow.farthestFromMap)}°。停車中に出した指令 ${follow.standingCommands} 回`);
    check(`${tag}5.1b`, 'アクセルを急に動かしてカムが車のマップから 8° より離れたときは、次のサンプルで指令を解除する（8° より離れたまま追従を続けたサンプルが無い）',
        follow.stayedFar === 0, `8° より離れたサンプル ${follow.farSamples}／${follow.followed}、そのまま続けたサンプル ${follow.stayedFar}`);
    if (follow.farthestFromMap > 8) note(`${tag}5.1`, `日常の走行の範囲（RO 0.8〜2.4）では、吸気のマップが RO で大きく変わる（RO 0.8 で 60°、RO 2.4 で 40〜45°）。アクセルを急に動かすと、次のサンプル（0.43 秒後）で指令を解除するまでの間、カムが車のマップから最大 ${r1(follow.farthestFromMap)}° 離れた（追従していた ${follow.followed} サンプルのうち ${follow.farSamples}）。高い回転数・大きい RO の走行では最大 7.2° だった。`);
    const LIMIT = { intake: [0, 60], exhaust: [0, 45] };           // what each map can store, °KW (ds2.ts VANOS_STORABLE)
    const storable = (cam, a) => a >= LIMIT[cam][0] - 0.01 && a <= LIMIT[cam][1] + 0.01;
    const keyOf = (c) => `${c.rpm}:${c.ro}`;
    /** What the car measured so far at each change of a cell's angle (degrees from the car's map → %). */
    const measured = (cam) => {
        const by = new Map();
        for (const h of page.cam.stepResults()) {
            if (!h.pass || h.pass.cam !== cam || h.ratio === null || h[cam] === null) continue;
            const k = keyOf(h.pass.cell);
            const car = carKw({ cam, rpm: h.pass.cell.rpm, ro: h.pass.cell.ro });
            if (!by.has(k)) by.set(k, new Map());
            by.get(k).set(Math.round(h[cam] - car), (h.ratio - 1) * 100);
        }
        return by;
    };
    /** The rule (design §3.5, D8), said on its own: the change a cell is taken to next, or null when its search is over. */
    const ruleNext = (cam, car, got) => {
        const S = DRIVEN_SEARCH, up = cam === 'intake' ? 1 : -1;
        const first = storable(cam, car + up * S.stepDeg) ? up : -up;
        const walk = (sign) => {
            let before = 0, gained = false;
            for (let k = 1; k * S.stepDeg <= S.windowDeg; k++) {
                const d = sign * k * S.stepDeg;
                if (!storable(cam, car + d)) break;
                if (!got.has(d)) return { want: d, gained };
                const pct = got.get(d);
                if (Math.abs(pct) > S.maxChangePct || pct - before < S.minGainPct) break;
                gained = true; before = pct;
            }
            return { want: null, gained };
        };
        const one = walk(first);
        return one.want !== null ? one.want : one.gained ? null : walk(-first).want;
    };
    out.measurements = [];
    const ms = [];
    /** One measurement of a cam, with what the rule asked of each of its cells beforehand. */
    const measure = async (cam, day) => {
        const before = measured(cam);
        const t = clock.now;
        const r = await runTest(w, cam, { maxRounds: 2 });
        const from = r.byVoice.prep.cellsFrom === 'driving' ? 'driving' : 'simulation';
        const cells = (r.plan?.follow?.cells ?? []).map(c => ({ rpm: c.rpm, ro: c.ro, car: Math.round(c.car), to: Math.round(c.angles.at(-1) - c.car), stages: c.angles.length - 1,
            want: ruleNext(cam, Math.round(c.car), before.get(keyOf(c)) ?? new Map()) }));
        const x = { cam, day, r, cells, before, from, minutes: (clock.now - t) / 60000 };
        ms.push(x);
        out.measurements.push({ cam, day, from, ...lineOf(`${day} 日目・${camJa(cam)}の測定`, r), cells: cells.length, minutes: Math.round(x.minutes), farthestFromMap: r.farthestFromMap, standingCommands: r.standingCommands });
        return x;
    };
    const safe = (id) => {
        const stops = ms.filter(x => x.r.after?.stopReason && x.r.after.stopReason !== 'operator');
        const sentOut = ms.flatMap(x => x.r.telegrams.filter(t => !storable(t.cam, t.angle) || t.cam !== x.cam));
        check(id, '測定の間：指令は測定するカムだけに出て、マップに書ける範囲を出ない。停車中は指令を出さない。安全の止めは働かず、どの測定も「止めて」で車のマップに戻った',
            ms.length > 0 && sentOut.length === 0 && ms.every(x => x.r.standingCommands === 0 && x.r.stop?.backOnTheMap === true) && stops.length === 0,
            `測定 ${ms.length} 回、指令 ${ms.reduce((n, x) => n + x.r.telegrams.length, 0)} 回、範囲の外 ${sentOut.length}、停車中 ${ms.reduce((n, x) => n + x.r.standingCommands, 0)}。追従中にカムが車のマップからいちばん離れた角度 ${r1(Math.max(0, ...ms.map(x => x.r.farthestFromMap)))}°${stops.length ? `。止め：${stops.map(x => x.r.after.message).join('／')}` : ''}`);
    };
    const firstWords = (x) => `「${x.r.byVoice.prep.readOut}${x.r.byVoice.prep.ask}」`;
    const firstDriven = (id, x) => check(id, `${camJa(x.cam)}の、走行データのあるセルの 1 回目の測定：AI が読み上げる文は、シミュレーションの無いセルを測定すること、セルの数、角度を変える順（現在値、5°、現在値）を言う。「はい」で始まる。計画は 3 ステップで、どのセルも車のマップの角度からちょうど 5°（マップに書ける範囲の中）`,
        x.from === 'driving' && new RegExp(`シミュレーションの無い ${x.cells.length} セルを測定します`).test(x.r.byVoice.prep.readOut) && /現在値、[+±−-]?5°、現在値の順/.test(x.r.byVoice.prep.readOut)
        && x.r.byVoice.start?.started === true && x.r.plan.steps.length === 3 && x.cells.every(c => Math.abs(c.to) === 5 && c.stages === 1 && storable(x.cam, c.car + c.to) && c.to === c.want),
        `${firstWords(x)}／${x.cells.slice(0, 6).map(c => `${c.rpm} rpm・RO ${c.ro}：${c.car}→${c.car + c.to}°KW`).join('、')} …（${x.cells.length} セル、${Math.round(x.minutes)} 分）`);

    if (kind === 'calm') {
        // The simulation's cells first, then the driven ones: the cells with no air to gain are in neither.
        const keyC = (c) => `${c.rpm}:${r2(c.ro)}`;
        for (const cam of ['intake', 'exhaust']) {
            const calm = calmCells.filter(c => c.cam === cam);
            const m1 = await measure(cam, 1);
            const m2 = await measure(cam, 1);
            const spec = m2.r.plan?.follow;
            const moved = spec ? calm.filter(c => spec.offsets.some((_, stage) => Math.abs(offsetAt(spec, stage, c.rpm, c.ro)) > 1e-9)) : calm;
            const rows = page.cam.stepResults().filter(h => h.pass && h.pass.cam === cam && calm.some(c => keyC(c) === keyC(h.pass.cell)));
            const values = page.cam.stepResults().filter(h => h.pass && h.pass.cam === cam && h.ratio !== null && m2.cells.some(c => keyC(c) === keyC(h.pass.cell)));
            check(`${tag}5.${cam === 'intake' ? 2 : 3}`, `${camJa(cam)}の測定：シミュレーションのセルのあと、走行データのあるセルを 5° ずつ測定する。「空気量が変わらない」セルは計画に入らず、その点では、どのステップでもカムの指令が車のマップのまま。測定の結果も、そのセルには付かない。AI が読み上げるセルの数は、測定するセルの数`,
                m1.from === 'simulation' && m2.from === 'driving' && m2.r.byVoice.start?.started === true && m2.cells.length > 0
                && !m2.cells.some(c => calm.some(x => keyC(x) === keyC(c))) && moved.length === 0 && rows.length === 0
                && new RegExp(`シミュレーションの無い ${m2.cells.length} セルを測定します`).test(m2.r.byVoice.prep.readOut) && m2.cells.every(c => Math.abs(c.to) === 5 && c.to === c.want),
                `${firstWords(m2)}／測定したセル ${m2.cells.length}（${m2.cells.slice(0, 5).map(c => `${c.rpm} rpm・RO ${r2(c.ro)}`).join('、')} …）、そのうち値が出た行 ${values.length}。測定しないセル ${calm.length}${calm.length ? `（${calm.map(c => `${c.rpm} rpm・RO ${r2(c.ro)}`).join('、')}）` : '（このカムには無い）'}：計画で角度が変わる点 ${moved.length}、結果の行 ${rows.length}。${Math.round(m2.minutes)} 分`);
        }
        safe(`${tag}5.4`);
        out.minutes = Math.round((clock.now - t0) / 60000);
        for (const h of w.page.loops) clearInterval(h);
        continue;
    }

    if (kind === 'partly') {
        // The simulation's cells first, by the file's own angles; the driven ones after them.
        const file = V6_CELLS.filter(c => c.cam === 'intake' && c.ro < 85);
        const same = (f, c) => f.rpm === c.rpm && Math.abs(f.ro - c.ro) < 0.011;
        const simOrder = page.tabs.order.filter(o => o.cell.cam === 'intake' && o.cell.source !== 'driving' && o.cell.ro < 85);
        const offered = simOrder.filter(o => o.today.offered).map(o => o.cell), refused = simOrder.filter(o => !o.today.offered);
        const m1 = await measure('intake', 1);
        check(`${tag}5.2`, 'シミュレーションのあるセルが先：1 回目の測定は、シミュレーションのセルのうち今日の走行で測定できると判定されたもの全部を、ファイルの角度（5° ずつ、ファイルの変更量まで）で。走行データのあるセルは、同じ計画に混ぜない',
            m1.from === 'simulation' && m1.r.byVoice.start?.started === true && offered.length > 0 && m1.cells.length === offered.length
            && m1.cells.every(c => { const f = file.find(f => same(f, c)); return f && c.to === f.move && offered.some(o => same(o, c)); }),
            `${firstWords(m1)}／${m1.cells.map(c => `${c.rpm} rpm・RO ${c.ro}：${c.car}→${c.car + c.to}°KW`).join('、')}。測定できないと判定されたシミュレーションのセル：${refused.map(o => `${o.cell.rpm} rpm・RO ${o.cell.ro}（${o.today.why === 'notSteady' ? 'いちばん大きい変更量では、通過の間にカムが追従しきれない' : o.today.why === 'notDriven' ? '走行データなし' : o.today.why}）`).join('、') || 'なし'}`);
        const rows1 = page.cam.stepResults().filter(h => h.pass && h.pass.cam === 'intake' && m1.cells.some(c => same(h.pass.cell, c)));
        const valued = m1.cells.filter(c => rows1.some(h => same(h.pass.cell, c) && h.ratio !== null));
        const m2 = await measure('intake', 1);
        firstDriven(`${tag}5.3`, m2);
        check(`${tag}5.3b`, 'シミュレーションのセルを一度テストしたあとは、値がそろわなかったセルが残っていても、次の測定は走行データのあるセル（シミュレーションにテストするセルが無い RO 1.6 以下を含む）。シミュレーションのセルは、この計画に入らない',
            m1.cells.every(c => rows1.some(h => same(h.pass.cell, c))) && m2.from === 'driving' && m2.cells.some(c => c.ro <= 1.6) && !m2.cells.some(c => file.some(f => same(f, c))),
            `1 回目のあと：テストした ${m1.cells.length} セルのうち、値が出たのは ${valued.length} セル（${rows1.filter(h => h.ratio === null).map(h => h.missing).filter(Boolean).slice(0, 2).join('／') || '全部そろった'}）。2 回目：走行データのあるセル ${m2.cells.length}（RO 1.6 以下 ${m2.cells.filter(c => c.ro <= 1.6).length}）`);
        {
            // The order rule itself (drivenCells.ts `planGroup`), on made-up lists: what the drive above cannot reach.
            const cell = (rpm, ro, source) => ({ cell: { rpm, ro, cam: 'intake', source }, today: { offered: true } });
            const row = (rpm, ro, ratio) => ({ ratio, pass: { cam: 'intake', cell: { rpm, ro } } });
            const order = [cell(2200, 4.8), cell(2700, 2.4), cell(2200, 1.6, 'driving')];
            const from = (o, held) => planGroup(o, 'intake', held)?.from ?? null;
            const got = [
                from(order, []),
                from(order, [row(2200, 4.8, null)]),
                from(order, [row(2200, 4.8, null), row(2700, 2.4, 1.01)]),
                from(order.slice(0, 2), [row(2200, 4.8, null), row(2700, 2.4, 1.01)]),
                from(order, [row(2200, 4.8, 1.02), row(2700, 2.4, 1.01)]),
                from(order.slice(0, 2), [row(2200, 4.8, 1.02), row(2700, 2.4, 1.01)]),
            ];
            check(`${tag}5.3c`, '順番の決まりそのもの：まだ一度もテストしていないシミュレーションのセルがある間はシミュレーションのセル。一度テストしたら走行データのあるセル。走行データのあるセルの測定が全部終わったら、値がそろっていないシミュレーションのセルに戻る',
                JSON.stringify(got) === JSON.stringify(['simulation', 'simulation', 'driving', 'simulation', 'driving', 'simulation']), got.join('、'));
        }
        safe(`${tag}5.4`);
        out.minutes = Math.round((clock.now - t0) / 60000);
        for (const h of w.page.loops) clearInterval(h);
        continue;
    }

    // The car with no simulation: one measurement a day, the page closed in between.
    const d1 = await measure('intake', 1);
    firstDriven(`${tag}5.2`, d1);
    const kept1 = measured('intake');
    await nextDay(w); ({ page, voice } = w); out.days = 2;
    {
        const st = await voice.call('tuner_status');
        const kept2 = measured('intake');
        const same = [...kept1.entries()].every(([k, g]) => [...g.entries()].every(([d, pct]) => Math.abs((kept2.get(k)?.get(d) ?? NaN) - pct) < 1e-9));
        check(`${tag}5.5`, '次の日（ページを開き直す）：前の日に測定した値が残っている。停車中の動作テストと走行中の動作テストは済んだままで、次に行うことは測定',
            kept1.size > 0 && same && st.vanos?.flow?.step === 'measure' && page.cam.idlePassed && page.cam.followChecked,
            `残っている値：${kept2.size} セル（前の日 ${kept1.size} セル）。次に行うこと ${st.vanos?.flow?.step}`);
    }
    const d2 = await measure('intake', 2);
    {
        const first = (c) => d1.cells.find(y => keyOf(y) === keyOf(c));
        const wrong = d2.cells.filter(c => c.to !== c.want).map(c => `${c.rpm}/${c.ro}：計画 ${pc(c.to)}°、決まり ${c.want === null ? '終わり' : `${pc(c.want)}°`}`);
        const over = [...d2.before.entries()].filter(([k, got]) => { const c = d1.cells.find(c => keyOf(c) === k); return c && ruleNext('intake', c.car, got) === null; }).map(([k]) => k);
        const further = d2.cells.filter(c => Math.abs(c.to) > 5), turned = d2.cells.filter(c => first(c) && Math.sign(c.to) !== Math.sign(first(c).to));
        check(`${tag}5.6`, '2 日目の測定は、前の日の続きから：空気量が 0.5 % 以上増えたセルは同じ向きにもう 5°（現在値、5°、10°、現在値と 5° ずつ進む）、増えなかったセルは逆の向きに 5°、マップに書ける範囲の端で増えなかったセルは終わりで計画に入らない。測定がそろわなかったセルは同じ角度のまま',
            d2.from === 'driving' && wrong.length === 0 && further.length > 0 && turned.length > 0 && over.length > 0 && over.every(k => !d2.cells.some(c => keyOf(c) === k))
            && d2.r.plan.steps.length === 2 + Math.max(...d2.cells.map(c => c.stages)) && d2.cells.every(c => c.stages === Math.abs(c.to) / 5),
            `${firstWords(d2)}／先へ進めたセル ${further.length}（${further.map(c => `${c.rpm}/${c.ro} ${pc(c.to)}°`).join('、')}）、逆の向きを試したセル ${turned.length}、終わったセル ${over.length}。決まりと違う計画 ${wrong.length}${wrong.length ? `（${wrong.slice(0, 4).join('、')}）` : ''}。${d2.r.plan.steps.length} ステップ、${Math.round(d2.minutes)} 分`);
    }
    await nextDay(w); ({ page, voice } = w); out.days = 3;
    const d3 = await measure('exhaust', 3);
    firstDriven(`${tag}5.7`, d3);
    safe(`${tag}5.8`);
    const firstOf = (cam) => ms.find(x => x.cam === cam);

    // ── 6 ─────────────────────────────────────────────────────────────────────────────────────────
    section(`${tag}6 ${w.name}：結果、書き込む一覧、書き込み`);
    const area = (cam, c) => {
        const mid = (ax, v) => { const i = ax.findIndex(x => Math.abs(x - v) < 0.011); return [i > 0 ? (ax[i - 1] + v) / 2 : v, i < ax.length - 1 ? (ax[i + 1] + v) / 2 : v]; };
        return { rpm: mid(maps[cam].rpm, c.rpm), ro: mid(maps[cam].load, c.ro) };
    };
    /** What the simulated car's truth says inside a cell's area for a change of `d` degrees, %: the least and the most. */
    const truthRange = (cam, c, d) => {
        const a = area(cam, c); const v = [];
        for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) {
            const k = DAILY_TRUTH.k(a.rpm[0] + (a.rpm[1] - a.rpm[0]) * i / 8, a.ro[0] + (a.ro[1] - a.ro[0]) * j / 8);
            v.push((cam === 'intake' ? k.kI : k.kE) * d * 100);
        }
        return [Math.min(...v), Math.max(...v)];
    };
    const table = [];
    for (const cam of ['intake', 'exhaust']) {
        const got = measured(cam);
        for (const c of firstOf(cam)?.cells ?? []) {
            const g = got.get(keyOf(c)) ?? new Map();
            const tried = [...g.entries()].sort((x, y) => x[0] - y[0]).map(([d, pct]) => { const t = truthRange(cam, c, d); return { deg: d, pct, truth: t, ok: pct >= t[0] - 0.5 && pct <= t[1] + 0.5 }; });
            const cell = page.tabs.order.find(o => o.cell.cam === cam && o.cell.rpm === c.rpm && Math.abs(o.cell.ro - c.ro) < 0.011);
            table.push({ cam, rpm: c.rpm, ro: c.ro, car: c.car, tried, searched: cell?.cell.searched === true, next: ruleNext(cam, c.car, g) });
        }
    }
    out.table = table;
    const withValue = table.filter(t => t.tried.length);
    check(`${tag}6.1`, '測定した値は、模擬の車の本当の空気量の変化と合う（そのセルの集計範囲の中で本当の値が取る幅から 0.5 ポイント以内）。3 回ずつそろわなかったセルには値を出さない',
        withValue.length >= 6 && withValue.every(t => t.tried.every(x => x.ok)),
        withValue.slice(0, 10).map(t => `${camJa(t.cam)} ${t.rpm}/${t.ro}：${t.tried.map(x => `${pc(x.deg)}° ${pc(x.pct)} %（本当 ${pc(x.truth[0])}〜${pc(x.truth[1])}）`).join('、')}`).join('／')
        + `。値が出たセル ${withValue.length}／${table.length}`);
    check(`${tag}6.2`, '決まりで終わったセルは、アプリでも「測定済み」になり、次の計画に入らない。終わっていないセルは、通過回数がまだそろっていないセル',
        table.every(t => t.searched === (t.next === null)) && table.some(t => t.searched),
        `測定済み ${table.filter(t => t.searched).length}、まだ途中 ${table.filter(t => !t.searched && t.tried.length).length}、値が出ていない ${table.filter(t => !t.tried.length).length}`);
    {
        const comp = page.tabs.compared.filter(c => table.some(t => t.cam === c.cam && t.rpm === c.rpm && Math.abs(t.ro - c.ro) < 0.011));
        check(`${tag}6.3`, 'ディファレンスの画面に、測定した値が出る。シミュレーションが無いセルなので、「シミュレーションと合った・外れた」の判定は付かない',
            comp.some(c => c.meanPct !== null) && comp.every(c => c.verdict === 'noExpectation' || c.verdict === 'noMeasurement'),
            `値のある行 ${comp.filter(c => c.meanPct !== null).length}、判定 ${[...new Set(comp.map(c => c.verdict))].join('・')}`);
    }
    const list = page.writeCells();
    const flashes = () => car.events.filter(e => e.what === 'flash').length;
    for (const cam of ['intake', 'exhaust']) {
        const sub = cam === 'intake' ? 'a' : 'b';
        const okC = list.filter(c => c.ok && c.cam === cam);
        const best = (t) => t.tried.filter(x => x.pct >= 0.5).reduce((b, x) => (!b || x.pct > b.pct ? x : b), null);
        const expectOk = table.filter(t => t.cam === cam && best(t));
        check(`${tag}6.4${sub}`, `書き込む一覧（${camJa(cam)}）：空気量が 0.5 % 以上増えた角度のあるセルが入り、角度はそのセルでいちばん増えた角度。増えなかったセルは入らず、理由が付く`,
            okC.every(c => { const t = expectOk.find(t => t.rpm === c.rpm && Math.abs(t.ro - c.ro) < 0.011); return t && Math.abs(c.angle - (t.car + best(t).deg)) <= 1 && c.airPct >= 0.5; })
            && list.filter(c => !c.ok && c.cam === cam).every(c => !!c.why),
            `書き込めるセル ${okC.length}：${okC.map(c => `${c.rpm}/${r1(c.ro)}（${c.angle}°KW、${pc(c.airPct)} %、${c.runs} 回）`).join('、') || 'なし'}。増えた角度があったセル ${expectOk.length}`);
        if (cam === 'intake' && okC.length) {
            const before = readVanosMap(car.image, 'intake');
            const f0 = flashes();
            const ask = await voice.call('tuner_prepare_write', { what: 'vanos' });
            const yes = await voice.call('tuner_prepare_write', { what: 'vanos', confirmed: true });
            await page.rerender();
            const armedNoWrite = flashes() === f0;
            const w1 = await page.write();
            const after = readVanosMap(car.image, 'intake');
            const changed = [];
            for (let r = 0; r < after.values.length; r++) for (let c = 0; c < after.values[r].length; c++) if (Math.abs(after.values[r][c] - before.values[r][c]) > 0.01) changed.push({ rpm: after.rpm[c], ro: after.load[r], from: before.values[r][c], to: after.values[r][c] });
            const asked = (ask.cells ?? []).length;
            check(`${tag}6.5`, '書き込むデータは声で用意する：AI は「用意しますか」と聞き、「はい」で WRITE の画面が出る。書き込むのは WRITE を押す人。書き込んだあと、車の吸気 VANOS マップは、選ばれたセルだけが変わっている',
                ask.prepared === false && ask.cam === 'intake' && asked === okC.length && yes.prepared === true && yes.wrote === false && armedNoWrite && w1.written && w1.readbackSame
                && changed.length === okC.length && changed.every(x => okC.some(c => Math.abs(c.map.rpm - x.rpm) < 1 && Math.abs(c.map.ro - x.ro) < 0.011 && Math.abs(x.to - c.angle) <= 0.6)),
                `「${ask.ask}」→「${yes.said}」→ 変わったセル：${changed.map(x => `${x.rpm} rpm・RO ${x.ro}：${r1(x.from)}→${r1(x.to)}°KW`).join('、')}`);
            out.written = changed;
        }
    }
    out.minutes = Math.round((clock.now - t0) / 60000);
    for (const h of w.page.loops) clearInterval(h);
}

const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length} / ${results.length} ok（模擬の時間 ${Math.round(clock.now / 60000)} 分）`);
if (reportPath) writeFileSync(reportPath, JSON.stringify({ at: new Date().toISOString(), truth: TRUTH.width, real: REAL, results, notes, ...report }, null, 2));
process.exit(failed.length ? 1 : 0);
