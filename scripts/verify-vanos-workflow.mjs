/**
 * verify:vanos-workflow — the VANOS work of Motion design 0.11, run end to end on a simulated car.
 *
 * Not a unit test. One campaign, in the order the design draws it, with the page's own code doing
 * the work: the cam controller and its host (useCamTest), the step-1 results, the comparison with
 * the simulation file and the grades (useVanosTabs), the change plan and its restore targets
 * (useVanosChange), the build and the check before the device, and the assistant's tools
 * (bridgeHandlers → tuner_vanos_*). Around it: a car whose λ integrators answer the cams (car.mjs),
 * a driver, a voice assistant with the relay's delay (people.mjs), and a virtual clock (clock.mjs).
 *
 *   1  driving first: two recorded runs → the three tiers, today's checks, a run left out by voice
 *   2  the first idle test, parked: ① moved ② how long back ③ which rung ④ the cable pulled
 *   3  the cam test while driving, by voice: 「次へ」 and 「止めて」, at five cells, twice at one
 *   4  what went wrong on purpose (review 07, 08): a repeated and a misheard 「次へ」, too much load,
 *      stale samples, a missing bank, a cam that does not follow, a refusal, an exception, lean, the
 *      link lost (and found again), the record stopped, the tab closed, the exhaust too hot, the
 *      ignition pulled back, the DME letting go by itself, the engine speed leaving the step's range
 *   5  the ratios against the car's truth; the comparison and the grades, on the screen and by voice
 *   6  the change: what the write rule lets in (two runs, both banks, the simulation's verdict; no
 *      full-load acceleration, no typed ratio), the check before the device (review 09: an edit
 *      skipped, the BIN changed under the plan, the row off), the write and the read-back
 *   7  key off and on, the VANOS adaptations cleared; the next session on the written image:
 *      driving the cell with the new table; a second write
 *   8  back: "one before" and "before the test", through the same build and check (review 10);
 *      another car sees none of this car's tables
 *   9  a car with no simulation file (D8): small steps typed by hand, two runs, the write
 *
 * The exit code is 1 when a check failed (it was always 0 until 2026-12-21).
 *
 *     node --experimental-strip-types --import ./scripts/vanos-sim/register.mjs scripts/verify-vanos-workflow.mjs [--report out.json]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { installClock } from './vanos-sim/clock.mjs';

const clock = installClock();
const store = new Map();
globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear() };
globalThis.window = new EventTarget();

const { SimCar } = await import('./vanos-sim/car.mjs');
const { SimPage, sha } = await import('./vanos-sim/page.mjs');
const { TRUTH, CELLS, MOVE_MAX_RO, buildEstimate, notebookEntry } = await import('./vanos-sim/fixture.mjs');
const { driver, Voice } = await import('./vanos-sim/people.mjs');
const { scoreSteps, BETWEEN_WORDS } = await import('../src/lib/vanos/score.ts');
const { compareTest, planFor } = await import('../src/lib/vanos/estimateV2.ts');
const { CHANGE_TABLES } = await import('../src/lib/vanos/change.ts');
const { readVanosMap, vanosMapTarget } = await import('../src/lib/vanos/vanosMaps.ts');
const { readRfGrid } = await import('../src/lib/vanos/change.ts');
const { displayToDegKw } = await import('../src/lib/vanos/estimate.ts');
const { TOOL_NAMES } = await import('../src/lib/bridge/tools.ts');

const BASE = new Uint8Array(readFileSync(new URL('../public/mock/csl-0401-community-patch-v1.partial.bin', import.meta.url)));
const reportPath = process.argv.includes('--report') ? process.argv[process.argv.indexOf('--report') + 1] : null;

// ── the record of what was checked ────────────────────────────────────────────────────────────────
const results = [];
const notes = [];
const note = (id, text) => { notes.push({ id, text }); console.log(`note ${id} ${text}`); };
let part = '';
const section = (name) => { part = name; console.log(`\n[${name}]`); };
function check(id, what, ok, got = '', expect = '') {
    results.push({ part, id, what, ok: !!ok, got: String(got), expect: String(expect) });
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${id} ${what}${got !== '' ? ` — ${got}` : ''}`);
}
const r1 = (v) => (v === null || v === undefined ? '—' : (Math.round(v * 10) / 10).toString());
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const tablesOf = (img) => Object.values(CHANGE_TABLES).map(g => Buffer.from(img.slice(g.x, g.data + g.rows * g.cols * g.cell)).toString('hex')).join('|');

// ── one world: a car, a page around it, a driver and a voice ──────────────────────────────────────
function world(opts = {}) {
    const carOpts = { ...opts }; delete carOpts.sessionId;
    const car = new SimCar({ base: BASE, truth: TRUTH, ...carOpts });
    car.t = clock.now;   // the car's own clock is the page's
    const page = new SimPage({ car, base: BASE, clock, ...(opts.sessionId ? { sessionId: opts.sessionId } : {}) });
    return { car, page, dr: driver(car, clock), voice: new Voice(page, clock) };
}
async function withEstimate(page) {
    const est = buildEstimate(new Uint8Array(page.binaryBuffer), page.session);
    await page.addNotebookEntry(notebookEntry(est, page.session));
    return est;
}
/** The person on the screen: arm a plan, parked. */
async function armOnScreen(page, plan) { const out = page.cam.controller.arm(plan); await clock.flush(); return out; }
/** The person passes the first idle test on the screen (what VanosCamTest's save button writes). */
async function idlePassed(page) {
    page.cam.saveIdleTest({ at: new Date().toISOString(), moved: true, returnSeconds: 3, releasedBy: 'diagnosticEnded', unplugReleases: true });
    await clock.flush();
}

/** Step 0 in a world of its own: the usual road with cell A's point in it, recorded and read on the
 *  screen. Without it the screen offers no plan. */
async function usualDrive(w) {
    w.page.startRecord(); await w.dr.park(3);
    await w.dr.away(3100, 30, 3); await w.dr.hold(3100, 30, 3, 30);
    await w.dr.ramp({ rpm: 900, ro: 2 }, 1, 4); await w.dr.park(3);
    w.page.stopRecord();
    await w.page.readBaseline();
}

const W = world();
const { car, page, dr, voice } = W;
await withEstimate(page);

// ── 0  the simulation file on the session ─────────────────────────────────────────────────────────
section('0 準備：シミュレーションのファイル');
check('0.1', 'セッションのノートのシミュレーション（第 4 版）を VANOS のタブが読む', !!page.tabs.sim && page.tabs.sim.estimate.identity.version === 4, page.tabs.sim ? `第 ${page.tabs.sim.estimate.identity.version} 版` : 'なし');
check('0.2', 'ファイルの二つの VANOS マップが、開いている BIN と同じ', page.tabs.matches === true, String(page.tabs.matches));
check('0.3', '試験のセルが五つ並ぶ', page.tabs.sim?.estimate.test.cells.length === 5, page.tabs.sim?.estimate.test.cells.map(c => `${c.rpm}/${c.ro} ${c.cam}`).join(', '));
check('0.4', 'AI の道具に、計画を構える・角度を選ぶ・書き込む道具が無い',
    !TOOL_NAMES.some(n => /vanos/.test(n) && /arm|write|flash|angle|plan/.test(n)) && TOOL_NAMES.filter(n => /vanos/.test(n)).length === 5,
    TOOL_NAMES.filter(n => /vanos/.test(n)).join(', '));

const idOf = (o) => CELLS.find(x => x.rpm === o.cell.rpm && x.ro === o.cell.ro && x.cam === o.cell.cam)?.id;
const whyNot = (o) => (o.today.offered ? '計画にできる' : `計画にできない（${o.today.why}${o.today.proposedGear ? `、${o.today.proposedGear} 速で通る提案` : ''}）`);
check('0.5', 'いつもの道を走って記録する前は、どのセルも計画にできない（画面の PLAN は何も渡さない）',
    page.tabs.order.length === 5 && page.tabs.order.every(o => !o.today.offered && o.today.why === 'noBaseline') && page.tabs.takePlan(0) === false && page.tabs.draft === null,
    page.tabs.order.map(o => `${idOf(o)}：${whyNot(o)}`).join('、'));

// ── 1  driving first ──────────────────────────────────────────────────────────────────────────────
section('1 先に走ってもらう：記録、三つの数え方、今日できる確認');
async function campaignDrive(variant) {
    page.startRecord();
    await dr.park(20);
    await dr.away(2400, 20, 3); await dr.hold(2400, 20, 3, 30);
    await dr.ramp({ rpm: 2700, ro: 20 }, 3, 3); await dr.hold(2700, 20, 3, 30);
    await dr.ramp({ rpm: 3100, ro: 30 }, 3, 3); await dr.hold(3100, 30, 3, 30);
    // pulls through 3,100 at full load: 3rd gear fast, 4th gear slower
    await dr.ramp({ rpm: 2500, ro: 10 }, 3, 3); await dr.pull(3, 2500, 4200, 900);
    await dr.ramp({ rpm: 2400, ro: 10 }, 4, 4); await dr.pull(4, 2400, 4000, 380);
    if (variant === 2) { await dr.ramp({ rpm: 1200, ro: 3 }, 2, 4); await dr.park(30); }   // traffic: a long stop
    await dr.ramp({ rpm: 900, ro: 2 }, 1, 4); await dr.park(5);
    page.stopRecord();
}
await campaignDrive(1);
await campaignDrive(2);
check('1.1', '二つのランが保存された', page.runs.length === 2, page.runs.map(r => r.length).join(' + ') + ' サンプル');

// The screen (VanosBaseline): the runs counted, crossed with the simulation's cells, the list handed to the tabs.
const { baseline, today: screenToday } = await page.readBaseline();
const firstRun = page.runs[0];   // the usual road on the BASE table, for section 7
check('1.2', '三つの数え方が入れ子（通った ≥ VE に使える ≥ モデルに使える）、セルごとに', baseline.cells.every(c => c.samples >= c.usable && c.usable >= c.model) && baseline.passed >= baseline.veUsable && baseline.veUsable >= baseline.model,
    `通った ${baseline.passed}、VE ${baseline.veUsable}、モデル ${baseline.model}`);
const reasons = Object.entries(baseline.reasons).filter(([, n]) => n > 0).map(([r, n]) => `${r} ${n}`).join('、');
check('1.3', 'モデルに使えない理由が、理由ごとに数えられる', reasons.length > 0, reasons);
const cellName = (c) => `${c.rpm}/${c.ro}`;
check('1.4', '画面：部分負荷の三つのセル（2,400/20、2,700/20、3,100/30）が「保持で確かめられる」', ['2400/20', '2700/20', '3100/30'].every(k => screenToday.possible.some(p => cellName(p.cell) === k && p.form === 'hold')),
    screenToday.possible.map(p => `${cellName(p.cell)} ${p.form}`).join('、'));
const full = [...screenToday.possible, ...screenToday.notPossible].find(p => p.cell.ro >= 85);
check('1.5', '画面：全負荷の 3,100 rpm は引っ張りで扱われる（できる、または速すぎて一つ上のギアの提案）', !!full && (full.form === 'pull' || full.reason === 'pullsTooFast' || screenToday.proposals.length > 0),
    full ? (full.form ? `${full.form}、${full.gear} 速 ${Math.round(full.rpmPerS)} rpm/s` : `${full.reason}`) : 'なし');
{
    const o = page.tabs.order;
    const offered = o.filter(x => x.today.offered), not = o.filter(x => !x.today.offered);
    const e = not.find(x => idOf(x) === 'E'), c = not.find(x => idOf(x) === 'C');
    const n0 = page.tabs.draft;
    check('1.5b', '計画にできるのは「今回できる検証」のセルだけ：走れた部分負荷の A・B・D。走っていない E（3,100 rpm・RO 45）と、全開の加速が速すぎた C は計画にできず、理由（C は通るギアの提案つき）が出て、PLAN は何も渡さない',
        offered.map(idOf).sort().join('') === 'ABD' && offered.every(x => x.cell.ro < 85) && e?.today.why === 'notDriven' && c?.today.why === 'pullsTooFast' && c.today.proposedGear > 4
        && page.tabs.takePlan(e.index) === false && page.tabs.takePlan(c.index) === false && page.tabs.draft === n0,
        o.map(x => `${idOf(x)}：${whyNot(x)}`).join('、'));
}
// The assistant, asked by voice:
const cov = await voice.call('tuner_vanos_coverage');
check('1.6', 'AI（声）：「今日は何を確かめられる？」に、画面と同じ確認の一覧を返す', Array.isArray(cov.possible) && cov.possibleCount === screenToday.possible.length,
    cov.possible ? `AI ${cov.possibleCount} 件、画面 ${screenToday.possible.length} 件` : `AI の答え：${cov.checks ?? cov.error}`);
check('1.7', 'AI と画面で、ランの数とサンプルの数が同じ', cov.summary?.includes(`${baseline.passed} samples passed`) && cov.summary?.includes(`${baseline.model} model-usable`), cov.summary);

// A run left out by voice: read back first, then on "はい"
const ask1 = await voice.call('tuner_vanos_runs', { exclude: 2, reason: '渋滞で止まっていた' });
check('1.8', '「ラン 2 を外して」：まず読み返すだけで、何も変えない', ask1.changed === false && typeof ask1.readBack === 'string', ask1.readBack);
const ok1 = await voice.call('tuner_vanos_runs', { exclude: 2, reason: '渋滞で止まっていた', confirmed: true });
const cov2 = await voice.call('tuner_vanos_coverage');
check('1.9', '「はい」のあと：ラン 2 が外れ、数え直される（ラン自体は残る）', ok1.changed === true && JSON.stringify(cov2.runsIn) === '[1]' && cov2.runsLeftOut?.[0]?.run === 2 && page.runs.length === 2,
    `数えるラン ${JSON.stringify(cov2.runsIn)}、外したラン ${JSON.stringify(cov2.runsLeftOut)}`);
await voice.call('tuner_vanos_runs', { restore: 2, confirmed: true });
await page.readBaseline();
const cov3 = await voice.call('tuner_vanos_coverage');
check('1.10', '戻すと、外す前と同じ数に戻る', cov3.summary === cov.summary, cov3.summary);

// ── 2  the first idle test ────────────────────────────────────────────────────────────────────────
section('2 停車中の最初の確認（① 受理して動く ② 戻るまでの秒 ③ どの段で戻ったか ④ 抜いたとき）');
// Once, before the cam test: the VANOS adaptations (the learned offsets of the two cams) are
// cleared from the screen, parked, with the record stopped, and read back.
page.startRecord();
const whileRecording = await page.clearVanos();
page.stopRecord();
const adaptBefore = { ...car.vanosAdapt };
const cleared = await page.clearVanos();
check('2.0', 'カムの試験の前に一度、停車して記録を止めた状態で、画面から VANOS の学習値だけを消し、読み返すと 0 になっている（記録中は消せない）',
    whileRecording === null && !!cleared && cleared.fields.length === 2 && cleared.fields.every(f => f.group === 'VANOS' && f.value === 0),
    `消す前 吸気 ${adaptBefore.evan1_adap}°・排気 ${adaptBefore.avan1_adap}° → ${cleared ? cleared.fields.map(f => `${f.name} ${f.value}`).join('、') : '消せなかった'}`);
page.startRecord();
await dr.park(5);
const driveA = page.tabs.sim.estimate.test.cells.findIndex(c => c.rpm === 3100 && c.ro === 30);
page.tabs.takePlan(driveA); await page.rerender();
let out = await armOnScreen(page, page.tabs.draft.plan);
check('2.1', '最初の確認の前は、走行の計画を構えられない', out.refusal === 'idleTestFirst', out.message);
// The plan the screen offers for the idle check (VanosCamTest.tsx examplePlan): both cams, intake
// 5 degrees and exhaust 4 degrees from the map's angles where the engine idles (the controller's
// mapHere: the mean of the last seconds, because one sample's lookup wanders at idle).
const here = page.cam.controller.mapHere();
const idleMap = here.intake;
const toward = (v, by, lo, hi) => { const a = Math.round(v) - by; return a >= lo ? a : Math.min(hi, Math.round(v) + by); };   // examplePlan's own rule
const idleI = toward(here.intake, 5, 0, 60), idleE = toward(here.exhaust, 4, 0, 45);
const idlePlan = { kind: 'idle', steps: [{ n: 1, intake: idleI, exhaust: null, moveMaxRo: 5 }, { n: 2, intake: idleI, exhaust: idleE, moveMaxRo: 5 }] };
const idleLast = idlePlan.steps[1];
out = await armOnScreen(page, { kind: 'idle', steps: [{ n: 1, intake: Math.round(idleMap) - 9, exhaust: null, moveMaxRo: 5 }] });
check('2.1b', 'シミュレーションの無い段で、マップから 9 度動かす計画は構えられない（一度に 5 度まで）', out.refusal === 'stepTooLarge' && car.sent.length === 0, out.message);
out = await armOnScreen(page, { kind: 'idle', steps: [{ n: 1, intake: idleI, exhaust: null, moveMaxRo: 5 }, { n: 2, intake: idleI, exhaust: Math.round(here.exhaust) + 20, moveMaxRo: 5 }] });
check('2.1c', 'マップから 15 度より離れた角度のある計画は構えられない', out.refusal === 'outsideWindow' || out.refusal === 'stepTooLarge', out.message);
out = await armOnScreen(page, idlePlan);
check('2.2', 'アイドルの計画（吸気と排気を一緒に動かす）は停車中に構えられる', out.ok, out.message);
const sentBefore = car.sent.length;
out = await clock.until(page.cam.controller.next(1));
await dr.park(2);
const out2 = await clock.until(page.cam.controller.next(2));
check('2.3', '① 画面の「次へ」二回で、DME が受理して、まず吸気、次に排気のカムが指令の角度へ動く',
    out.ok && out2.ok && Math.abs(car.cam.intake - idleLast.intake) < 1.5 && Math.abs(car.cam.exhaust - idleLast.exhaust) < 1.5 && car.overridden('intake') && car.overridden('exhaust'),
    `吸気 指令 ${idleLast.intake}°・実角 ${r1(car.cam.intake)}°、排気 指令 ${idleLast.exhaust}°・実角 ${r1(car.cam.exhaust)}°、送った電文 ${car.sent.length - sentBefore}${out2.ok ? '' : `。段 2：${out2.message}`}`);
await dr.park(5);
const stopAt = clock.now;
let st = await clock.until(page.cam.controller.stop('operator'));
const backTruth = car.events.find(e => e.t >= stopAt && /override dropped/.test(e.what));
check('2.4', '② ③ 止めると、記録が動いたままでも保持が外れ、マップへ戻ったことを確かめる', st.phase === 'stopped' && st.releasedBy !== null && st.releasedBy !== 'none' && !car.overridden('intake') && !car.overridden('exhaust'),
    `${st.releasedBy}、${r1(st.releasedAfterMs / 1000)} 秒（車の側：${backTruth?.what ?? '外れていない'}）`);
check('2.5', '③ 記録のポーリングが診断を保つ車では、キープアライブを止めるだけでは外れず、診断モードを終えて外れる', st.releasedBy === 'diagnosticEnded', st.releasedBy);
// ④ the cable pulled while held
const rearm = await armOnScreen(page, idlePlan);
await clock.until(page.cam.controller.next(1));
check('2.5b', '止めたあと、同じ計画をもう一度構えて進められる', rearm.ok && page.cam.controller.state.phase === 'holding', rearm.message);
const pullAt = clock.now;
page.linkLost();
await clock.advance(4000);
st = page.cam.controller.state;
const dropTruth = car.events.find(e => e.t >= pullAt && /override dropped/.test(e.what));
check('2.6', '④ ケーブルを抜くと、車は 2.5 秒ほどで保持をやめる（別の端末から見た事実）', !!dropTruth && !car.overridden('intake'), dropTruth ? `${r1((dropTruth.t - pullAt) / 1000)} 秒後に ${dropTruth.what}` : 'まだ保持');
check('2.7', '④ 画面は「止まった」と言い、戻ったことは確かめていないと書く', st.phase === 'stopped' && st.releasedBy === null && /確かめられ/.test(st.message), st.message);
const stopAfterPull = await voice.stop();
check('2.8', '④ AI に「止めて」と言われても、確かめていないものを「マップに戻った」と言わない', stopAfterPull.backOnTheMap === false,
    `backOnTheMap: ${stopAfterPull.backOnTheMap}、「${stopAfterPull.said}」`);
car.linkUp = true;
page.startRecord();
await dr.park(3);
check('2.9', '④ のあとも、② ③ の結果（確かめた戻り）が画面に残り、①〜④ の記録を保存できる',
    !!page.cam.idleReturn && page.cam.idleMoved, page.cam.idleReturn ? `${page.cam.idleReturn.releasedBy}、${r1(page.cam.idleReturn.releasedAfterMs / 1000)} 秒` : '② ③ が消えた（①〜③ をやり直す必要がある）');
// The person ticks ④ and presses SAVE (VanosCamTest.tsx, as written there).
const ret = page.cam.idleReturn;
page.cam.saveIdleTest({ at: new Date().toISOString(), moved: page.cam.idleMoved, returnSeconds: ret?.releasedAfterMs == null ? null : ret.releasedAfterMs / 1000, releasedBy: ret?.releasedBy ?? null, unplugReleases: true });
await clock.flush();
check('2.10', '保存すると、走行の計画を構えられるようになる', page.cam.controller.idleTestPassed, String(page.cam.controller.idleTestPassed));

// ── 3  the cam test while driving ─────────────────────────────────────────────────────────────────
section('3 走りながらのカム角の試験（声の「次へ」と「止めて」）');
const camWin = (c) => page.tabs.sim.estimate.test.cells.findIndex(x => x.rpm === c.rpm && x.ro === c.ro && x.cam === c.cam);
/**
 * One cell, as the design asks: arm parked, drive to the point and stay (free samples), then for
 * each step lift to RO ≤ move_max_ro, say 「次へ」, wait for the cams, go back to the point and hold.
 * Finally 「止めて」 and a little more free driving.
 */
async function runCell(c, { gear = 3, holdS = 14 } = {}) {
    const i = camWin(c);
    page.tabs.takePlan(i); await page.rerender();
    const plan = page.tabs.draft.plan;
    const draft = { ...page.tabs.draft };
    // The driver holds the point the plan names: the cell's, or (a full-load cell handed over as
    // part-load steps first) the part-load point the screen chose.
    const ro = plan.steps[0].at.ro;
    await dr.park(3);
    const armed = await armOnScreen(page, plan);
    await dr.away(c.rpm, ro, gear);
    await dr.hold(c.rpm, ro, gear, 12);
    const said = [];
    for (let n = 1; n <= plan.steps.length; n++) {
        await dr.ramp({ rpm: c.rpm, ro: MOVE_MAX_RO - 4 }, gear, 2);
        const nx = await voice.next();
        said.push(nx);
        await dr.hold(c.rpm, MOVE_MAX_RO - 4, gear, 3);      // the cams arrive
        await dr.ramp({ rpm: c.rpm, ro }, gear, 2);
        await dr.hold(c.rpm, ro, gear, holdS);
    }
    const stop = await voice.stop();
    await dr.hold(c.rpm, ro, gear, 8);
    const after = { ...page.cam.controller.state };
    await dr.ramp({ rpm: 900, ro: 2 }, 1, 4); await dr.park(3);
    return { plan, draft, armed, said, stop, after };
}
/** Back on the map, confirmed: by the voice's stop, or by a stop condition the controller met on its
 *  own before the voice got there (then the voice's stop finds it already stopping). */
const backConfirmed = (r) => r.stop.backOnTheMap === true || (r.after?.phase === 'stopped' && r.after.releasedBy !== null);
const howStopped = (r) => (r.after?.stopReason && r.after.stopReason !== 'operator' ? `ひとりでに止まった（${r.after.stopReason}）：${r.after.message}` : `止め：${r.stop.releasedBy ?? r.after?.releasedBy ?? r.stop.phase}`);
/**
 * A full-load cell: the cams are moved at part load, then pulls through the cell, two free ones
 * first. `rate` is how fast the rpm rises at full throttle in that gear: 4th 280 rpm/s (design §8.3,
 * the July drives); 5th about 180 (4th × (1.00 / 1.23)², less for the drag at speed).
 */
async function runPullCell(c, { gear = 4, from = 2600, to = 3700, rate = 280, pulls = 2 } = {}) {
    const i = camWin(c);
    page.tabs.takePlan(i); await page.rerender();
    const plan = page.tabs.draft.plan;
    await dr.park(3);
    const armed = await armOnScreen(page, plan);
    await dr.away(from, 8, gear);
    for (let k = 0; k < 2; k++) { await dr.ramp({ rpm: from, ro: 8 }, gear, 3); await dr.pull(gear, from, to, rate, 92); }   // free pulls first
    const said = [];
    for (let n = 1; n <= plan.steps.length; n++) {
        await dr.ramp({ rpm: from, ro: 8 }, gear, 3);
        said.push(await voice.next());
        await dr.hold(from, 8, gear, 3);
        for (let k = 0; k < pulls; k++) { await dr.pull(gear, from, to, rate, 92); await dr.ramp({ rpm: from, ro: 8 }, gear, 3); }
    }
    const stop = await voice.stop();
    const after = { ...page.cam.controller.state };
    await dr.ramp({ rpm: 900, ro: 2 }, 1, 4); await dr.park(3);
    return { plan, armed, said, stop, after };
}
/** Full load with the rpm held at the cell (a simulation-only check of the held-step path: the owner measures on the road, by pulls), the cams moved at low load between holds. */
async function runHeldCell(c, { gear = 4, holdS = 15 } = {}) {
    const i = camWin(c);
    page.tabs.takePlan(i); await page.rerender();
    const plan = page.tabs.draft.plan;
    await dr.park(3);
    const armed = await armOnScreen(page, plan);
    await dr.away(c.rpm, 8, gear);
    // Wide open (RO 92, as the pulls): the cell's RO 85 is the edge of full load, and a hold right on it dips under.
    const fullHold = async () => { await dr.ramp({ rpm: c.rpm, ro: 92 }, gear, 2); await dr.hold(c.rpm, 92, gear, holdS); await dr.ramp({ rpm: c.rpm, ro: 8 }, gear, 2); };
    for (let k = 0; k < 2; k++) await fullHold();            // on the map's angles first
    const said = [];
    for (let n = 1; n <= plan.steps.length; n++) {
        said.push(await voice.next());
        await dr.hold(c.rpm, 8, gear, 3);
        await fullHold();
    }
    const stop = await voice.stop();
    const after = { ...page.cam.controller.state };
    await dr.ramp({ rpm: 900, ro: 2 }, 1, 4); await dr.park(3);
    return { plan, armed, said, stop, after };
}
const ran = {};
// The screen keeps every step's result across plans; what one cell added is the tail it grew by.
const beforeCells = page.cam.stepResults().length;
const added = async (run) => { const n = page.cam.stepResults().length; const r = await run(); r.results = page.cam.stepResults().slice(n); return r; };
// A plan is made from today's list. Cell E (not driven) and cell C (full load, crossed too fast) are
// not in it yet. The driver adds to the usual road what the screen proposed — the same band at full
// load in the gear it named, and a stay at 3,100 rpm · RO 45 — and the list is made anew (design
// §3.4: the list is rebuilt each time the record grows).
const cellC = CELLS.find(x => x.id === 'C');
{
    const pr = page.tabs.order.find(o => idOf(o) === 'C').today;
    const rate = Math.min(200, Math.round(screenToday.proposals.find(p => p.cell.ro >= 85)?.expectedRpmPerS ?? 180));
    page.stopRecord();
    page.startRecord();
    await dr.park(3);
    await dr.away(3100, 45, 3); await dr.hold(3100, 45, 3, 30);
    await dr.ramp({ rpm: 2200, ro: 8 }, pr.proposedGear, 4);
    await dr.pull(pr.proposedGear, 2200, 3500, rate, 92);
    await dr.ramp({ rpm: 900, ro: 2 }, 1, 4); await dr.park(3);
    page.stopRecord();
    await page.readBaseline();
    const o = page.tabs.order;
    check('3.0a', '提案どおりに走り足して記録すると（3,100 rpm・RO 45 を保つ、提案のギアで全開の幅を通る）、一覧が作り直され、E と C も計画にできるようになる。並びは部分負荷が先、全開の C が最後',
        o.every(x => x.today.offered) && idOf(o.at(-1)) === 'C' && o.slice(0, -1).every(x => x.cell.ro < 85) && o.at(-1).today.form === 'pull',
        o.map(x => `${idOf(x)}（RO ${x.cell.ro}）：${whyNot(x)}`).join(' → ') + `。走り足した全開：${pr.proposedGear} 速、約 ${rate} rpm/秒`);
    page.startRecord();
    await dr.park(3);
    page.tabs.takePlan(camWin(cellC)); await page.rerender();
    const early = await armOnScreen(page, page.tabs.draft.plan);
    check('3.0b', '順番は部分負荷が先：全開のセル C を、同じ回転数の幅の部分負荷で吸気を比べる前に構えようとすると、アプリは断る', early.ok === false && early.refusal === 'partLoadFirst', early.message);
    check('3.0c', '計画の段は、どれもファイルの段そのまま（試す所はセルの rpm と RO、シミュレーションの値は PC が計算したその段の値。アプリが作った段や値は無い）',
        o.every(x => { const plan = planFor(page.tabs.sim.estimate, x.cell); return !plan.leftOut && plan.steps.length === x.cell.steps.length && plan.steps.every((st, i) => st.at.rpm === x.cell.rpm && st.at.ro === x.cell.ro && st[x.cell.cam] === displayToDegKw(x.cell.cam, x.cell.steps[i].angle_display) && (x.cell.steps[i].role === 'reference' || (st.expectedPct.min === x.cell.steps[i].expected.min_pct && st.expectedPct.max === x.cell.steps[i].expected.max_pct))); }),
        o.map(x => `${idOf(x)}：${planFor(page.tabs.sim.estimate, x.cell).steps.map(st => `${st[x.cell.cam]}°${st.expectedPct && st.expectedPct.max !== 0 ? `（${st.expectedPct.min}〜${st.expectedPct.max} %）` : ''}`).join('→')}`).join('、'));
}
// Part load, in the order the screen lists them.
for (const o of page.tabs.order.filter(x => x.cell.ro < 85)) {
    const c = CELLS.find(x => x.id === idOf(o));
    ran[c.id] = await added(() => runCell(c));
    const r = ran[c.id];
    check(`3.${c.id}`, `セル ${c.id}（${c.rpm} rpm、RO ${c.ro}、${c.cam === 'intake' ? '吸気' : '排気'}）：構えて、声の「次へ」で全段を進み、「止めて」でマップへ戻る`,
        r.armed.ok && r.said.every(s => s.out.sent === true) && backConfirmed(r),
        `段 ${r.said.map(s => s.step).join('→')}、${howStopped(r)}`);
    if (r.after?.stopReason && r.after.stopReason !== 'operator') note(`3.${c.id}`, `安全の止めが働いた：${r.after.message}`);
}
check('3.0d', '部分負荷を比べ終えると、同じ回転数の幅の全開（セル C の吸気）を構えられるようになる。排気は 3,100 rpm の近くで比べていないので、まだ', page.cam.partLoadCompared('intake', cellC.rpm) === true && page.cam.partLoadCompared('exhaust', cellC.rpm) === false,
    `吸気 ${page.cam.partLoadCompared('intake', cellC.rpm)}、排気 ${page.cam.partLoadCompared('exhaust', cellC.rpm)}`);
ran.A2 = await added(() => runCell(CELLS[0]));
check('3.A2', 'セル A をもう一度（採点にはランが二つ要る）', ran.A2.said.every(s => s.out.sent === true) && backConfirmed(ran.A2), `段 ${ran.A2.said.map(s => s.step).join('→')}、${howStopped(ran.A2)}`);
if (ran.A2.after?.stopReason && ran.A2.after.stopReason !== 'operator') note('3.A2', `安全の止めが働いた：${ran.A2.after.message}`);
ran.C = await added(() => runPullCell(CELLS.find(x => x.id === 'C')));
// What the screen says when a pull gives no value is what the driver does next: a slower gear, from
// lower down (5th from 2,200 to 3,500 rpm: about 72 → 115 km/h with the 1.00 gear and the 3.62 final drive).
ran.C5 = await added(() => runPullCell(CELLS.find(x => x.id === 'C'), { gear: 5, from: 2200, to: 3500, rate: 180 }));
// Two pulls a setting is the least (D9). When a step still has only one side after them, the screen
// says so (and names a slower gear from lower down; above 5th from 2,200 rpm there is little room for
// that on the road), and the driver drives the same run again with one more pull a setting.
const oneSided = (r) => (r.results ?? []).filter(x => x.pull && (x.pull.loPct === null || x.pull.hiPct === null));
if (oneSided(ran.C5).length) ran.C5b = await added(() => runPullCell(CELLS.find(x => x.id === 'C'), { gear: 5, from: 2200, to: 3500, rate: 180, pulls: 3 }));
// Full load with the rpm held at 3,100: simulation only, to keep the held-step path checked.
ran.C7 = await added(() => runHeldCell(CELLS.find(x => x.id === 'C')));
if (process.env.SIM_DEBUG) {
    const host = page.camHost.slots[0].v;
    const wins = host.stepWindows.slice(-3);
    for (const w of wins) {
        const xs = host.stepSamples.filter(x => x.atMs >= w.arrivedAtMs && x.atMs <= (w.leftAtMs ?? 1e15) && x.ro >= 85);
        console.log('win', w.n, w.intake, xs.map(x => `${x.rpm}:${x.stft.toFixed(3)}`).join(' '));
    }
    const fr = host.stepSamples.filter(x => x.free && x.ro >= 85 && Math.abs(x.rpm - 3100) < 160);
    console.log('free', fr.map(x => `${x.rpm}:${x.stft.toFixed(3)}`).join(' '));
}
check('3.C', 'セル C（全負荷 3,100 rpm）：部分負荷で角度を動かし、4 速で引っ張る', ran.C.armed.ok && ran.C.said.every(s => s.out.sent === true) && backConfirmed(ran.C), `段 ${ran.C.said.map(s => s.step).join('→')}、${howStopped(ran.C)}`);
check('3.C5', 'セル C を、画面の言うとおり 5 速・2,200 rpm から引っ張り直す', ran.C5.armed.ok && ran.C5.said.every(s => s.out.sent === true) && backConfirmed(ran.C5), `段 ${ran.C5.said.map(s => s.step).join('→')}、${howStopped(ran.C5)}`);
check('3.C7', 'セル C を回転を保った全開で（模擬だけの確かめ）：3,100 rpm を保った全開で、声の「次へ」で全段を進み、「止めて」でマップへ戻る', ran.C7.armed.ok && ran.C7.said.every(s => s.out.sent === true) && backConfirmed(ran.C7), `段 ${ran.C7.said.map(s => s.step).join('→')}、${howStopped(ran.C7)}`);
if (ran.C7.after?.stopReason && ran.C7.after.stopReason !== 'operator') note('3.C7', `安全の止めが働いた：${ran.C7.after.message}`);
const outside = car.sent.filter(s => !(s.cam === 'intake' ? s.angle >= 0 && s.angle <= 60 : s.angle >= 0 && s.angle <= 45));
check('3.9', '車に届いた VANOS の電文は全部、マップに書ける範囲（吸気 0〜60、排気 0〜45 °KW）', outside.length === 0, `${car.sent.length} 通、範囲外 ${outside.length}`);
page.stopRecord();

// ── 4  what went wrong on purpose ─────────────────────────────────────────────────────────────────
section('4 わざと起こした失敗（レビュー 07・08）');
/** A fresh car and page for each failure, already through the idle test, held at cell A's step 2. */
let failWorlds = 0;
async function heldWorld(opts = {}, { toStep = 2 } = {}) {
    const w = world({ ...opts, sessionId: `sim-fail-${++failWorlds}` });   // each its own car: nothing kept about one reaches the next
    await withEstimate(w.page);
    await idlePassed(w.page);
    await usualDrive(w);
    w.page.startRecord();
    await w.dr.park(3);
    w.page.tabs.takePlan(camWin(CELLS[0])); await w.page.rerender();
    await armOnScreen(w.page, w.page.tabs.draft.plan);
    await w.dr.away(3100, MOVE_MAX_RO - 4, 3);
    await w.dr.hold(3100, MOVE_MAX_RO - 4, 3, 5);
    for (let n = 1; n <= toStep; n++) { await w.voice.next(); await w.dr.hold(3100, MOVE_MAX_RO - 4, 3, 4); }
    return w;
}
const stopOff = (w) => { for (const h of w.page.loops) clearInterval(h); w.car.polling = false; };
{
    const w = await heldWorld({}, { toStep: 1 });
    const n0 = w.car.sent.length;
    const p1 = w.voice.next(); const p2 = (async () => { await clock.advance(300); return w.voice.next(); })();
    const [a, b] = await Promise.all([p1, p2]);
    await w.dr.hold(3100, MOVE_MAX_RO - 4, 3, 4);
    const ramp = w.car.sent.slice(n0);
    check('4.1', '「次へ」が二度届いても（言い直し）、一段だけ進む', a.out.sent && (b.out.refused === 'busy' || b.out.refused === 'wrongStep' || b.step === 3 && b.out.refused) && w.page.cam.controller.state.step === 2,
        `一度目 段 ${a.step}：${a.out.sent ? '送った' : a.out.refused}、二度目 段 ${b.step}：${b.out.refused ?? '送った'}、いま段 ${w.page.cam.controller.state.step}、電文 ${ramp.length}`);
    const n1 = w.car.sent.length;
    const mis = await w.voice.next({ offset: 2 });
    check('4.2', '聞き違えた段の番号（一つ飛ばし）は断られ、何も送られない', mis.out.refused === 'wrongStep' && w.car.sent.length === n1, mis.out.said);
    await w.dr.ramp({ rpm: 3100, ro: 30 }, 3, 2);
    const hi = await w.voice.next();
    check('4.3', 'RO が段の上限を超えているときの「次へ」は断られ、何も送られない', hi.out.refused === 'loadTooHigh' && w.car.sent.length === n1, hi.out.said);
    await w.dr.ramp({ rpm: 3100, ro: MOVE_MAX_RO - 4 }, 3, 2);
    w.car.faults.silent = true;
    await clock.advance(1500);
    const stale = await w.voice.next();
    w.car.faults.silent = false;
    check('4.4', 'サンプルが途切れて古いときの「次へ」は断られる', stale.out.refused === 'staleCams' || stale.out.refused === 'noCams', stale.out.said);
    stopOff(w);
}
{
    const w = await heldWorld({}, { toStep: 1 });
    w.car.faults.exhaustMissing = true;
    await clock.advance(1500);
    const n0 = w.car.sent.length;
    const nx = await w.voice.next();
    check('4.5', '片方のバンクのカムが読めないときの「次へ」は、動かす前に断られる', ['noCams', 'staleCams'].includes(nx.out.refused) && w.car.sent.length === n0, nx.out.said);
    w.car.faults.exhaustMissing = false;
    await clock.advance(1500);
    const p = w.voice.next();
    await clock.advance(3600);                // the step is accepted; then bank 2 goes quiet
    w.car.faults.exhaustMissing = true;
    await p;
    await w.dr.hold(3100, MOVE_MAX_RO - 4, 3, 14);
    const s = w.page.cam.controller.state;
    check('4.6', '指令のあとで片方のバンクが読めなくなると、届いたとは言わず時間切れで止め、戻りも確かめられないので「戻った」と言わない',
        s.stopReason === 'arrivalTimeout' && !(s.phase === 'stopped' && s.releasedBy),
        `${s.phase}：${s.message.slice(0, 90)}…／車の保持 ${w.car.overridden('intake') ? 'あり' : 'なし'}`);
    w.car.faults.exhaustMissing = false;
    await w.dr.hold(3100, MOVE_MAX_RO - 4, 3, 3);
    stopOff(w);
}
{
    const w = await heldWorld({}, { toStep: 1 });
    w.car.faults.stuck = 'intake';
    await w.voice.next();
    await w.dr.hold(3100, MOVE_MAX_RO - 4, 3, 12);
    const s = w.page.cam.controller.state;
    check('4.7', '受理したのにカムが動かない：届いたと言わず、時間切れで止める。動かないカムはマップにも戻れないので「戻った」と言わず、キー OFF を言う',
        s.stopReason === 'arrivalTimeout' && /届きませんでした/.test(s.message) && !(s.phase === 'stopped' && s.releasedBy) && (s.phase !== 'mapFollow' || /キーを OFF/.test(s.message)), s.message);
    stopOff(w);
}
{
    const w = await heldWorld({}, { toStep: 1 });
    w.car.faults.refuse = true;
    await w.voice.next();
    await w.dr.hold(3100, MOVE_MAX_RO - 4, 3, 8);
    const s = w.page.cam.controller.state;
    check('4.8', 'DME が指令を断ると止め、マップへ戻ったことを確かめる', s.stopReason === 'refused' && s.phase === 'stopped' && !!s.releasedBy, s.message);
    stopOff(w);
}
{
    const w = await heldWorld({}, { toStep: 1 });
    w.car.faults.throwOnSend = w.car.sent.length + 3;
    await w.voice.next();
    await w.dr.hold(3100, MOVE_MAX_RO - 4, 3, 8);
    const s = w.page.cam.controller.state;
    check('4.9', '指令の途中で例外が起きると止め、マップへ戻ったことを確かめる', s.stopReason === 'exception' && s.phase === 'stopped' && !!s.releasedBy && !w.car.overridden('intake'), s.message);
    stopOff(w);
}
{
    const w = await heldWorld();
    w.car.faults.leanFrom = w.car.t + 1000;
    await w.dr.hold(3100, MOVE_MAX_RO - 4, 3, 8);

    const s = w.page.cam.controller.state;
    check('4.10', 'λ 積分器が薄い側に 1.15 を超えると、ひとりでに止まり、戻りを確かめる', s.stopReason === 'lean' && s.phase === 'stopped' && !w.car.overridden('intake'), s.message);
    stopOff(w);
}
{
    const w = await heldWorld();
    const at = clock.now;
    w.page.linkLost();
    await clock.advance(4000);
    const s = w.page.cam.controller.state;
    const truth = w.car.events.find(e => e.t >= at && /override dropped/.test(e.what));
    check('4.11', '走行中にリンクが落ちる：画面は確かめていないと言い、車は自分で保持をやめる', s.stopReason === 'linkLost' && /確かめられ/.test(s.message) && !!truth, `${s.message}／車：${truth?.what}`);
    const st2 = await w.voice.call('tuner_status');
    check('4.12', '…AI のステータスは「止まった」と「戻ったと確かめた」を区別できる', !('releasedBy' in (st2.vanos?.camTest ?? {})) && st2.vanos?.camTest?.phase === 'stopped',
        JSON.stringify(st2.vanos?.camTest ?? {}).slice(0, 160));
    // The link comes back: the record is started again, the car is stopped, and the plan can be armed anew.
    w.car.linkUp = true;
    w.page.startRecord();
    await w.dr.ramp({ rpm: 900, ro: 2 }, 1, 4); await w.dr.park(4);
    w.page.tabs.takePlan(camWin(CELLS[0])); await w.page.rerender();
    const again = await armOnScreen(w.page, w.page.tabs.draft.plan);
    await w.dr.away(3100, MOVE_MAX_RO - 4, 3); await w.dr.hold(3100, MOVE_MAX_RO - 4, 3, 4);
    const nx2 = await w.voice.next();
    await w.dr.hold(3100, MOVE_MAX_RO - 4, 3, 4);
    check('4.12b', '…リンクが戻ったら、記録を始め直し、停車して構え直すと、また段 1 から進める', again.ok && nx2.out.sent === true && w.page.cam.controller.state.phase === 'holding',
        `構え直し：${again.message}／次へ：${nx2.out.sent ? '送った' : nx2.out.refused}／いま ${w.page.cam.controller.state.phase}`);
    await w.voice.stop();
    stopOff(w);
}
{
    const w = await heldWorld();
    const at = clock.now;
    w.page.stopRecord(null);                 // the person pressed STOP on the record
    await clock.advance(4000);
    const s = w.page.cam.controller.state;
    const truth = w.car.events.find(e => e.t >= at && /override dropped/.test(e.what));
    check('4.13', '保持中に記録を止める：診断モードを終えて保持を外す（車でも外れた）', s.stopReason === 'recordEnded' && !!truth && !w.car.overridden('intake'), `${s.message}／車：${truth?.what}`);
    stopOff(w);
}
{
    const w = await heldWorld();
    const at = clock.now;
    w.page.kill();                           // the tab closed, the app swept away
    await clock.advance(5000);
    const truth = w.car.events.find(e => e.t >= at && /override dropped/.test(e.what));
    check('4.14', '保持中にタブを閉じる：キープアライブとポーリングが止まり、車は自分で保持をやめる', !!truth && !w.car.overridden('intake') && w.car.cmd.exhaust === null,
        truth ? `${r1((truth.t - at) / 1000)} 秒後に ${truth.what}` : '保持が続いている');
    stopOff(w);
}
{
    const w = await heldWorld({}, { toStep: 1 });
    w.car.faults.overrideNeverDrops = true;
    const s = await w.voice.stop();
    await w.dr.hold(3100, MOVE_MAX_RO - 4, 3, 4);
    const map = w.car.target('intake');
    check('4.15', '保持が外れない車：マップの角度を送り続け、キーを OFF にするよう言う', s.phase === 'mapFollow' && s.backOnTheMap === false && Math.abs(w.car.cam.intake - map) < 1.5,
        `「${s.said}」、実角 ${r1(w.car.cam.intake)}°、マップ ${r1(map)}°`);
    stopOff(w);
}

{
    const w = await heldWorld();
    w.car.faults.egtAdd = 700;
    await w.dr.hold(3100, MOVE_MAX_RO - 4, 3, 25);
    const s = w.page.cam.controller.state;
    check('4.16', '排気温度が上限（850 ℃）を超えると、ひとりでに止まり、戻りを確かめる', s.stopReason === 'egt' && s.phase === 'stopped' && !!s.releasedBy && !w.car.overridden('intake'), `${s.message}（車の排気温度 ${Math.round(w.car.egt)} ℃）`);
    stopOff(w);
}
{
    // The ignition is compared with what the same rpm and opening read on the map's angles, so the
    // car first drives the point free; the angles come once in eight samples.
    const w = world({ sessionId: `sim-fail-${++failWorlds}` });
    await withEstimate(w.page); await idlePassed(w.page);
    await usualDrive(w);
    w.page.startRecord(); await w.dr.park(3);
    w.page.tabs.takePlan(camWin(CELLS[0])); await w.page.rerender();
    await armOnScreen(w.page, w.page.tabs.draft.plan);
    await w.dr.away(3100, 30, 3); await w.dr.hold(3100, 30, 3, 20);
    await w.dr.ramp({ rpm: 3100, ro: MOVE_MAX_RO - 4 }, 3, 2);
    await w.voice.next(); await w.dr.hold(3100, MOVE_MAX_RO - 4, 3, 3);
    await w.voice.next(); await w.dr.hold(3100, MOVE_MAX_RO - 4, 3, 3);
    await w.dr.ramp({ rpm: 3100, ro: 30 }, 3, 2); await w.dr.hold(3100, 30, 3, 6);
    const unchecked = w.page.cam.controller.uncheckedNow();
    w.car.faults.retard = 7;
    await w.dr.hold(3100, 30, 3, 12);
    const s = w.page.cam.controller.state;
    check('4.17', '点火時期が、同じ所をマップの角度で走ったときより 4 度以上遅れると、ひとりでに止まる（点火時期は 8 サンプルに 1 回しか読めないので、数秒かかる）',
        s.stopReason === 'ignition' && s.phase === 'stopped' && !w.car.overridden('intake'), `${s.message}／止まる前に「いま確かめられていない条件」：${unchecked.length ? unchecked.join('、') : 'なし'}`);
    stopOff(w);
}
{
    const w = await heldWorld();
    const at = clock.now;
    w.car.faults.dmeDropsAt = w.car.t + 500;
    await w.dr.hold(3100, MOVE_MAX_RO - 4, 3, 8);
    const s = w.page.cam.controller.state;
    check('4.18', '記録もキープアライブも続いているのに DME が指令の角度を保つのをやめる：保持していると言い続けず、ひとりでに止まる', s.stopReason === 'overrideLost' && s.phase !== 'holding',
        `${s.phase}：${s.message}（${r1((w.car.events.find(e => e.t >= at && /by the DME/.test(e.what))?.t - at) / 1000)} 秒後に車が保持をやめた）`);
    const held4 = w.page.cam.stepResults().filter(r => r.n === 2);
    note('4.18', `保持が外れたあとのサンプルは段のものとして数えない。段 2 の結果：${held4.map(r => r.ratio === null ? `比なし「${r.missing}」` : `比 ${r.ratio.toFixed(3)}`).join('、') || 'なし'}`);
    stopOff(w);
}
{
    const w = await heldWorld();
    await w.dr.ramp({ rpm: 3100, ro: 30 }, 3, 2);
    await w.dr.ramp({ rpm: 4100, ro: 30 }, 3, 4);
    await w.dr.hold(4100, 30, 3, 4);
    const s = w.page.cam.controller.state;
    check('4.19', '角度を保ったまま、段の回転数（3,100 rpm）より 800 rpm を超えて回すと、ひとりでに止まり、戻りを確かめる', s.stopReason === 'rpmLimit' && s.phase === 'stopped' && !w.car.overridden('intake'), s.message);
    stopOff(w);
}

// ── 5  ratios, comparison, grades ─────────────────────────────────────────────────────────────────
section('5 段の比、シミュレーションとの比べ、採点（画面と声）');
// What the screen holds now, at the end of the campaign, and what it held after each cell.
const held = page.cam.stepResults();
const runs = [ran.A, ran.B, ran.D, ran.E, ran.A2, ran.C, ran.C5, ...(ran.C5b ? [ran.C5b] : []), ran.C7];
const arrived = runs.reduce((n, r) => n + r.plan.steps.length, 0);
check('5.0', '試験の結果が、次のセルの計画を構えても消えずに残る（画面の結果と比べは全部のセルを見る）', held.length - beforeCells === arrived,
    `${runs.length} の計画の段 ${arrived}、画面が最後に持っている段 ${held.length}（そのうち空ぶかしの試験の段 ${beforeCells}）`);
const all = held;
const truthPct = (c, kw, rpm, ro) => {
    const m = readVanosMap(BASE, c.cam);
    const baseKw = vanosMapTarget(m, rpm, ro);
    const k = TRUTH.k(rpm, ro);
    return 100 * (c.cam === 'intake' ? k.kI : k.kE) * (kw - baseKw);
};
const rows = all.map(h => {
    const c = CELLS.find(x => h.rpm !== null && Math.abs(x.rpm - h.rpm) < 150 && (x.ro >= 85 ? h.ro >= 85 : Math.abs(x.ro - h.ro) < 3));
    return { h, c, truth: c && h[c.cam] !== null ? truthPct(c, h[c.cam], h.rpm, h.ro) : null };
});
const partRuns = [['A', ran.A], ['B', ran.B], ['D', ran.D], ['E', ran.E], ['A（二回目）', ran.A2]];
const partSteps = partRuns.reduce((n, [, r]) => n + r.plan.steps.length, 0);
const measured = rows.filter(r => r.h.ratio !== null && r.c && r.c.ro < 85);
// A run the cam test ended on its own (a safety stop) may leave its last step without a ratio: the
// stop came before the integrator turned. With the DME's real loop (car.mjs INTEGRATOR) the broad car's
// cell A does that at +12°: the air rises about 15 % and the integrator passes the 1.15 lean stop.
const cutShort = partRuns.filter(([, r]) => r.after?.stopReason && r.after.stopReason !== 'operator');
// Run by run: every step of a run that ended on 「止めて」 has a ratio; in a run a safety stop ended, every step but the last.
const noRatio = partRuns.flatMap(([id, r]) => {
    const cut = r.after?.stopReason && r.after.stopReason !== 'operator';
    return (r.results ?? []).filter((x, i, a) => x.ratio === null && !(cut && i === a.length - 1)).map(x => `${id} 段 ${x.n}：${x.missing}`)
        .concat((r.results ?? []).length === r.plan.steps.length || cut ? [] : [`${id}：段 ${r.plan.steps.length} のうち結果 ${(r.results ?? []).length}`]);
});
check('5.1', '部分負荷の全段で比が出る（A を二回、B、D、E）。安全の止めで途中で終わったランの最後の段だけは、比が出なくてよい',
    noRatio.length === 0 && measured.length >= partSteps - cutShort.length,
    `${noRatio.length ? `比が出なかった段：${noRatio.join('、')}。` : ''}比が出た段 ${measured.length} / ${partSteps}${cutShort.length ? `。安全の止めで終わったラン：${cutShort.map(([id, r]) => `${id}（${r.after.message}）`).join('、')}` : ''}`);
const errs = measured.map(r => (r.h.ratio - 1) * 100 - r.truth);
check('5.2', '出た比が車の本当の値に合う（±1.5 ポイント以内）', errs.length > 0 && Math.max(...errs.map(Math.abs)) <= 1.5,
    measured.map((r) => `${r.c.id} ${r.h[r.c.cam]}°：${r1((r.h.ratio - 1) * 100)}（本当 ${r1(r.truth)}）`).join('、'));
// Cell C's steps are the last ones the screen holds: the pull in 4th, in 5th, then the held one.
const n4 = (ran.C.results ?? []).length, n5 = (ran.C5.results ?? []).length, n5b = (ran.C5b?.results ?? []).length, n7 = (ran.C7.results ?? []).length;
const end5b = rows.length - n7, end5 = end5b - n5b;
const pull4 = rows.slice(end5 - n5 - n4, end5 - n5), pull5 = rows.slice(end5 - n5, end5), pull5b = rows.slice(end5, end5b), heldWot = rows.slice(end5b);
// D13 (2026-12-21): a pull is read as a range (src/lib/vanos/pullRange.ts). What it says must be true
// of the car: a value's range holds the truth, "at least" is not above it, "at most" not below it.
const pc = (v) => `${v > 0 ? '+' : ''}${r1(v)}`;
const pullSays = (h) => !h.pull ? (h.ratio !== null ? `${pc((h.ratio - 1) * 100)} %` : `読めない「${h.missing}」`)
    : h.ratio !== null ? `${pc((h.ratio - 1) * 100)} %（${pc(h.pull.loPct)} 〜 ${pc(h.pull.hiPct)}）`
        : h.pull.loPct !== null && h.pull.hiPct !== null ? `${pc(h.pull.loPct)} 〜 ${pc(h.pull.hiPct)} %（幅が広く、値にしない）`
            : h.pull.loPct !== null ? `${pc(h.pull.loPct)} % 以上` : h.pull.hiPct !== null ? `${pc(h.pull.hiPct)} % 以下` : `読めない「${h.missing}」`;
const pullText = (rs) => rs.map(r => `段 ${r.h.n}：${pullSays(r.h)}、本当 ${r.truth === null ? '—' : pc(r.truth)}`).join('／') || '段なし';
const pullTrue = (r) => r.truth !== null && (!r.h.pull
    || ((r.h.pull.loPct === null || r.h.pull.loPct <= r.truth + 0.05) && (r.h.pull.hiPct === null || r.h.pull.hiPct >= r.truth - 0.05)));
const pullValue = (r) => r.h.ratio !== null;
check('5.3', '4 速の引っ張り（セル C、全開）：言う範囲に車の本当の値が入っている（値を言えない段は、以上・以下か、読めない理由を言う）',
    pull4.length > 0 && pull4.every(r => pullTrue(r) && (r.h.pull || r.h.missing)), pullText(pull4));
const twoSided = (r) => !!r.h.pull && r.h.pull.loPct !== null && r.h.pull.hiPct !== null;
// Whether a range is narrow enough to be called a value differs from car to car (2026-12-21: the
// reading no longer calls a pair "full rate" unless its neighbours agree, so values are rarer); what
// must hold on every car is that both sides are found and the truth lies between them.
const pull5last = pull5b.length ? pull5b : pull5;
check('5.3b', '5 速・2,200 rpm からの引っ張り：言う範囲に車の本当の値が入っている。設定ごとに 2 本で片側しか決まらない段が出たときは、画面がそう言う。同じ走り方のまま設定ごとに 3 本に増やして引っ張り直すと、全段で上と下の両方が決まる（幅が 5 ポイント以内の段だけが値になる）',
    pull5.length > 0 && pull5.every(pullTrue) && pull5.filter(r => !twoSided(r)).every(r => !!r.h.missing)
    && pull5last.every(r => pullTrue(r) && twoSided(r) && (!pullValue(r) || r.h.pull.hiPct - r.h.pull.loPct <= 5.01)),
    `2 本：${pullText(pull5)}${pull5.filter(r => !twoSided(r)).map(r => `。段 ${r.h.n} に画面が言うこと「${r.h.missing}」`).join('')}${pull5b.length ? `。3 本で引っ張り直し：${pullText(pull5b)}` : ''}。値になった段 ${pull5last.filter(pullValue).length} / ${pull5last.length}`);
check('5.3c', '回転を保った全開（3,100 rpm。模擬だけの確かめ）：全段で比が出て、車の本当の値に合う（±1 ポイント）',
    heldWot.length > 0 && heldWot.every(r => r.h.ratio !== null && r.truth !== null && Math.abs((r.h.ratio - 1) * 100 - r.truth) <= 1), pullText(heldWot));
const sim = page.tabs.sim.estimate;
const compared = compareTest(sim, all);
// What the screen should say, from the car's real air change at each test step (±0.5 point of an
// edge may go either way: that is the measurement, not the screen).
const verdictOf = (pct, lo, hi) => {   // compareTest's rule, on a number
    const mid = (lo + hi) / 2;
    if (Math.sign(pct) !== 0 && Math.sign(mid) !== 0 && Math.sign(pct) !== Math.sign(mid) && Math.abs(pct) > 2) return 'reversed';
    return pct > hi ? 'above' : pct < lo ? 'below' : 'inside';
};
const expectVerdict = (c) => {
    const x = CELLS.find(k => k.rpm === c.rpm && k.ro === c.ro && k.cam === c.cam);
    const t = truthPct(x, displayToDegKw(c.cam, c.angle_display), c.rpm, x.ro >= 85 ? 92 : x.ro);
    // A step nobody measured (its runs were ended by a safety stop before the integrator settled, or
    // only full-load accelerations that gave a range and no value) must say so, and nothing else.
    const kw = displayToDegKw(c.cam, c.angle_display);
    const measuredHere = all.some(h => h.ratio !== null && !h.pull && h[c.cam] !== null && Math.abs(h[c.cam] - kw) <= 0.75 && h.rpm !== null
        && Math.abs(h.rpm - c.rpm) < 150 && (x.ro >= 85 ? h.ro >= 85 : Math.abs(h.ro - x.ro) < 3));
    const ok = measuredHere ? new Set([-0.5, 0, 0.5].map(d => verdictOf(t + d, c.expected.min_pct, c.expected.max_pct))) : new Set(['noMeasurement']);
    return { t, ok, measuredHere };
};
const vRows = compared.map(c => ({ c, id: CELLS.find(k => k.rpm === c.rpm && k.ro === c.ro && k.cam === c.cam)?.id, ...expectVerdict(c) }));
check('5.4', '実証テスト（シミュレーションとの比べ）：各段の判定が、車の本当の空気の変わり方から言える判定と同じ（安全の止めで測れなかった段は「測れていない」と言う）', vRows.every(v => v.ok.has(v.c.verdict)) && vRows.filter(v => v.measuredHere).length >= 6,
    vRows.map(v => `${v.id} ${v.c.angle_display}：${v.c.verdict}（本当 ${r1(v.t)} %、シミュレーション ${v.c.expected.min_pct}〜${v.c.expected.max_pct}）`).join('／'));
check('5.4s', '…画面が実際に出している比べ（今の page の状態）も同じ', JSON.stringify(page.tabs.compared.map(c => c.verdict)) === JSON.stringify(compared.map(c => c.verdict)),
    page.tabs.compared.map(c => c.verdict).join(','));
const screenScore = scoreSteps(page.tabs.testFill, all);
const gWords = (id) => { const x = CELLS.find(k => k.id === id); return screenScore.filter(r => Math.abs(r.rpm - x.rpm) < 1 && Math.abs(r.ro - x.ro) < 1).map(r => `${r.intake ?? '-'}/${r.exhaust ?? '-'}°:${r.between ? BETWEEN_WORDS.ja : (r.models.map(m => m.grade.verdict).join('/') || r.missing)}`).join('；'); };
// RESULT (one grade per model) and FIELD TEST (inside the simulation's range or not) look at the
// same steps: they must not tell the person two different things about one step.
const clash = [];
let crossChecked = 0;
for (const v of vRows) {
    const kw = displayToDegKw(v.c.cam, v.c.angle_display);
    const row = screenScore.find(r => Math.abs(r.rpm - v.c.rpm) <= 300 && Math.abs(r.ro - v.c.ro) <= Math.max(2, v.c.ro * 0.2) && r[v.c.cam] !== null && Math.abs(r[v.c.cam] - kw) <= 0.75);
    if (!row || !row.models.length) continue;
    crossChecked++;
    const g = row.models.map(m => m.grade.verdict);
    // "Size differs" from both models is not a clash when the row says the car lies between them
    // (`between`, shown as BETWEEN_WORDS): that is FIELD TEST's "inside" in RESULT's words.
    const bad = (v.c.verdict === 'inside' && g.every(x => x === 'magnitude' || x === 'reversed') && !row.between)
        || ((v.c.verdict === 'above' || v.c.verdict === 'below') && g.includes('matched') && g.every(x => x === 'matched'))
        || (v.c.verdict === 'reversed' && g.includes('matched'));
    if (bad) clash.push(`${v.id} ${v.c.angle_display}：実証テスト「${v.c.verdict}」、結果「${row.models.map(m => `${m.name} ${m.grade.verdict}（車 ${r1(m.grade.carPct)}、モデル ${r1(m.estimatePct)}、許す幅 ±${r1(m.grade.t)}）`).join('、')}」`);
}
check('5.5', '結果（採点）と実証テストが、同じ段について食い違わない（範囲の中なのに、どちらのモデルとも大きさが違う、と言わない）。採点のある段を 2 つ以上突き合わせる', clash.length === 0 && crossChecked >= 2,
    clash.join('／') || `突き合わせた段 ${crossChecked}。` + `A ${gWords('A')}／B ${gWords('B')}／D ${gWords('D')}`);
check('5.5b', '一回しか走っていないセル（D）は「ランが足りない」と言う', /insufficient/.test(gWords('D')) && !/matched|magnitude|reversed/.test(gWords('D')), `D ${gWords('D')}`);
const sum = await voice.call('tuner_vanos_summary');
const aiGraded = (sum.cells ?? []).filter(c => c.grades?.length).length;
const screenNow = scoreSteps(page.tabs.testFill, held).filter(r => r.models.length).length;
check('5.6', 'AI（声）：「結果は？」に、画面と同じ採点を返す', aiGraded === screenNow && screenNow > 0, `AI が採点したセル ${aiGraded}、画面 ${screenNow}。AI の一行：「${sum.line}」`);

// ── 6  the change, the check, the write ───────────────────────────────────────────────────────────
section('6 変更の計画、書き込み前の照合、書き込みと読み返し');
if (process.env.SIM_DEBUG) console.log(JSON.stringify(page.marks.filter(m => /stop/.test(m.text)).slice(-4)));
if (process.env.SIM_DEBUG) console.log(JSON.stringify(voice.log.filter(l => /next|stop/.test(l.tool)).slice(-8).map(l => [Math.round(l.t / 100) / 10, l.tool, l.args, l.out?.said ?? l.out?.refused])));
const near35 = (p) => Math.abs(p.rpm - 3500) <= 100 && Math.abs(p.ro - 30) < 2.5;   // where 7.4 found λ off before D12
// The write rule (lib/vanos/writeGate.ts), asked the way CHANGE asks it: every result the screen
// lists carries the rule's answer, and only a result the rule lets in can be added.
const offers6 = page.offers();
const gateFor = (h) => offers6.find(o => o.step === h)?.gate ?? page.change.gateOf(h, page.cam.stepResults(), page.gateSim());
const says = (h) => { const g = gateFor(h); return g.ok ? `書ける（${g.runs} 回、比 ${g.ratio.toFixed(3)}）` : `書けない：${g.why}`; };
{
    // D13 is not confirmed on the car yet: nothing read from a full-load acceleration goes into a write.
    const pulls = [...pull4, ...pull5].map(r => r.h).filter(h => h.pull);
    const withValue = pulls.filter(h => h.ratio !== null);
    for (const h of pulls) page.add(h);
    await page.rerender();
    check('6.0', '全開の加速から読んだ段は、値が出ていても書き込みの計画に入らない（この読み方を実車で確かめるまで、シミュレーションと比べるだけ）',
        pulls.length > 0 && pulls.every(h => !gateFor(h).ok && /全開の加速/.test(gateFor(h).why)) && page.change.rows.length === 0,
        `全開の加速の段 ${pulls.length}（値が出た段 ${withValue.length}）。${pulls[0] ? says(pulls[0]) : ''}。計画の行 ${page.change.rows.length}`);
    const heldOnce = heldWot.map(r => r.h).filter(h => h.ratio !== null && h.intake !== null);
    for (const h of heldOnce) page.add(h);
    await page.rerender();
    check('6.0a', '一回しか比べていない段（回転を保った全開。模擬だけの確かめ）は、比が出ていても入らない（同じ所を同じ角度で 2 回）',
        heldOnce.length > 0 && heldOnce.every(h => !gateFor(h).ok && /回そろってから/.test(gateFor(h).why)) && page.change.rows.length === 0, heldOnce[0] ? says(heldOnce[0]) : '段なし');
    const stepsOf = (id) => { const x = CELLS.find(k => k.id === id); return all.filter(h => h.ratio !== null && h[x.cam] !== null && h.rpm !== null && Math.abs(h.rpm - x.rpm) < 150 && Math.abs(h.ro - x.ro) < 3); };
    const moved = (id) => { const x = CELLS.find(k => k.id === id); const m = vanosMapTarget(readVanosMap(BASE, x.cam), x.rpm, x.ro); return stepsOf(id).filter(h => Math.abs(h[x.cam] - m) > 0.75); };
    const dSteps = moved('D'), bSteps = moved('B');
    for (const h of [...dSteps, ...bSteps]) page.add(h);
    await page.rerender();
    check('6.0b', 'セル D（一回しか走っていない）の段は入らない', dSteps.length > 0 && dSteps.every(h => !gateFor(h).ok) && page.change.rows.length === 0, dSteps[0] ? says(dSteps[0]) : '段なし');
    check('6.0c', 'セル B（一回しか走っておらず、シミュレーションと向きが逆）の段は入らない', bSteps.length > 0 && bSteps.every(h => !gateFor(h).ok) && page.change.rows.length === 0, bSteps[0] ? says(bSteps[0]) : '段なし');
    const refs = all.filter(h => h.ratio !== null && h.rpm !== null && Math.abs(h.rpm - 3100) < 150 && Math.abs(h.ro - 30) < 3 && Math.abs((h.intake ?? 15) - 15) <= 0.75);
    for (const h of refs) page.add(h);
    await page.rerender();
    check('6.0d', 'マップと同じ角度を指令した段（比べる元）は入らない', refs.length > 0 && refs.every(h => !gateFor(h).ok) && page.change.rows.length === 0, refs[0] ? says(refs[0]) : '段なし');
    check('6.0e', '計画の行の角度や比を、手で打ち込む口が無い（行は、決まりを通った段からしか作れない）', !('updateRow' in page.change) && !('addRow' in page.change), Object.keys(page.change).join(', '));
}
const named35 = (pts) => pts.some(near35);
// Cell A was compared twice: its steps the rule lets in. The row takes the mean of the two runs.
const pick = offers6.filter(o => o.gate.ok && o.step.intake !== null && Math.abs(o.step.rpm - 3100) < 150 && Math.abs(o.step.ro - 30) < 3);
check('6.0f', 'セル A（二回比べ、左右のバンクがそろい、シミュレーションと合うか同じ向きに大きい）の段は、決まりを通る', pick.length > 0,
    offers6.filter(o => o.step.rpm !== null && Math.abs(o.step.rpm - 3100) < 150 && Math.abs(o.step.ro - 30) < 3).map(o => `吸気 ${o.step.intake ?? 'マップ'}°：${says(o.step)}`).join('／'));
const bestOffer = pick.reduce((a, b) => (b.step.intake > a.step.intake ? b : a), pick[0]);
const best = bestOffer?.step;
const bestGate = bestOffer ? page.add(best) : { ok: false, ratio: null };
await page.rerender();
const plan = page.change.plan;
check('6.1', '段の結果から行を足すと、計画が VANOS マップと kf_rf_soll のセルを名指す', !!plan && plan.refused.length === 0 && plan.cells.some(c => c.table === 'KF_EVAN1_SOLL') && plan.cells.some(c => c.table === 'kf_rf_soll'),
    plan ? `${plan.cells.length} セル：${[...new Set(plan.cells.map(c => c.table))].join('、')}` : 'なし');
check('6.1b', '計画が「確かめに走る点」を名指す（変えるセルから隣の点までの中間。カムが変化の一部だけ動き、燃料は直線で埋める所。3,500 rpm・RO 30 の近くを含む）',
    !!plan && plan.checkAt.length > 0 && plan.checkAt.every(p => p.share > 0 && p.share < 1) && named35(plan.checkAt),
    plan ? plan.checkAt.map(p => `${p.rpm}/${p.ro}（${Math.round(p.share * 100)} %）`).join('、') : 'なし');
// Drive them before the write too, so the next session can say before → after (the plan says so).
page.startRecord();
await dr.park(3);
await dr.away(plan.checkAt[0].rpm, plan.checkAt[0].ro, 3);
for (const p of plan.checkAt) { await dr.ramp({ rpm: p.rpm, ro: p.ro }, 3, 3); await dr.hold(p.rpm, p.ro, 3, 15); }
await dr.ramp({ rpm: 900, ro: 2 }, 1, 4); await dr.park(3);
page.stopRecord();
page.change.setArmed(true); await page.rerender();
check('6.2', 'VANOS の行を載せられる', page.change.armed === true, String(page.change.armed));
// review 09 (a): an edit the CALIBRATION apply skips
const g = CHANGE_TABLES.KF_EVAN1_SOLL;
let w1 = await page.write({ conflictSpans: [{ address: g.data, length: 256, owner: 'PATCH' }] });
check('6.3', '照合：CALIBRATION の適用が編集を飛ばすと、機器に触る前に止まり、どれかを名指す', w1.refusedBeforeDevice && w1.check?.problems.some(p => p.kind === 'skipped' || p.kind === 'notPlanned') && !car.events.some(e => e.what === 'flash'),
    w1.check ? w1.check.problems.slice(0, 2).map(p => p.kind + (p.reason ? `：${p.reason}` : '')).join('、') : '照合なし');
// review 09 (b): the BIN the plan was made on is not the one the car holds
const otherImg = BASE.slice(); otherImg[g.data + 3 * 16 + 9] ^= 0x01;
w1 = await page.write({ carSays: otherImg.buffer });
check('6.4', '照合：計画を作った BIN と車の BIN が違うと、機器に触る前に止まる', w1.refusedBeforeDevice && w1.check?.problems.some(p => p.kind === 'baseMoved'), w1.check?.problems.map(p => p.kind).join('、'));
// review 09 (c): the row off
page.change.setArmed(false); await page.rerender();
const offBuild = page.buildPatchedReport(page.writeExtras({ vanosArmed: page.change.armed }), page.binaryBuffer);
check('6.5', 'VANOS の行を外すと、三つの表は一つも変わらない', tablesOf(new Uint8Array(offBuild.buffer)) === tablesOf(BASE), '');
page.change.setArmed(true); await page.rerender();
const beforeWrite = car.readback();
const wr = await page.write();
wr.at = car.t;
check('6.6', '書き込み：照合が通り、焼いて読み返したバイトが組み立てたバイトと同じ', wr.written && wr.check?.ok && wr.readbackSame, `照合 ${wr.check?.ok}、読み返し ${wr.readbackSame}`);
const newI = readVanosMap(car.image, 'intake');
const rowI = plan.cells.find(c => c.table === 'KF_EVAN1_SOLL');
check('6.7', '書いた車の吸気マップの、そのセルが計画の角度', newI.values[rowI.row][rowI.col] === rowI.after, `${rowI.before} → ${newI.values[rowI.row][rowI.col]}（計画 ${rowI.after}）`);
const rfCell = plan.cells.find(c => c.table === 'kf_rf_soll');
const rfNow = readRfGrid(car.image)[rfCell.row][rfCell.col];
check('6.8', 'kf_rf_soll のそのセルが、書く前の値 × 二回の比の平均になっている', Math.abs(rfNow * 1000 - rfCell.after) <= 1 && Math.abs(rfCell.after / rfCell.before - bestGate.ratio) <= 0.003,
    `${rfCell.before} → ${Math.round(rfNow * 1000)}（× ${(rfCell.after / rfCell.before).toFixed(4)}。二回の比の平均 ${bestGate.ratio?.toFixed(4)}、押した段の比 ${best.ratio.toFixed(4)}）`);
const diffOut = [];
for (let i = 0; i < 65536; i++) {
    if (beforeWrite[i] === car.image[i]) continue;
    const inT = Object.values(CHANGE_TABLES).some(t => (i >= t.x && i < t.x + t.axisBytes) || (i >= t.data && i < t.data + t.rows * t.cols * t.cell));
    const ck = (i >= 0x3FFC && i <= 0x3FFF) || (i >= 0xBFFC && i <= 0xBFFF);
    if (!inT && !ck) diffOut.push(i);
}
check('6.9', '三つの表とチェックサムのほかは、1 バイトも変わらない', diffOut.length === 0, `表の外で変わったバイト ${diffOut.length}`);
check('6.10', '「試験の前」と「一つ前」が記録される', !!page.change.beforeTest && page.change.history.length === 1, `一つ前 ${page.change.history.length} 件`);
check('6.11', 'セッションは書き込みで閉じる（チューンとして記録）', page.session.status === 'archived' && wr.claimsTune, page.session.status);
const afterW1 = tablesOf(car.image);
// After a write: key off and on (the DME starts on the new image). The VANOS adaptations are NOT
// cleared again: the design clears them once, before the cam test (section 2), and never after.
car.keyCycle();
check('6.12', '書いたあとのキー OFF → ON で、VANOS の学習値は消されない（消すのはカムの試験の前の一度だけ）',
    !car.events.some(e => e.t > wr.at && /adaptations cleared/.test(e.what)) && car.events.filter(e => /adaptations cleared/.test(e.what)).length === 1, `学習値を消した回数 ${car.events.filter(e => /adaptations cleared/.test(e.what)).length}`);

// ── 7  the next session, the corrected table ──────────────────────────────────────────────────────
section('7 補正した表で走る（次のセッション）');
const nx = await page.next();
check('7.1', '次のセッションが、書いた車のバイトを BASE にして始まる', sha(new Uint8Array(page.binaryBuffer)) === sha(car.image), '');
check('7.2', '次のセッションに、書く前の表で計算したシミュレーションが引き継がれ、比べる基準の表（書く前）が見つかる', !!page.tabs.sim && !!page.tabs.earlier?.at,
    `引き継いだシミュレーション ${nx.carried} 件、基準の表 ${page.tabs.earlier?.at ?? '見つからない'}`);
check('7.2b', '次のセッションでも、この車の「試験の前」「一つ前」と、停車中の最初の確認の記録が残っている（車ごとに持つ）',
    !!page.change.beforeTest && page.change.history.length === 1 && page.cam.idlePassed && page.change.hasCar, `一つ前 ${page.change.history.length} 件、最初の確認 ${page.cam.idlePassed ? '済み' : '無し'}`);
check('7.2c', '書く前の表の上で測った段は、新しい表の計画には出てこない（別の表の上の結果は書き込みに使わない）',
    page.offers().length === 0 && page.cam.stepResults().length > 0, `画面が持っている段 ${page.cam.stepResults().length}、変更に出る段 ${page.offers().length}`);
page.startRecord();
await dr.park(3);
await dr.away(3100, 30, 3);
await dr.hold(3100, 30, 3, 25);
const stftAfter = mean(page.recording.slice(-60).map(s => (s.stft1 + s.stft2) / 2));
// what the same point read in section 1 (map angles, BASE table)
const run1 = firstRun.filter(p => Math.abs(p.rpm - 3100) < 100 && Math.abs(p.rawLoad - 30) < 1.5);
const stftBefore = mean(run1.map(p => (p.stft1 + p.stft2) / 2));
check('7.3', 'セル A に新しい角度で行くと、λ 積分器は書く前と同じところに落ち着く（新しい表が空気を知っている）', Math.abs(stftAfter - stftBefore) < 0.01,
    `書く前 ${stftBefore.toFixed(3)}、書いたあと ${stftAfter.toFixed(3)}（カム ${r1(car.cam.intake)}°）`);
// D12 (owner, 2026-12-21): the plan named the kf_rf_soll points between VANOS breakpoints, where the
// fuel is a straight line between two breakpoints; the drive after the write goes to each one, and
// what λ reads there is said on the screen and to the assistant. The voice asks where to go.
const st7 = await voice.call('tuner_status');
const told7 = st7.vanos?.checkAfterWrite?.points ?? [];
check('7.4a', '書いたあとのセッションで、AI が「確かめに走る点」を、書く前にそこで読んだ λ と一緒に言う',
    told7.length > 0 && told7.length === plan.checkAt.length && named35(told7) && told7.every(p => typeof p.lambdaBefore === 'number'),
    told7.map(p => `${p.rpm}/${p.ro}（書く前 λ ${p.lambdaBefore ?? '—'}）`).join('、') || 'なし');
let stftNear = null;
for (const p of told7) {
    await dr.ramp({ rpm: p.rpm, ro: p.ro }, 3, 3); await dr.hold(p.rpm, p.ro, 3, 15);
    if (near35(p)) stftNear = mean(page.recording.slice(-30).map(s => (s.stft1 + s.stft2) / 2));
}
await dr.ramp({ rpm: 900, ro: 2 }, 1, 4); await dr.park(3);
page.stopRecord();                           // the run is stored; BASELINE and the assistant read it
const cov7 = await voice.call('tuner_vanos_coverage');
const read7 = cov7.checkAfterWrite?.points ?? [];
check('7.4', '補正の走行で、名指した点すべてに行き、AI がそこの λ 積分器を「書く前 → 書いたあと」で読める（サンプル 5 個以上）',
    read7.length === told7.length && read7.length > 0 && read7.every(r => r.lambda !== null && typeof r.lambdaBefore === 'number'),
    read7.map(r => r.words.ja).join('／') || 'なし');
{   // What λ said at 3,500 rpm · RO 30, against the car model's truth: what is left is the VE mode's.
    const err35 = TRUTH.carError(3500, 30);
    const r35 = read7.find(near35);
    const at = r35 ?? { rpm: 3500, ro: 30 };
    const was = { rpm: car.rpm, ro: car.ro };
    car.rpm = at.rpm; car.ro = at.ro;        // read the car model at the point, then put it back
    const air = TRUTH.air(at.rpm, at.ro, car.target('intake'), car.target('exhaust'), car.baseTarget('intake'), car.baseTarget('exhaust'));
    const told = car.dmeFactor();
    Object.assign(car, was);
    const share = told7.find(near35)?.share ?? 0;
    note('7.4', `${at.rpm.toLocaleString('en-US')} rpm・RO ${at.ro}：λ 積分器 書く前 ${r35?.lambdaBefore?.toFixed(3) ?? '—'} → 書いたあと ${r35?.lambda?.toFixed(3) ?? '—'}（AI）、記録の最後の 30 サンプルは ${stftNear?.toFixed(3) ?? '—'}。`
        + `カムは VANOS マップの補間でセルの変化の ${Math.round(share * 100)} % 動き、車の空気は本当は ${r1((air - 1) * 100)} % 変わった。kf_rf_soll は 3,100 と 3,900 rpm の間の直線で ${r1((told - 1) * 100)} % と DME に教えた。その差だけ λ が動いた。`
        + `kf_rf_soll はこの二つの点の間で曲がれないので、この点だけに合う値は書けない（3,900 を動かせば 3,900 が外れる）。書く前の表のままの車なら ${err35.toFixed(3)}`);
}
page.startRecord();
// The corrected table, tested again against the simulation: cell A's steps in the new session.
// The screen compares them with the table before the write, so they must say what they said before
// the write, and what the car's truth (against that table) says.
const aBefore = compared.filter(c => c.rpm === CELLS[0].rpm && c.ro === CELLS[0].ro && c.cam === CELLS[0].cam);
ran.A3 = await added(() => runCell(CELLS[0]));
await page.rerender();
const afterWrite = page.tabs.compared.filter(c => c.rpm === CELLS[0].rpm && c.ro === CELLS[0].ro && c.cam === CELLS[0].cam);
const aRows = afterWrite.map(c => ({ c, t: truthPct(CELLS[0], displayToDegKw(c.cam, c.angle_display), c.rpm, c.ro), was: aBefore.find(b => b.angle_display === c.angle_display) }));
// As in 5.1: a run the lean stop ended leaves its last step without a ratio (the stop came before the
// integrator settled). The broad car's +12° does that on the new table as it did on the old one.
const cut7 = !!ran.A3.after?.stopReason && ran.A3.after.stopReason !== 'operator';
if (cut7) note('7.5', `安全の止めが働いた：${ran.A3.after.message}`);
check('7.5', '補正した表でセル A をもう一度試す：実証テストは書く前の表と比べ、車の本当の値に合う（±1.5 ポイント）。安全の止めで終わったランの最後の段だけは、比が出なくてよい',
    aRows.some(r => r.c.meanPct !== null) && aRows.every((r, i) => (r.c.meanPct !== null ? Math.abs(r.c.meanPct - r.t) <= 1.5 : cut7 && i === aRows.length - 1)),
    aRows.map(r => `${r.c.angle_display}：${r.c.meanPct === null ? '比なし' : r1(r.c.meanPct)} %（本当 ${r1(r.t)}、書く前 ${r.was?.meanPct === null || !r.was ? '—' : r1(r.was.meanPct)}）${r.c.verdict}`).join('／'));
check('7.6', '…判定も書く前と同じ（書く前は安全の止めで測れなかった段は、今回の判定が車の本当の値から言える判定と同じ）',
    aRows.every(r => r.was && (r.was.verdict === r.c.verdict || (r.was.verdict === 'noMeasurement' && [-0.5, 0, 0.5].some(d => verdictOf(r.t + d, r.c.expected.min_pct, r.c.expected.max_pct) === r.c.verdict)))),
    aRows.map(r => `${r.was?.verdict}→${r.c.verdict}`).join('、'));
const sum7 = await voice.call('tuner_vanos_summary');
const screen7 = scoreSteps(page.tabs.testFill, page.tabs.stepsVsSim()).filter(r => r.models.length).length;
check('7.7', 'AI（声）の採点も、画面と同じ数のセルを、書く前の表と比べて言う', (sum7.cells ?? []).filter(c => c.grades?.length).length === screen7 && screen7 > 0, `AI ${(sum7.cells ?? []).filter(c => c.grades?.length).length}、画面 ${screen7}。「${sum7.line}」`);
await dr.ramp({ rpm: 900, ro: 2 }, 1, 4); await dr.park(3);
page.stopRecord();

// A second write, in this session, on the table the car holds now: cell D, compared twice here.
page.startRecord();
ran.D2 = await added(() => runCell(CELLS.find(x => x.id === 'D')));
ran.D3 = await added(() => runCell(CELLS.find(x => x.id === 'D')));
page.stopRecord();
await page.rerender();
const offers7 = page.offers().filter(o => o.step.rpm !== null && Math.abs(o.step.rpm - 2700) < 150 && Math.abs(o.step.ro - 20) < 3);
const d2 = offers7.filter(o => o.gate.ok).reduce((a, b) => (!a || b.step.intake > a.step.intake ? b : a), null);
check('7.8', '新しい表の上でセル D を二回比べると、その段が決まりを通る', !!d2,
    offers7.map(o => `吸気 ${o.step.intake ?? 'マップ'}°：${o.gate.ok ? `書ける（${o.gate.runs} 回、比 ${o.gate.ratio.toFixed(3)}）` : `書けない：${o.gate.why}`}`).join('／') || 'この表の上の段が無い');
let wr2 = null;
if (d2) {
    page.add(d2.step); await page.rerender();
    page.change.setArmed(true); await page.rerender();
    wr2 = await page.write();
}
check('7.9', '二度目の書き込みも、同じ照合を通って焼かれ、「一つ前」が二件になる', !!wr2 && wr2.written && wr2.check?.ok && wr2.readbackSame && page.change.history.length === 2 && tablesOf(car.image) !== afterW1,
    wr2 ? `照合 ${wr2.check?.ok}、読み返し ${wr2.readbackSame}、一つ前 ${page.change.history.length} 件` : '書いていない');
const afterW2 = tablesOf(car.image);
await page.next();

// ── 8  back ───────────────────────────────────────────────────────────────────────────────────────
section('8 戻す（一つ前・試験の前、同じ組み立てと照合で）');
// Q10: a corrected BIN — another table changed by a write that did not carry VANOS.
const corrected = car.readback(); corrected[0x4100] ^= 0x5A;
car.flash(corrected); page.carImage = corrected.buffer.slice(0); await page.rerender();
const why = page.change.planRestore('previous'); await page.rerender();
check('8.1', '「一つ前」（二度目の書き込みの前）に戻す計画が作れ、変えるセルを名指す', why === null && !!page.change.plan && page.change.plan.cells.length > 0, why ?? `${page.change.plan.cells.length} セル${page.change.restoreNote ? `。${page.change.restoreNote}` : ''}`);
page.change.setArmed(true); await page.rerender();
const back = await page.write();
check('8.2', '戻す書き込みも、同じ照合を通って焼かれる', back.written && back.check?.ok && back.readbackSame, `照合 ${back.check?.ok}`);
check('8.3', '三つの表が、一度目の書き込みのあと（二度目の前）とバイト単位で同じ', tablesOf(car.image) === afterW1 && afterW1 !== afterW2, '');
check('8.4', 'ほかの表で直したバイトは残る（戻すのは三つの表だけ）', car.image[0x4100] === corrected[0x4100], `0x4100：${car.image[0x4100].toString(16)}`);
await page.next();
const why2 = page.change.planRestore('beforeTest'); await page.rerender();
check('8.5', '「試験の前」に戻す計画が作れ、まだ違っているセルを名指す', why2 === null && !!page.change.plan && page.change.plan.cells.length > 0 && page.change.armable, why2 ?? `${page.change.plan?.cells.length} セル`);
page.change.setArmed(true); await page.rerender();
const back2 = await page.write();
check('8.6', '「試験の前」へ戻すと、三つの表が最初のセッションの BASE とバイト単位で同じになり、ほかの表で直したバイトは残る',
    back2.written && back2.check?.ok && back2.readbackSame && tablesOf(car.image) === tablesOf(BASE) && car.image[0x4100] === corrected[0x4100], `照合 ${back2.check?.ok}、読み返し ${back2.readbackSame}`);
{
    // Another car (another chain of sessions) in the same browser: none of this car's tables, and no idle check.
    const o = world({ sessionId: 'sim-other-car' });
    await clock.flush();
    check('8.7', '同じブラウザで別の車のセッションを開くと、この車の「試験の前」「一つ前」も、最初の確認の記録も出てこない',
        o.page.change.beforeTest === null && o.page.change.history.length === 0 && !o.page.cam.idlePassed && o.page.change.planRestore('beforeTest') !== null,
        `試験の前 ${o.page.change.beforeTest ? 'あり' : 'なし'}、一つ前 ${o.page.change.history.length} 件、最初の確認 ${o.page.cam.idlePassed ? '済み' : '無し'}`);
    for (const h of o.page.loops) clearInterval(h);
}

// ── 9  a car with no simulation file (D8) ─────────────────────────────────────────────────────────
section('9 シミュレーションのファイルが無い車（小さな段を手で決めて探る）');
{
    const w = world({ sessionId: 'sim-no-file' });
    const P = { rpm: 2400, ro: 20 };
    await idlePassed(w.page);
    w.page.startRecord(); await w.dr.park(4);
    const mapE = Math.round(vanosMapTarget(readVanosMap(BASE, 'exhaust'), P.rpm, P.ro));
    const step = (n, e) => ({ n, intake: null, exhaust: e, moveMaxRo: MOVE_MAX_RO, at: P });
    let o9 = await armOnScreen(w.page, { kind: 'drive', steps: [step(1, mapE - 9)] });
    check('9.1', 'シミュレーションが無いとき、マップから 9 度の段は構えられない（一度に 5 度まで）', o9.refusal === 'stepTooLarge', o9.message);
    o9 = await armOnScreen(w.page, { kind: 'drive', steps: [{ n: 1, intake: null, exhaust: mapE - 5, moveMaxRo: MOVE_MAX_RO }] });
    check('9.2', '試す回転数と RO の無い走行の計画は構えられない', o9.refusal === 'noPoint', o9.message);
    const plan9 = { kind: 'drive', steps: [step(1, mapE - 5), step(2, mapE - 10)] };
    const drive9 = async () => {
        await w.dr.park(3);
        const armed = await armOnScreen(w.page, plan9);
        await w.dr.away(P.rpm, P.ro, 3); await w.dr.hold(P.rpm, P.ro, 3, 12);
        const said = [];
        for (let n = 1; n <= plan9.steps.length; n++) {
            await w.dr.ramp({ rpm: P.rpm, ro: MOVE_MAX_RO - 4 }, 3, 2);
            said.push(await w.voice.next());
            await w.dr.hold(P.rpm, MOVE_MAX_RO - 4, 3, 3);
            await w.dr.ramp({ rpm: P.rpm, ro: P.ro }, 3, 2); await w.dr.hold(P.rpm, P.ro, 3, 14);
        }
        const stop = await w.voice.stop();
        await w.dr.hold(P.rpm, P.ro, 3, 8);
        await w.dr.ramp({ rpm: 900, ro: 2 }, 1, 4); await w.dr.park(3);
        return { armed, said, stop };
    };
    const r9a = await drive9(), r9b = await drive9();
    w.page.stopRecord();
    await w.page.rerender();
    check('9.3', '5 度ずつの二段の計画は構えられ、声の「次へ」で進み、「止めて」でマップへ戻る（二回）',
        [r9a, r9b].every(r => r.armed.ok && r.said.every(x => x.out.sent === true) && r.stop.backOnTheMap === true), [r9a, r9b].map(r => `構え ${r.armed.ok}、段 ${r.said.map(x => x.step).join('→')}、戻り ${r.stop.backOnTheMap}`).join('／'));
    const res9 = w.page.cam.stepResults();
    const k9 = TRUTH.k(P.rpm, P.ro).kE;
    const err9 = res9.filter(h => h.ratio !== null).map(h => (h.ratio - 1) * 100 - 100 * k9 * (h.exhaust - vanosMapTarget(readVanosMap(BASE, 'exhaust'), h.rpm, h.ro)));
    check('9.4', '四つの段すべてで比が出て、車の本当の値に合う（±1.5 ポイント）', res9.length === 4 && err9.length === 4 && Math.max(...err9.map(Math.abs)) <= 1.5,
        res9.map(h => `排気 ${h.exhaust}°：${h.ratio === null ? `比なし「${h.missing}」` : pc((h.ratio - 1) * 100)}（本当 ${pc(100 * k9 * (h.exhaust - mapE))}）`).join('、'));
    const off9 = w.page.offers();
    const ok9 = off9.filter(o => o.gate.ok);
    check('9.5', 'シミュレーションが無くても、二回の結果がそろった段は決まりを通る（車が測った比そのもので書く）', ok9.length > 0 && w.page.gateSim() === null,
        off9.map(o => `排気 ${o.step.exhaust}°：${o.gate.ok ? `書ける（${o.gate.runs} 回、比 ${o.gate.ratio.toFixed(3)}）` : `書けない：${o.gate.why}`}`).join('／'));
    if (ok9.length) {
        const far = ok9.reduce((a, b) => (b.step.exhaust < a.step.exhaust ? b : a));
        w.page.add(far.step); await w.page.rerender();
        w.page.change.setArmed(true); await w.page.rerender();
        const wr9 = await w.page.write();
        const cellE = w.page.change.history[0] ? readVanosMap(w.car.image, 'exhaust') : null;
        check('9.6', 'その段を計画に入れ、照合を通って書き込める。排気のマップのそのセルが試した角度になる',
            wr9.written && wr9.check?.ok && wr9.readbackSame && !!cellE && Math.abs(vanosMapTarget(cellE, P.rpm, P.ro) - far.step.exhaust) < Math.abs(mapE - far.step.exhaust),
            `照合 ${wr9.check?.ok}、読み返し ${wr9.readbackSame}、書いたあとのマップ ${cellE ? r1(vanosMapTarget(cellE, P.rpm, P.ro)) : '—'}°（試した角度 ${far.step.exhaust}°、書く前 ${mapE}°）`);
    }
    for (const h of w.page.loops) clearInterval(h);
}

// ── the end ──────────────────────────────────────────────────────────────────────────────────────
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length} / ${results.length} ok`);
if (reportPath) {
    writeFileSync(reportPath, JSON.stringify({
        at: new Date().toISOString(), simulatedMinutes: Math.round(clock.now / 60000), truth: TRUTH.width, results, notes,
        voice: voice.log.map(l => ({ t: Math.round(l.t / 100) / 10, tool: l.tool, args: l.args, said: l.out?.said ?? l.out?.line ?? l.out?.summary ?? null, err: l.err })),
        marks: page.marks.slice(0, 200),
    }, null, 2));
}
process.exit(failed.length ? 1 : 0);
