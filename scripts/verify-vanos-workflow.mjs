/**
 * verify:vanos-workflow — the VANOS work of Motion design 0.13, run end to end on a simulated car.
 *
 * Not a unit test. One campaign, in the order the design draws it, with the page's own code doing
 * the work: the cam controller and its host (useCamTest), the results read by visits, the comparison
 * with the simulation file and the grades (useVanosTabs), the change plan and its restore targets
 * (useVanosChange), the build and the check before the device, and the assistant's tools
 * (bridgeHandlers → tuner_vanos_*). Around it: a car that is driven with a pedal, a gear and a brake
 * and whose λ integrators answer the cams (car.mjs), a driver with a foot that wobbles, a voice
 * assistant with the relay's delay (people.mjs), and a virtual clock (clock.mjs).
 *
 * Nobody here holds an opening or an engine speed (the owner, 2026-12-22: 「RO を固定するの不可能
 * だよ」). Part load is driven as passes: a steady foot through a range of engine speed, again and
 * again, while the app follows a copy of the car's map; a place's result is read from the separate
 * times the car came through it.
 *
 *   1  driving first: the simulated drive against the July 2026 drives; two recorded runs → the three
 *      tiers, today's checks (passes counted, full load by gear), a run left out by voice
 *   2  the first idle test, parked: ① moved ② how long back ③ which rung ④ the cable pulled; a car
 *      that lets go slowly does not go to the road
 *   3  on the road, by voice: the first road run (the app follows the car's own map), then one plan
 *      per cam — reference, the changed angles 5 degrees at a time, reference — and full load last
 *   4  what went wrong on purpose: a repeated and a misheard 「次へ」, the foot moving, samples that
 *      stop, a missing bank, a cam that does not follow, a refusal, an exception, lean, the link lost
 *      (and found again), the record stopped, the tab closed, a hold that does not release, the
 *      exhaust too hot, the ignition pulled back, the DME letting go by itself
 *   5  the readings against the car's truth; the comparison and the grades, on the screen and by voice
 *   6  the change: what the write rule lets in (three visits each side, both banks, the simulation's
 *      verdict; no full-load acceleration, no typed ratio), the check before the device, the write
 *      and the read-back
 *   7  key off and on; the next session on the written image: the same road, the plan again, a
 *      second write
 *   8  back: "one before" and "before the test", through the same build and check; another car sees
 *      none of this car's tables
 *   9  a car with no simulation file (D8): the limits; the part-load test in the pass form is not
 *      built for it yet
 *
 * The exit code is 1 when a check failed.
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
const { driveStats, fromRecord, readLogs, JULY_2026 } = await import('./vanos-sim/drive-stats.mjs');
const { scoreSteps, BETWEEN_WORDS } = await import('../src/lib/vanos/score.ts');
const { compareTest, followPlanFor } = await import('../src/lib/vanos/estimateV2.ts');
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
const pc = (v) => `${v > 0 ? '+' : ''}${r1(v)}`;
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
/** A car whose first idle test was passed earlier, letting go of a hold in 0.6 s (what VanosCamTest's save button writes). */
async function idlePassed(page) {
    page.cam.saveIdleTest({ at: new Date().toISOString(), moved: true, returnSeconds: 1, rungSeconds: 0.6, releasedBy: 'diagnosticEnded', unplugReleases: true });
    await clock.flush(); await page.rerender();
}
/** A car whose first road run was passed earlier: the record useCamTest keeps per car, written before the page opens. */
function followPassedEarlier(sessionId) {
    const all = JSON.parse(localStorage.getItem('tuner.vanos.followCheck.v1') ?? '{}');
    all[sessionId] = { at: '2026-12-22T00:00:00.000Z', engagements: 6, letGoes: 6, worstReturnSeconds: 0.9, trackedShare: 0.9, periodSeconds: 0.43, passed: true, why: null };
    localStorage.setItem('tuner.vanos.followCheck.v1', JSON.stringify(all));
}

/** How this driver accelerates on the usual road: the foot's positions (PWG, 0 – 117.5). Nothing aims
 *  at a cell; which places the car comes through follows from these and from the car (car.mjs). */
const CALM = [62, 66, 70];
const HABITS = [64, 68, 72, 74, 78];
const FIRM = 82;
async function passes(w, feet, { gear = 4, from = 2200, to = 3750 } = {}) { for (const f of feet) await w.dr.pass(gear, from, to, f); }

const W = world();
const { car, page, dr, voice } = W;
await withEstimate(page);

// ── 0  the simulation file on the session ─────────────────────────────────────────────────────────
section('0 準備：シミュレーションのファイル');
check('0.1', 'セッションのノートのシミュレーション（第 5 版）を VANOS のタブが読む', !!page.tabs.sim && page.tabs.sim.estimate.identity.version === 5, page.tabs.sim ? `第 ${page.tabs.sim.estimate.identity.version} 版` : 'なし');
check('0.2', 'ファイルの二つの VANOS マップが、開いている BIN と同じ', page.tabs.matches === true, String(page.tabs.matches));
check('0.3', '試験のセルが十一並ぶ（吸気の部分負荷 8、排気の部分負荷 2、吸気の全開 1）', page.tabs.sim?.estimate.test.cells.length === 11, page.tabs.sim?.estimate.test.cells.map(c => `${c.rpm}/${c.ro} ${c.cam}`).join(', '));
check('0.4', 'AI の道具に、計画をセットする・角度を選ぶ・書き込む道具が無い',
    !TOOL_NAMES.some(n => /vanos/.test(n) && /arm|write|flash|angle|plan/.test(n)) && TOOL_NAMES.filter(n => /vanos/.test(n)).length === 5,
    TOOL_NAMES.filter(n => /vanos/.test(n)).join(', '));

const idOf = (o) => CELLS.find(x => x.rpm === o.cell.rpm && x.ro === o.cell.ro && x.cam === o.cell.cam)?.id;
const cellOf = (id) => CELLS.find(x => x.id === id);
const whyNot = (o) => (o.today.offered ? '計画にできる' : `計画にできない（${o.today.why}${o.today.proposedGear ? `、${o.today.proposedGear} 速で通る提案` : ''}）`);
check('0.5', 'いつもの道を走って記録する前は、どのセルも計画にできない（画面の PLAN は何も渡さない）',
    page.tabs.order.length === 11 && page.tabs.order.every(o => !o.today.offered && o.today.why === 'noBaseline') && page.tabs.takePlan(0) === false && page.tabs.draft === null,
    page.tabs.order.map(o => `${idOf(o)}：${whyNot(o)}`).join('、'));

// ── 1  driving first ──────────────────────────────────────────────────────────────────────────────
section('1 先に走ってもらう：模擬の運転と実走ログ、記録、三つの数え方、今回できる検証');
/** The usual road on a calm day: gentle accelerations with a steady foot in 4th and 3rd, the pedal
 *  on the floor twice, a stretch at a kept speed, a stop. */
async function campaignDrive(variant) {
    page.startRecord();
    await dr.park(20);
    for (let k = 0; k < 4; k++) await passes(W, CALM);
    await dr.pass(3, 2300, 3600, 66); await dr.pass(3, 2300, 3600, 70);
    // As on the road in July: most of what is driven with some load is in 2nd and 3rd, at any pedal.
    for (const foot of [50, 70, 90]) { await dr.pass(2, 1800, 3500, foot); await dr.pass(3, 2000, 3400, foot); }
    await dr.floor(3, 2600, 4300); await dr.floor(4, 2600, 4200);
    if (variant === 2) await dr.park(30);                    // traffic: a long stop
    await dr.pass(4, 2200, 3000, 60); await dr.cruise(70, 20);
    await dr.park(5);
    page.stopRecord();
}
await campaignDrive(1);
await campaignDrive(2);
check('1.1', '二つのランが保存された', page.runs.length === 2, page.runs.map(r => r.length).join(' + ') + ' サンプル');
const simDrive = driveStats(page.runs.map(fromRecord));
const realNow = process.env.VANOS_DRIVE_LOGS ? readLogs(process.env.VANOS_DRIVE_LOGS) : null;
const realDrive = realNow ? driveStats(realNow) : JULY_2026;
const report = { drive: { usualRoadSimulated: simDrive, realDrives: realDrive, realDrivesFrom: realNow ? 'logs read now' : 'July 2026 logs (numbers kept in drive-stats.mjs)', test: null } };
{
    const within = (a, b, f) => a !== null && b !== null && a >= b / f && a <= b * f;
    const both = (k, unit = '') => `模擬 ${simDrive[k]}${unit}・実走 ${realDrive[k]}${unit}`;
    check('1.0a', '模擬の運転は、開度（RO）を保たない：回転数 ±150 rpm・RO ±2 の中に居続けた一番長い時間が 5 秒より短い（前の形は、一つの所に 15〜20 秒とどまることを求めていた）',
        simDrive.longestStayS < 5, both('longestStayS', ' 秒') + '。模擬の方が長いのは、穏やかに踏んだ 4 速の加速が実走より遅く、300 rpm の範囲を通るのに時間がかかるため');
    check('1.0b', '模擬でも実走でも、ペダル一定で回転数が上がると RO も上がる（上がった区間の割合が 8 割以上。1,000 rpm あたりの上がり方は実走の半分〜2 倍）',
        simDrive.roRisesShare >= 0.8 && realDrive.roRisesShare >= 0.8 && within(simDrive.roPer1000RpmP50, realDrive.roPer1000RpmP50, 2),
        `${both('roRisesShare')}、1,000 rpm あたり ${both('roPer1000RpmP50', ' RO')}`);
    check('1.0c', 'サンプルの間隔と、ペダルが一定の間の足の揺れが、実走ログに近い（間隔は ±0.05 秒、揺れは半分〜2 倍）',
        Math.abs(simDrive.periodS - realDrive.periodS) <= 0.05 && within(simDrive.footSdP50, realDrive.footSdP50, 2), `間隔 ${both('periodS', ' 秒')}、足の揺れ ${both('footSdP50')}`);
    check('1.0d', 'ペダル一定の加速の速さ（1 秒に何 rpm 上がるか）が、3 速と 4 速で実走ログの半分〜2 倍',
        within(simDrive.rpmPerS[3], realDrive.rpmPerS[3], 2) && within(simDrive.rpmPerS[4], realDrive.rpmPerS[4], 2),
        `3 速：模擬 ${simDrive.rpmPerS[3]}・実走 ${realDrive.rpmPerS[3]}、4 速：模擬 ${simDrive.rpmPerS[4]}・実走 ${realDrive.rpmPerS[4]} rpm/秒`);
    const sf = (d, g) => (d.stillFoot?.[g] ? `${g} 速 ${d.stillFoot[g].pairs} 組：RO の動き 中央値 ${d.stillFoot[g].roStepP50}・5 より大きく動いた ${Math.round(d.stillFoot[g].roStepOver5 * 100)} %、車自身のカムの目標が 2 度以内 吸気 ${Math.round(d.stillFoot[g].intakeWithin2 * 100)} %・排気 ${Math.round(d.stillFoot[g].exhaustWithin2 * 100)} %` : `${g} 速：組が足りない`);
    const near = (g, k, tol) => simDrive.stillFoot?.[g] && realDrive.stillFoot?.[g] && Math.abs(simDrive.stillFoot[g][k] - realDrive.stillFoot[g][k]) <= tol;
    check('1.0e', '足を止めて踏んでいる間（部分ペダル）、1 サンプルの間に RO と、車自身のカムの目標がどれだけ動くかが、実走ログと同じくらい（RO が 5 より大きく動いた割合と、カムの目標が 2 度以内だった割合の差が、2 速と 3 速で 0.25 以内。実走は 21〜47 組しか無く、割合の誤差が ±0.1 ほどある）。アプリが 1 サンプルに 2 度までの指令で追従できるかを決める数字',
        [2, 3].every(g => near(g, 'intakeWithin2', 0.25) && near(g, 'exhaustWithin2', 0.25) && near(g, 'roStepOver5', 0.25)),
        `模擬 ${sf(simDrive, 2)}／${sf(simDrive, 3)}／${sf(simDrive, 4)}。実走 ${sf(realDrive, 2)}／${sf(realDrive, 3)}（実走の 4 速は 5 組しか無い）`);
    note('1.0e', '試験で使う 4 速と 5 速の、ペダル一定の加速は、実走ログにほとんど無い。模擬の 4 速の数字は、2 速と 3 速で実走に近かった同じ車のモデルが出した予測で、実車ではまだ確かめていない。最初の走行（カム追従の確認）が、実車でこの数字を測る。');
    note('1.0', `実走の数字は ${realNow ? `VANOS_DRIVE_LOGS のログを読み直したもの` : '2026 年 7 月の 4 本のログから取っておいた数字（ログそのものはこのリポジトリに無い）'}。`
        + `実走は全サンプルの ${Math.round(realDrive.shareRoUnder2 * 100)} % が RO 2 未満（流しているか惰性）で、ペダル一定で加速した区間は ${realDrive.steadyStretches} 回、長さの中央値 ${realDrive.steadySecondsP50} 秒。`
        + `模擬の「いつもの道」は、ペダル一定で広い回転数の範囲を加速する走り方を多く含む（RO 2 未満 ${Math.round(simDrive.shareRoUnder2 * 100)} %、同じ区間 ${simDrive.steadyStretches} 回、中央値 ${simDrive.steadySecondsP50} 秒）。`);
}

// The screen (VanosBaseline): the runs counted, crossed with the simulation's cells, the list handed to the tabs.
const { baseline, today: screenToday } = await page.readBaseline();
check('1.2', '三つの数え方が入れ子（通った ≥ VE に使える ≥ モデルに使える）、セルごとに', baseline.cells.every(c => c.samples >= c.usable && c.usable >= c.model) && baseline.passed >= baseline.veUsable && baseline.veUsable >= baseline.model,
    `通った ${baseline.passed}、VE ${baseline.veUsable}、モデル ${baseline.model}`);
const reasons = Object.entries(baseline.reasons).filter(([, n]) => n > 0).map(([r, n]) => `${r} ${n}`).join('、');
check('1.3', 'モデルに使えない理由が、理由ごとに数えられる', reasons.length > 0, reasons);
const cellName = (c) => `${c.rpm}/${c.ro}`;
const partToday = screenToday.possible.filter(p => p.cell.ro < 85);
check('1.4', '画面：部分負荷のセルは「アクセル一定で加速する方法」で数えられる（アクセル一定で通過した回数。セルに留まる方法は無い）。3,100 rpm・RO 30 と 2,700 rpm・RO 20 が、通過回数つきで「今回できる検証」に入る',
    partToday.length > 0 && partToday.every(p => p.form === 'pass' && p.visitsSeen >= 1) && ['3100/30', '2700/20'].every(k => partToday.some(p => cellName(p.cell) === k)),
    partToday.map(p => `${cellName(p.cell)}：${p.visitsSeen} 回`).join('、'));
const full = [...screenToday.possible, ...screenToday.notPossible].find(p => p.cell.ro >= 85);
check('1.5', '画面：全開の 3,700 rpm は全開の加速で扱われる（できる、または速すぎて一つ上のギアの提案）', !!full && (full.form === 'pull' || full.reason === 'pullsTooFast' || screenToday.proposals.length > 0),
    full ? (full.form ? `${full.form}、${full.gear} 速 ${Math.round(full.rpmPerS)} rpm/s` : `${full.reason}`) : 'なし');
{
    const o = page.tabs.order;
    const offered = o.filter(x => x.today.offered), not = o.filter(x => !x.today.offered);
    const e = o.find(x => idOf(x) === 'E'), c = o.find(x => idOf(x) === 'C');
    const n0 = page.tabs.draft;
    check('1.5b', '計画にできるのは「今回できる検証」のセルだけ。穏やかな加速しかしていないので 3,100 rpm・RO 45（E）は計画にできず、全開の加速が速すぎた C も計画にできない。理由（C は通るギアの提案つき）が出て、PLAN は何も渡さない',
        offered.length >= 3 && offered.every(x => x.cell.ro < 85) && !e.today.offered && ['notDriven', 'notSteady', 'noUsable'].includes(e.today.why)
        && !c.today.offered && c.today.why === 'pullsTooFast' && c.today.proposedGear > 4
        && page.tabs.takePlan(e.index) === false && page.tabs.takePlan(c.index) === false && page.tabs.draft === n0,
        o.map(x => `${idOf(x)}：${whyNot(x)}`).join('、'));
    void not;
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
section('2 停車中の最初の確認（① 受理して動く ② 戻るまでの秒 ③ どの方法で戻ったか ④ 抜いたとき）');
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
page.tabs.takePlan(driveA); await page.rerender();   // a part-load plan: the first road run
let out = await armOnScreen(page, page.tabs.draft.plan);
check('2.1', '最初の確認の前は、走行の計画をセットできない', out.refusal === 'idleTestFirst', out.message);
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
check('2.1b', 'シミュレーションの無いステップで、マップから 9 度動かす計画はセットできない（一度に 5 度まで）', out.refusal === 'stepTooLarge' && car.sent.length === 0, out.message);
out = await armOnScreen(page, { kind: 'idle', steps: [{ n: 1, intake: idleI, exhaust: null, moveMaxRo: 5 }, { n: 2, intake: idleI, exhaust: Math.round(here.exhaust) + 20, moveMaxRo: 5 }] });
check('2.1c', 'マップから 15 度より離れた角度のある計画はセットできない', out.refusal === 'outsideWindow' || out.refusal === 'stepTooLarge', out.message);
out = await armOnScreen(page, idlePlan);
check('2.2', 'アイドルの計画（吸気と排気を一緒に動かす）は停車中にセットできる', out.ok, out.message);
const sentBefore = car.sent.length;
out = await clock.until(page.cam.controller.next(1));
await dr.park(2);
const out2 = await clock.until(page.cam.controller.next(2));
check('2.3', '① 画面の「次へ」二回で、DME が受理して、まず吸気、次に排気のカムが指令の角度へ動く',
    out.ok && out2.ok && Math.abs(car.cam.intake - idleLast.intake) < 1.5 && Math.abs(car.cam.exhaust - idleLast.exhaust) < 1.5 && car.overridden('intake') && car.overridden('exhaust'),
    `吸気 指令 ${idleLast.intake}°・実際 ${r1(car.cam.intake)}°、排気 指令 ${idleLast.exhaust}°・実際 ${r1(car.cam.exhaust)}°、送った電文 ${car.sent.length - sentBefore}${out2.ok ? '' : `。ステップ 2：${out2.message}`}`);
await dr.park(5);
const stopAt = clock.now;
let st = await clock.until(page.cam.controller.stop('operator'));
const backTruth = car.events.find(e => e.t >= stopAt && /override dropped/.test(e.what));
check('2.4', '② ③ 止めると、記録が動いたままでも指令が解除され、マップへ戻ったことを確かめる', st.phase === 'stopped' && st.releasedBy !== null && st.releasedBy !== 'none' && !car.overridden('intake') && !car.overridden('exhaust'),
    `${st.releasedBy}、${r1(st.releasedAfterMs / 1000)} 秒（車の側：${backTruth?.what ?? '外れていない'}）`);
check('2.5', '③ 記録のポーリングが診断を保つ車では、キープアライブを止めるだけでは外れず、診断モードを終えて外れる', st.releasedBy === 'diagnosticEnded', st.releasedBy);
// ④ the cable pulled while held
const rearm = await armOnScreen(page, idlePlan);
await clock.until(page.cam.controller.next(1));
check('2.5b', '止めたあと、同じ計画をもう一度セットして進められる', rearm.ok && page.cam.controller.state.phase === 'holding', rearm.message);
const pullAt = clock.now;
page.linkLost();
await clock.advance(4000);
st = page.cam.controller.state;
const dropTruth = car.events.find(e => e.t >= pullAt && /override dropped/.test(e.what));
check('2.6', '④ ケーブルを抜くと、車は 2.5 秒ほどで指令を解除する（別の端末から見た事実）', !!dropTruth && !car.overridden('intake'), dropTruth ? `${r1((dropTruth.t - pullAt) / 1000)} 秒後に ${dropTruth.what}` : 'まだ指令中');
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
page.cam.saveIdleTest({ at: new Date().toISOString(), moved: page.cam.idleMoved, returnSeconds: ret?.releasedAfterMs == null ? null : ret.releasedAfterMs / 1000, rungSeconds: ret?.releasedRungMs == null ? null : ret.releasedRungMs / 1000, releasedBy: ret?.releasedBy ?? null, unplugReleases: true });
await clock.flush(); await page.rerender();
check('2.10', '保存すると、最初の確認が済んだことになる。解除できた方法（診断モードを終える）からカムがマップに戻るまでが 1.5 秒以内だったので、この車は走行の試験に進める',
    page.cam.controller.idleTestPassed && page.cam.quickRelease === 'diagnosticEnded' && page.cam.idleTest?.rungSeconds <= 1.5,
    `最初の確認 ${page.cam.controller.idleTestPassed ? '済み' : '無し'}、解除できた方法を使ってから戻るまで ${r1(page.cam.idleTest?.rungSeconds)} 秒、速く戻す方法 ${page.cam.quickRelease ?? '無し'}`);
{
    // A car whose cams come back slowly once the hold is let go (2 degrees a second here; the other
    // cars of this file 80): the hold ends at once, the cam is back on the map two seconds later.
    const w = world({ camRateDegS: 2, sessionId: 'sim-slow-release' });
    const est = await withEstimate(w.page);
    w.page.startRecord(); await w.dr.park(5);
    const h = w.page.cam.controller.mapHere();
    const a = Math.round(h.intake) - 5 >= 0 ? Math.round(h.intake) - 5 : Math.round(h.intake) + 5;
    await armOnScreen(w.page, { kind: 'idle', steps: [{ n: 1, intake: a, exhaust: null, moveMaxRo: 5 }] });
    await clock.until(w.page.cam.controller.next(1)); await w.dr.park(3);
    const st2 = await clock.until(w.page.cam.controller.stop('operator'));
    await w.dr.park(2);
    const ret2 = w.page.cam.idleReturn;
    w.page.cam.saveIdleTest({ at: new Date().toISOString(), moved: w.page.cam.idleMoved, returnSeconds: ret2?.releasedAfterMs == null ? null : ret2.releasedAfterMs / 1000, rungSeconds: ret2?.releasedRungMs == null ? null : ret2.releasedRungMs / 1000, releasedBy: ret2?.releasedBy ?? null, unplugReleases: true });
    await clock.flush(); await w.page.rerender();
    const plan = followPlanFor(est, 'intake', est.test.cells, { referenceOnly: true });
    const out2 = await armOnScreen(w.page, plan);
    check('2.11', '指令を解除してからカムがマップに戻るまでが 1.5 秒より長い車は、最初の確認は済んでも、走行の試験（部分負荷）をセットできない',
        !!st2.releasedBy && w.page.cam.controller.idleTestPassed && w.page.cam.quickRelease === null && out2.ok === false && out2.refusal === 'releaseSlow',
        `戻した方法 ${st2.releasedBy}、解除できた方法を使ってから戻るまで ${r1(w.page.cam.idleTest?.rungSeconds)} 秒。セットの結果：${out2.message}`);
    w.page.dispose();
}

// ── 3  on the road ────────────────────────────────────────────────────────────────────────────────
section('3 走行の試験（声の「次へ」と「止めて」。部分負荷はアクセル一定で加速する方法で一つのカムに一つの計画、全開は最後）');
const iOf = (w, id) => { const c = cellOf(id); return w.page.tabs.sim.estimate.test.cells.findIndex(x => x.rpm === c.rpm && x.ro === c.ro && x.cam === c.cam); };
/** What the controller said at each sample of a world (the hub's line of the screen, in numbers). */
function watch(w) {
    const ticks = [];
    const poll0 = w.page.poll.bind(w.page);
    w.page.poll = () => {
        poll0();
        if (!w.car.polling) return;
        const s = w.page.cam.controller.state;
        ticks.push({ t: clock.now, phase: s.phase, step: s.step, rpm: w.car.rpm, ro: w.car.ro, ist: { ...w.car.cam }, map: { intake: w.car.target('intake'), exhaust: w.car.target('exhaust') } });
    };
    return ticks;
}
const ticks = watch(W);
/** 5th gear from 2,000 rpm (67 km/h): the engine speed rises half as fast as in 4th. */
const LOW5 = { gear: 5, from: 2000, to: 3000 };
const HIGH5 = { gear: 5, from: 2000, to: 3700 };
/** What this driver does between two 「次へ」: the accelerations of the usual road, in 4th and in 5th. */
const roundBoth = async (w) => { await passes(w, [...HABITS, FIRM]); await passes(w, HABITS, HIGH5); return HABITS.length * 2 + 1; };
const roundCalm = async (w) => { await passes(w, CALM); return CALM.length; };
const roundLow5 = async (w) => { await passes(w, [70, 74, 78, FIRM, 84], LOW5); return 5; };
/**
 * One part-load plan (one cam): armed parked on the screen; then, stage by stage, the voice says
 * 「次へ」 and the driver does what they do on this road — accelerations with a steady foot through
 * the range, one after another — until the status says every place has its passes, or the driver has
 * had enough rounds. Finally 「止めて」.
 */
async function runFollow(w, id, { round = roundBoth, maxRounds = 2 } = {}) {
    const { page, dr, voice } = w;
    await dr.park(3);
    // The person presses PLAN on a cell the list offers (`id`, or the first one offered of a cam).
    const index = id === 'intake' || id === 'exhaust' ? page.tabs.order.find(o => o.today.offered && o.cell.cam === id && o.cell.ro < 85)?.index : iOf(w, id);
    if (index === undefined || !page.tabs.takePlan(index)) return { armed: { ok: false, message: '計画にできるセルが無い' }, plan: null, said: [], stages: [], telegrams: [], stop: {}, after: null, follow: null, leftOut: [] };
    await page.rerender();
    const plan = page.tabs.draft.plan;
    const leftOut = page.tabs.draft.leftOut ?? [];
    const sent0 = w.car.sent.length;
    const armed = await armOnScreen(page, plan);
    const said = [], stages = [];
    if (armed.ok) for (let n = 1; n <= plan.steps.length; n++) {
        const t0 = clock.now;
        const nx = await voice.next(); said.push(nx);
        if (nx.out.sent !== true) break;
        let prog = null, nPasses = 0, phase = null;
        for (let k = 0; k < maxRounds; k++) {
            nPasses += await round(w);
            const st = await voice.call('tuner_status');
            phase = st.vanos?.camTest?.phase;
            prog = st.vanos?.camTest?.follow ?? null;
            if (phase === 'stopped' || (prog && prog.places > 0 && prog.placesDone === prog.places)) break;
        }
        stages.push({ n, label: plan.steps[n - 1].label, passes: nPasses, minutes: (clock.now - t0) / 60000, placesDone: prog?.placesDone ?? null, places: prog?.places ?? null, stillShort: prog?.stillShort ?? [] });
        if (phase === 'stopped') break;
    }
    const follow = page.cam.controller.state.follow ? { ...page.cam.controller.state.follow } : null;
    const stop = await voice.stop();
    await dr.lift(2);
    const after = { ...page.cam.controller.state };
    await dr.park(3);
    return { plan, leftOut, armed, said, stop, after, stages, follow, telegrams: w.car.sent.slice(sent0) };
}
/**
 * A full-load cell (D9, D13: a fixed angle for the band, the pedal on the floor through it): two
 * accelerations on the map first, then at each step the voice says 「次へ」 off the pedal, the cam
 * goes there, and the driver floors it through the band `pulls` times.
 */
async function runPull(w, id, { gear, from, to, pulls = 2 } = {}) {
    const { page, dr, voice } = w;
    await dr.park(3);
    page.tabs.takePlan(iOf(w, id)); await page.rerender();
    const plan = page.tabs.draft.plan;
    const sent0 = w.car.sent.length, n0 = page.cam.stepResults().length;
    const armed = await armOnScreen(page, plan);
    const said = [];
    if (armed.ok) {
        for (let k = 0; k < 2; k++) await dr.floor(gear, from, to);
        for (let n = 1; n <= plan.steps.length; n++) {
            said.push(await voice.next());
            await dr.lift(3);                                   // the cam arrives, off the pedal
            for (let k = 0; k < pulls; k++) await dr.floor(gear, from, to);
        }
    }
    const stop = await voice.stop();
    await dr.lift(2);
    const after = { ...page.cam.controller.state };
    await dr.park(3);
    return { plan, armed, said, stop, after, telegrams: w.car.sent.slice(sent0), results: page.cam.stepResults().slice(n0) };
}
const backConfirmed = (r) => r.stop.backOnTheMap === true || (r.after?.phase === 'stopped' && !!r.after.releasedBy && r.after.releasedBy !== 'none');
const RUNG_WORDS = { keepAliveStopped: 'キープアライブを止めて戻った', diagnosticEnded: '診断モードを終えて戻った', none: '止めたとき指令は出ていなかった（カムはマップのまま）' };
const howStopped = (r) => (r.after?.stopReason && r.after.stopReason !== 'operator' ? `ひとりでに止まった（${r.after.stopReason}）：${r.after.message}` : `「止めて」：${RUNG_WORDS[r.stop.releasedBy ?? r.after?.releasedBy] ?? r.stop.phase}`);
const stageLine = (r) => r.stages.map(s => `${s.label}：${s.passes} 本・${r1(s.minutes)} 分で ${s.placesDone ?? '—'}／${s.places ?? '—'} か所`).join('、');
/** Telegrams that follow one another (one a sample) never differ by more than 2 degrees. */
const biggestStep = (tg) => tg.reduce((m, s, i) => (i && tg[i - 1].cam === s.cam && s.t - tg[i - 1].t <= 700 ? Math.max(m, Math.abs(s.angle - tg[i - 1].angle)) : m), 0);
const ran = {};
const sim = page.tabs.sim.estimate;

if (page.recording) page.stopRecord();
page.startRecord();
await dr.park(3);
{
    // A plan with changed angles, before the app has ever followed this car's map on the road.
    const offered = page.tabs.order.filter(o => o.today.offered).map(o => o.cell);
    const early = await armOnScreen(page, followPlanFor(sim, 'intake', offered));
    check('3.0', '角度を変える計画は、「カム追従の確認」の走行を済ませる前にはセットできない', early.ok === false && early.refusal === 'followCheckFirst', early.message);
}
// The first road run: the screen hands over the same range with no angle changed.
ran.first = await runFollow(W, 'A', { round: roundCalm, maxRounds: 4 });
await page.rerender();
{
    const r = ran.first, fc = page.cam.followCheck;
    const off = ticks.filter(x => x.phase === 'following').map(x => Math.abs(x.ist.intake - x.map.intake));
    check('3.1', '最初の走行で画面が渡す計画は「カム追従の確認」だけ（ステップは一つ、どのセルの角度も変えない）。セットして、声の「次へ」で始まり、「止めて」でマップへ戻る',
        r.plan.steps.length === 1 && (r.plan.steps[0].stage ?? 0) === 0 && r.armed.ok && r.said[0]?.out.sent === true && backConfirmed(r),
        `ステップ：${r.plan.steps.map(s => s.label).join('、')}。範囲 ${r.plan.follow.box.rpmMin}〜${r.plan.follow.box.rpmMax} rpm・RO ${r1(r.plan.follow.box.roMin)}〜${r1(r.plan.follow.box.roMax)}。${howStopped(r)}`);
    check('3.1b', 'カム追従の確認が合格する：追従の開始が 3 回以上、指令を解除してマップに戻るのを確かめたのが 3 回以上、いちばん遅い戻りが 1.5 秒以内、安全の止めなし',
        !!fc && fc.passed === true && fc.engagements >= 3 && fc.letGoes >= 3 && fc.worstReturnSeconds !== null && fc.worstReturnSeconds <= 1.5 && page.cam.followChecked,
        fc ? `追従の開始 ${fc.engagements} 回、戻りを確かめた ${fc.letGoes} 回、いちばん遅い戻り ${r1(fc.worstReturnSeconds)} 秒、指令の角度にカムが付いていた割合 ${Math.round(fc.trackedShare * 100)} %、サンプルの間隔 ${fc.periodSeconds} 秒${fc.why ? `。${fc.why}` : ''}` : '記録なし');
    const sorted = off.slice().sort((a, b) => a - b);
    check('3.1c', '追従させている間、カムは車のマップの角度から 8 度より離れない（カムを車のマップに追従させるだけの走行。試験用マップの角度から 6 度離れたら指令を解除する決まりと、一度の指令の 2 度）',
        off.length > 0 && sorted.at(-1) <= 8,
        `追従させていたサンプル ${off.length}、マップとの差：中央値 ${r1(sorted[off.length >> 1])} 度、9 割が ${r1(sorted[Math.floor(off.length * 0.9)])} 度以内、最大 ${r1(sorted.at(-1))} 度`);
    check('3.1d', '踏み始めや踏み終わりで範囲を出入りするたびに、アプリは指令を解除する（止めではない）。計画はセットしたままで、次の加速でまた追従する', r.follow.letGoes >= 3 && r.after.stopReason === 'operator',
        `指令を解除した回数 ${r.follow.letGoes}、止めた理由 ${r.after.stopReason}`);
}
// The usual road once more, the driver's own way: some firmer accelerations, and the pedal on the
// floor in the gear the screen proposed. The list is made anew (§3.4: each time the record grows).
const cellC = cellOf('C');
{
    const pr = page.tabs.order.find(o => idOf(o) === 'C').today;
    ran.gearC = pr.proposedGear;
    page.stopRecord(); page.startRecord();
    await dr.park(3);
    for (let k = 0; k < 2; k++) await passes(W, [...HABITS, FIRM]);
    for (let k = 0; k < 2; k++) { await passes(W, HABITS, HIGH5); await roundLow5(W); }   // the open road in 5th
    for (let k = 0; k < 2; k++) await dr.floor(pr.proposedGear, 3000, 4150);
    await dr.park(3);
    page.stopRecord();
    await page.readBaseline();
    const o = page.tabs.order;
    const c = o.find(x => idOf(x) === 'C');
    check('3.2', '別の日のいつもの道を記録すると（4 速のいつもの加速と強めの加速、5 速でのゆっくりした加速、提案のギアでの全開）、一覧が作り直される。排気のセルと全開の C も計画にできるようになり、並びは部分負荷が先、全開の C が最後',
        o.some(x => x.cell.cam === 'exhaust' && x.today.offered) && c.today.offered && c.today.form === 'pull' && idOf(o.filter(x => x.today.offered).at(-1)) === 'C',
        o.map(x => `${idOf(x)}（RO ${x.cell.ro}）：${whyNot(x)}`).join(' → ') + `。全開は ${pr.proposedGear} 速（${Math.round(dr.kmhAt(pr.proposedGear, 3400))}〜${Math.round(dr.kmhAt(pr.proposedGear, 4000))} km/h）`);
    page.startRecord();
    await dr.park(3);
    page.tabs.takePlan(iOf(W, 'C')); await page.rerender();
    const early = await armOnScreen(page, page.tabs.draft.plan);
    check('3.3', '順番は部分負荷が先：全開のセル C を、同じ回転数の範囲の部分負荷で吸気を比べる前にセットしようとすると、アプリは断る', early.ok === false && early.refusal === 'partLoadFirst', early.message);
}
ran.I = await runFollow(W, 'A');
await page.rerender();
ran.I.heldAfter = page.cam.stepResults().filter(h => h.pass).map(h => ({ key: `${h.pass.cam} ${h.pass.cell.rpm}/${h.pass.cell.ro} ${h[h.pass.cam]}°`, ratio: h.ratio }));
{
    const r = ran.I, f = r.plan.follow;
    const fileAngles = (c) => { const out = []; let seen = false; for (const st of c.steps) { if (st.role === 'reference') { if (seen) break; continue; } seen = true; out.push(displayToDegKw(c.cam, st.angle_display)); } return out; };
    const same = f.cells.every(pc_ => { const c = sim.test.cells.find(x => x.rpm === pc_.rpm && x.ro === pc_.ro && x.cam === f.cam); return !!c && JSON.stringify(pc_.angles.slice(1)) === JSON.stringify(fileAngles(c)); });
    const h = f.cells.find(c => c.rpm === 3500 && c.ro === 30);
    check('3.4', '吸気の計画は一つ：今回できる吸気の部分負荷のセルが全部入り、ステップは「基準、変えた角度（5 度ずつ）、基準に戻す」。各セルの角度はファイルのステップそのまま（アプリが作った角度は無い）',
        r.armed.ok && f.cam === 'intake' && f.cells.length >= 4 && same && r.plan.steps[0].stage === 0 && r.plan.steps.at(-1).stage === 0 && r.leftOut.length === 0,
        `セル ${f.cells.map(c => `${c.rpm}/${c.ro}：${c.angles.map(a => r1(a)).join('→')}°`).join('、')}。ステップ：${r.plan.steps.map(s => s.label).join(' → ')}${r.leftOut.length ? `。外したステップ：${r.leftOut.join('／')}` : ''}`);
    check('3.4b', '車のマップからちょうど 15 度のステップを持つセル（3,500 rpm・RO 30。BIN の軸が 29.9988 で、マップの角度は 14.9994 度）も、計画に入ってセットできる',
        !!h && Math.abs(h.angles.at(-1) - h.car - 15) < 0.01 && r.armed.ok, h ? `車のマップ ${h.car.toFixed(4)}°、最後のステップ ${h.angles.at(-1)}°（差 ${(h.angles.at(-1) - h.car).toFixed(4)} 度）。セットの結果：${r.armed.message}` : 'セルが計画に無い');
    check('3.5', '吸気の計画：声の「次へ」で全ステップを進み、「止めて」でマップへ戻る。運転手は一度も開度を保たず、いつもの加速を繰り返すだけ',
        r.said.length === r.plan.steps.length && r.said.every(s => s.out.sent === true) && backConfirmed(r), `ステップ ${r.said.map(s => s.step).join('→')}、${howStopped(r)}`);
    check('3.5b', 'ステップごとに、AI は「3 回通った所が何か所で、どこが足りないか」を言える（回転数や開度を保てとは言わない）',
        r.stages.length === r.plan.steps.length && r.stages.every(s => s.places !== null && s.placesDone !== null), stageLine(r));
    note('3.5', `吸気の計画にかかった時間：${r1(r.stages.reduce((a, s) => a + s.minutes, 0))} 分、加速 ${r.stages.reduce((a, s) => a + s.passes, 0)} 本。ステップごとに足りないまま進んだ所：`
        + (r.stages.filter(s => s.stillShort.length).map(s => `${s.label}：${s.stillShort.map(x => `${x.rpm}/${x.ro}（${x.passes} 回）`).join('、')}`).join('／') || 'なし'));
    if (r.after?.stopReason && r.after.stopReason !== 'operator') note('3.5', `安全の止めが働いた：${r.after.message}`);
}
check('3.6', '部分負荷を比べ終えると、同じ回転数の範囲の全開（セル C の吸気）をセットできるようになる。排気はその近くで比べていないので、まだ',
    page.cam.partLoadCompared('intake', cellC.rpm) === true && page.cam.partLoadCompared('exhaust', cellC.rpm) === false, `吸気 ${page.cam.partLoadCompared('intake', cellC.rpm)}、排気 ${page.cam.partLoadCompared('exhaust', cellC.rpm)}`);
ran.X = await runFollow(W, 'exhaust', { round: roundLow5, maxRounds: 3 });
await page.rerender();
check('3.7', '排気の計画（別のカムは別の計画）：声の「次へ」で全ステップを進み、「止めて」でマップへ戻る',
    ran.X.armed.ok && ran.X.plan?.follow.cam === 'exhaust' && ran.X.said.length === ran.X.plan.steps.length && ran.X.said.every(s => s.out.sent === true) && backConfirmed(ran.X),
    `セル ${(ran.X.plan?.follow.cells ?? []).map(c => `${c.rpm}/${c.ro}：${c.angles.map(a => r1(a)).join('→')}°`).join('、')}。${stageLine(ran.X)}。${howStopped(ran.X)}`);
if (ran.X.after?.stopReason && ran.X.after.stopReason !== 'operator') note('3.7', `安全の止めが働いた：${ran.X.after.message}`);
ran.C = await runPull(W, 'C', { gear: ran.gearC, from: 3000, to: 4150 });
check('3.8', `全開のセル C（3,700 rpm）：角度はその回転数の範囲で一つに決め、ペダルを離している間に動かし、${ran.gearC} 速で床まで踏んで通る。声の「次へ」で全ステップを進み、「止めて」でマップへ戻る`,
    ran.C.armed.ok && ran.C.said.every(s => s.out.sent === true) && backConfirmed(ran.C), `ステップ ${ran.C.said.map(s => s.step).join('→')}、${howStopped(ran.C)}`);
page.stopRecord();
{
    const all = [ran.first, ran.I, ran.X, ran.C];
    const outside = car.sent.filter(s => !(s.cam === 'intake' ? s.angle >= 0 && s.angle <= 60 : s.angle >= 0 && s.angle <= 45));
    check('3.9', '車に届いた VANOS の電文は全部、マップに書ける範囲（吸気 0〜60、排気 0〜45 °KW）の 1 度きざみ', outside.length === 0 && car.sent.every(s => Number.isInteger(s.angle)), `${car.sent.length} 通、範囲外 ${outside.length}`);
    check('3.9b', '一つの計画が動かすカムは一つだけ（吸気の計画の間に排気へ、排気の計画の間に吸気へ、電文は一通も出ない）',
        [ran.first, ran.I, ran.C].every(r => r.telegrams.every(s => s.cam === 'intake')) && ran.X.telegrams.every(s => s.cam === 'exhaust'), all.map(r => `${r.telegrams.length} 通`).join('、'));
    check('3.9c', '部分負荷で追従させている間の指令は、サンプルごとに一通、前の指令から 2 度まで', [ran.first, ran.I, ran.X].every(r => biggestStep(r.telegrams) <= 2),
        `続いた指令の差の最大：${[ran.first, ran.I, ran.X].map(r => r1(biggestStep(r.telegrams))).join('、')} 度`);
    const worst = Math.max(...[ran.first, ran.I, ran.X].map(r => r.follow?.worstReturnMs ?? 0));
    check('3.9d', '指令を解除するたびに、カムは 1.5 秒以内に車のマップへ戻った（三つの計画を通して）', worst > 0 && worst <= 1500, `いちばん遅い戻り ${r1(worst / 1000)} 秒、指令を解除した回数 ${[ran.first, ran.I, ran.X].map(r => r.follow?.letGoes ?? 0).join('、')}`);
    const st = driveStats(page.runs.slice(2).map(fromRecord));
    report.drive.test = st;
    note('3.9', `走行の試験の間、回転数 ±150 rpm・RO ±2 の中に居続けた一番長い時間は ${st.longestStayS} 秒（5 速のゆっくりした加速の間）。運転手は足を止めていただけで、開度も回転数も狙っていない（模擬の運転手には、開度や回転数を指定する操作が無い）。`
        + `試験の記録 ${page.runs.length - 2} 本、${st.samples} サンプル。足を止めている間の 4 速：${JSON.stringify(st.stillFoot?.[4] ?? null)}、5 速：${JSON.stringify(st.stillFoot?.[5] ?? null)}`);
}

// ── 4  what went wrong on purpose ─────────────────────────────────────────────────────────────────
section('4 わざと起こした失敗（追従させている最中と、その前後）');
let failWorlds = 0;
const phaseOf = (w) => w.page.cam.controller.state.phase;
const stopOff = (w) => { for (const h of w.page.loops) clearInterval(h); w.car.polling = false; };
/** The foot stays where it is for `sec` (or until `until`). */
const keepFoot = (w, sec, until = () => false) => w.dr.press(w.foot ?? w.car.pedal, until, sec);
/** One acceleration of the usual road, up to the moment the app starts to follow (the foot stays on). */
async function untilFollowing(w, foot = 74) {
    if (w.car.gear !== 4) { if (!w.car.gear) await w.dr.away(4); else await w.dr.shift(4); }
    if (w.car.rpm > 2200) await w.dr.slowTo(2140);
    w.foot = foot;
    await w.dr.press(foot, () => phaseOf(w) === 'following', 30);
    return phaseOf(w) === 'following';
}
/** Usual accelerations, one after another, until the test has stopped (or `max` of them). */
async function untilStopped(w, max = 6) {
    for (let k = 0; k < max && phaseOf(w) !== 'stopped' && phaseOf(w) !== 'mapFollow'; k++) {
        if (w.car.gear !== 4) { if (!w.car.gear) await w.dr.away(4); else await w.dr.shift(4); }
        if (w.car.rpm > 2200) await w.dr.slowTo(2140);
        await w.dr.press(74, c => c.rpm >= 3750 || phaseOf(w) === 'stopped' || phaseOf(w) === 'mapFollow', 40);
        await w.dr.lift(1);
    }
}
/**
 * A fresh car and page for each failure: the idle test and the first road run passed earlier, the
 * usual road recorded, the intake plan armed, and 「次へ」 said `toStep` times (stage 2 is the first
 * one with a changed angle). `following: true` then drives one acceleration until the app follows.
 */
async function testWorld(opts = {}, { toStep = 2, following = true } = {}) {
    const id = `sim-fail-${++failWorlds}`;
    followPassedEarlier(id);
    const w = world({ ...opts, sessionId: id });   // each its own car: nothing kept about one reaches the next
    await withEstimate(w.page);
    await idlePassed(w.page);
    w.page.startRecord(); await w.dr.park(3);
    for (let k = 0; k < 3; k++) await passes(w, HABITS);
    await w.dr.park(3); w.page.stopRecord();
    await w.page.readBaseline(); await w.page.rerender();
    w.page.startRecord(); await w.dr.park(3);
    const first = w.page.tabs.order.find(o => o.today.offered && o.cell.cam === 'intake' && o.cell.ro < 85);
    w.page.tabs.takePlan(first.index); await w.page.rerender();
    w.plan = w.page.tabs.draft.plan;
    w.armed = await armOnScreen(w.page, w.plan);
    for (let n = 1; n <= toStep; n++) await w.voice.next();
    if (following) w.wasFollowing = await untilFollowing(w);
    return w;
}
const st4 = (w) => { const s = w.page.cam.controller.state; return `${s.phase}${s.stopReason ? `（${s.stopReason}）` : ''}：${s.message}`; };
{
    const w = await testWorld({}, { toStep: 1, following: false });
    const p1 = w.voice.next(); const p2 = (async () => { await clock.advance(300); return w.voice.next(); })();
    const [a, b] = await Promise.all([p1, p2]);
    check('4.1', '「次へ」が二度届いても（言い直し）、1 ステップだけ進む', a.out.sent === true && !!b.out.refused && w.page.cam.controller.state.step === 2,
        `一度目 ステップ ${a.step}：${a.out.sent ? '進んだ' : a.out.refused}、二度目 ステップ ${b.step}：${b.out.refused ?? '進んだ'}、いまステップ ${w.page.cam.controller.state.step}`);
    const n1 = w.car.sent.length;
    const mis = await w.voice.next({ offset: 2 });
    check('4.2', '聞き違えたステップの番号（一つ飛ばし）は断られ、ステップは進まない', mis.out.refused === 'wrongStep' && w.car.sent.length === n1 && w.page.cam.controller.state.step === 2, mis.out.said);
    // 「次へ」 while the app is following, under load (the owner, 2026-12-22 14:40Z: 「よいです」).
    const ok = await untilFollowing(w);
    const n2 = w.car.sent.length;
    const nx = await w.voice.next();
    await keepFoot(w, 4, c => c.rpm >= 3700);
    const tg = w.car.sent.slice(n2);
    check('4.3', '追従させている最中（踏んでいる間）の「次へ」は受け付けられ、角度は一度の指令で 2 度までしか動かない',
        ok && nx.out.sent === true && w.page.cam.controller.state.step === 3 && tg.length > 0 && biggestStep(w.car.sent.slice(Math.max(0, n2 - 1))) <= 2,
        `「次へ」：${nx.out.sent ? '進んだ' : nx.out.refused}（ステップ ${w.page.cam.controller.state.step}）、そのあとの電文 ${tg.length} 通、続いた指令の差の最大 ${r1(biggestStep(w.car.sent.slice(Math.max(0, n2 - 1))))} 度`);
    await w.dr.lift(3);
    w.car.faults.silent = true;
    await clock.advance(1500);
    const stale = await w.voice.next();
    w.car.faults.silent = false;
    check('4.4', 'サンプルが途切れて古いときの「次へ」は断られる', stale.out.refused === 'staleCams' || stale.out.refused === 'noCams', stale.out.said);
    stopOff(w);
}
{
    const w = await testWorld();
    const at = clock.now;
    w.car.faults.silent = true;                 // the record goes quiet while a cam is commanded
    await keepFoot(w, 4); await w.dr.lift(6);
    const s = w.page.cam.controller.state;
    check('4.4b', '追従させている最中にサンプルが止まると、見えないまま指令を続けず、2 秒ほどで止める（ひとりでに）。古いサンプルからマップの角度を送ることもせず、戻ったと確かめていないと言う', w.wasFollowing && s.stopReason === 'noSamples' && s.phase === 'stopped' && !s.releasedBy && !w.car.overridden('intake') && w.car.sent.every(x => x.t <= at + 2600),
        `${st4(w)}／サンプルが止まってから最後の電文まで ${r1((Math.max(at, ...w.car.sent.map(x => x.t)) - at) / 1000)} 秒`);
    w.car.faults.silent = false;
    stopOff(w);
}
{
    const w = await testWorld({}, { toStep: 1, following: false });
    w.car.faults.exhaustMissing = true;
    await clock.advance(1500);
    const nx = await w.voice.next();
    check('4.5', '片方のバンクのカムが読めないときの「次へ」は断られる', ['noCams', 'staleCams'].includes(nx.out.refused) && w.page.cam.controller.state.step === 1, nx.out.said);
    w.car.faults.exhaustMissing = false;
    await clock.advance(1500);
    await w.voice.next();
    const ok = await untilFollowing(w);
    const at = clock.now;
    w.car.faults.exhaustMissing = true;          // bank 2 goes quiet while the app follows
    await keepFoot(w, 9, () => phaseOf(w) !== 'following');
    const stopAt = phaseOf(w) !== 'following' ? clock.now : null;
    await w.dr.lift(12);
    const s = w.page.cam.controller.state;
    const counted = w.page.cam.passSamples().filter(x => x.atMs > at && x.cell && x.tracking).length;
    check('4.6', '追従させている最中に片方のバンクが読めなくなると、その間のサンプルは数えず、読めないまま 6 秒を超えて指令を続けない（止める）。戻りを確かめられないので「戻った」と言わない',
        ok && ['arrivalTimeout', 'notReleased'].includes(s.stopReason) && (s.phase === 'mapFollow' || (s.phase === 'stopped' && !s.releasedBy)) && counted === 0 && stopAt !== null && stopAt - at <= 7000,
        `${st4(w)}／読めなくなってから追従をやめるまで ${stopAt === null ? '—' : r1((stopAt - at) / 1000)} 秒、その間に数えたサンプル ${counted}`);
    w.car.faults.exhaustMissing = false;
    stopOff(w);
}
{
    const w = await testWorld({ }, { following: false });
    w.car.faults.stuck = 'intake';
    await untilStopped(w, 3); await w.dr.lift(12);
    const s = w.page.cam.controller.state;
    const counted = w.page.cam.passSamples().filter(x => x.cell && x.tracking && x.stage > 0).length;
    check('4.7', '受理したのにカムが動かない：数えず、止める。動かないカムはマップにも戻れないので「戻った」と言わず、キー OFF を言う',
        !!s.stopReason && s.stopReason !== 'operator' && counted === 0 && !(s.phase === 'stopped' && s.releasedBy) && (s.phase !== 'mapFollow' || /キーを OFF/.test(s.message)), `${st4(w)}／数えたサンプル ${counted}`);
    stopOff(w);
}
{
    const w = await testWorld({}, { following: false });
    w.car.faults.refuse = true;
    await untilStopped(w, 2);
    const s = w.page.cam.controller.state;
    check('4.8', 'DME が指令を断ると止め、マップへ戻ったことを確かめる', s.stopReason === 'refused' && s.phase === 'stopped' && !!s.releasedBy && !w.car.overridden('intake'), st4(w));
    stopOff(w);
}
{
    const w = await testWorld();
    w.car.faults.throwOnSend = w.car.sent.length + 3;
    await untilStopped(w, 2);
    const s = w.page.cam.controller.state;
    check('4.9', '指令の途中で例外が起きると止め、マップへ戻ったことを確かめる', s.stopReason === 'exception' && s.phase === 'stopped' && !!s.releasedBy && !w.car.overridden('intake'), st4(w));
    stopOff(w);
}
{
    const w = await testWorld();
    w.car.faults.leanFrom = w.car.t + 1000;
    await untilStopped(w, 2);
    const s = w.page.cam.controller.state;
    check('4.10', 'λ 積分器が薄い側に 1.15 を超えると、ひとりでに止まり、戻りを確かめる', s.stopReason === 'lean' && s.phase === 'stopped' && !w.car.overridden('intake'), st4(w));
    stopOff(w);
}
{
    const w = await testWorld();
    const at = clock.now;
    w.page.linkLost();
    await keepFoot(w, 4);
    const s = w.page.cam.controller.state;
    const truth = w.car.events.find(e => e.t >= at && /override dropped/.test(e.what));
    check('4.11', '走行中に接続が切れる：画面は確かめていないと言い、車は自分で指令を解除する', s.stopReason === 'linkLost' && /確かめられ/.test(s.message) && !!truth, `${s.message}／車：${truth?.what}`);
    const st2 = await w.voice.call('tuner_status');
    check('4.12', '…AI のステータスは「止まった」と「戻ったと確かめた」を区別できる', !('releasedBy' in (st2.vanos?.camTest ?? {})) && st2.vanos?.camTest?.phase === 'stopped',
        JSON.stringify(st2.vanos?.camTest ?? {}).slice(0, 160));
    // The link comes back: the record is started again, the car is stopped, and the plan can be armed anew.
    await w.dr.lift(2);
    w.car.linkUp = true;
    w.page.startRecord();
    await w.dr.park(4);
    const first = w.page.tabs.order.find(o => o.today.offered && o.cell.cam === 'intake' && o.cell.ro < 85);
    w.page.tabs.takePlan(first.index); await w.page.rerender();
    const again = await armOnScreen(w.page, w.page.tabs.draft.plan);
    const nx2 = await w.voice.next();
    const ok = await untilFollowing(w);
    check('4.12b', '…接続が戻ったら、記録を始め直し、停車してセットし直すと、またステップ 1 から進めて、次の加速で追従する', again.ok && nx2.out.sent === true && ok,
        `セットし直し：${again.message}／次へ：${nx2.out.sent ? '進んだ' : nx2.out.refused}／いま ${phaseOf(w)}`);
    await w.voice.stop();
    stopOff(w);
}
{
    const w = await testWorld();
    const at = clock.now;
    w.page.stopRecord(null);                 // the person pressed STOP on the record
    await clock.advance(4000);
    const s = w.page.cam.controller.state;
    const truth = w.car.events.find(e => e.t >= at && /override dropped/.test(e.what));
    check('4.13', '追従させている最中に記録を止める：診断モードを終えて指令を解除する（車でも解除された）', s.stopReason === 'recordEnded' && !!truth && !w.car.overridden('intake'), `${s.message}／車：${truth?.what}`);
    stopOff(w);
}
{
    const w = await testWorld();
    const at = clock.now;
    w.page.kill();                           // the tab closed, the app swept away
    await clock.advance(5000);
    const truth = w.car.events.find(e => e.t >= at && /override dropped/.test(e.what));
    check('4.14', '追従させている最中にタブを閉じる：キープアライブとポーリングが止まり、車は自分で指令を解除する', !!truth && !w.car.overridden('intake') && w.car.cmd.exhaust === null,
        truth ? `${r1((truth.t - at) / 1000)} 秒後に ${truth.what}` : '指令が続いている');
    stopOff(w);
}
{
    const w = await testWorld();
    w.car.faults.overrideNeverDrops = true;
    await keepFoot(w, 30, c => c.rpm >= 3750);
    await w.dr.lift(25);                     // the foot comes off: the app lets go, and the car does not
    const s = w.page.cam.controller.state;
    const map = w.car.target('intake');
    check('4.15', '指令を解除しても車がマップへ戻らない：追従をやめて止め、マップの角度を送り続け、キーを OFF にするよう言う',
        s.stopReason === 'notReleased' && s.phase === 'mapFollow' && /キーを OFF/.test(s.message) && Math.abs(w.car.cam.intake - map) < 3,
        `${st4(w)}／実際のカム角 ${r1(w.car.cam.intake)}°、マップ ${r1(map)}°`);
    stopOff(w);
}
{
    const w = await testWorld({}, { following: false });
    w.car.faults.egtAdd = 700;
    await untilStopped(w, 8);
    const s = w.page.cam.controller.state;
    check('4.16', '排気温度が上限（850 ℃）を超えると、ひとりでに止まり、戻りを確かめる', s.stopReason === 'egt' && s.phase === 'stopped' && !!s.releasedBy && !w.car.overridden('intake'), `${s.message}（車の排気温度 ${Math.round(w.car.egt)} ℃）`);
    stopOff(w);
}
{
    // The ignition is compared with what the same rpm and opening read on the map's angles in the
    // usual drive; the angles come once in eight samples.
    const w = await testWorld();
    const unchecked = w.page.cam.controller.uncheckedNow();
    w.car.faults.retard = 7;
    await untilStopped(w, 4);
    const s = w.page.cam.controller.state;
    check('4.17', '点火時期が、同じ所をマップの角度で走ったときより 4 度以上遅れると、ひとりでに止まる（点火時期は 8 サンプルに 1 回しか読めないので、数秒かかる）',
        s.stopReason === 'ignition' && s.phase === 'stopped' && !w.car.overridden('intake'), `${s.message}／止まる前に「いま確かめられていない条件」：${unchecked.length ? unchecked.join('、') : 'なし'}`);
    stopOff(w);
}
{
    const w = await testWorld();
    const at = clock.now;
    w.car.faults.dmeDropsAt = w.car.t + 500;
    await keepFoot(w, 6);
    const s = w.page.cam.controller.state;
    check('4.18', '記録もキープアライブも続いているのに DME 側で指令が解除される：「追従しています」と言い続けず、ひとりでに止まる', s.stopReason === 'overrideLost' && s.phase !== 'following',
        `${st4(w)}（${r1((w.car.events.find(e => e.t >= at && /by the DME/.test(e.what))?.t - at) / 1000)} 秒後に車が指令を解除した）`);
    stopOff(w);
}
{
    const w = await testWorld();
    const f0 = { ...w.page.cam.controller.state.follow };
    await keepFoot(w, 2);
    await w.dr.press(w.foot - 7, () => phaseOf(w) !== 'following', 3);   // the foot comes back a little: the opening jumps
    const lg = w.page.cam.controller.state.follow?.lastLetGo?.reason ?? null, ph1 = phaseOf(w);
    await w.dr.lift(2);
    const s1 = w.page.cam.controller.state;
    const waiting = s1.phase === 'waiting' && s1.stopReason === null;
    const again = await untilFollowing(w);          // the next acceleration
    await keepFoot(w, 40, c => c.rpm >= 3900);      // on past the top of the range
    const out = phaseOf(w);
    await w.dr.lift(2);
    const s = w.page.cam.controller.state;
    check('4.19', '足が動いて開度が一度に 5 より大きく変わると、アプリは指令を解除する（止めではない）。計画はセットしたままで、次の加速でまた追従し、範囲の上を出るとまた指令を解除する',
        lg === 'pedal' && ph1 !== 'stopped' && waiting && again && out !== 'following' && s.phase === 'waiting' && s.stopReason === null && s.follow.letGoes >= f0.letGoes + 2,
        `やめた理由：${lg}、そのあと ${s1.phase}、次の加速で追従した：${again}、範囲の上で ${out}、いま ${st4(w)}、指令を解除した回数 ${s.follow.letGoes - f0.letGoes}`);
    stopOff(w);
}

// ── 5  results, comparison, grades ────────────────────────────────────────────────────────────────
section('5 結果：通過回数で読んだ値、シミュレーションとの比べ、採点（画面と声）');
const held = page.cam.stepResults();
const passRows = held.filter(h => h.pass), pullRows = held.filter(h => h.pull);
const angleOf = (h) => h[h.pass.cam];
const keyOf = (h) => `${h.pass.cam} ${h.pass.cell.rpm}/${h.pass.cell.ro} ${angleOf(h)}°`;
const idAt = (cam, rpm, ro) => CELLS.find(x => x.cam === cam && x.rpm === rpm && x.ro === ro)?.id ?? '?';
const truthPct = (cam, kw, rpm, ro, image = BASE) => {
    const k = TRUTH.k(rpm, ro);
    return 100 * (cam === 'intake' ? k.kI : k.kE) * (kw - vanosMapTarget(readVanosMap(image, cam), rpm, ro));
};
/**
 * The car's truth for one part-load result, where its samples were: the car model's air at each
 * counted sample (its place and the cam angle it really had), test side over reference side, said
 * for the cell's own change the way the result is. Not the app's arithmetic: the λ integrator is
 * not used here, only the car model.
 */
function truthWhereCounted(h, samples) {
    const cam = h.pass.cam, kk = cam === 'intake' ? 'kI' : 'kE';
    const xs = samples.filter(x => x.cam === cam && x.table === h.table && x.cell.rpm === h.pass.cell.rpm && x.cell.ro === h.pass.cell.ro && typeof x.delta === 'number');
    const test = xs.filter(x => Math.abs(x.cell.angle - angleOf(h)) < 0.5), ref = xs.filter(x => Math.abs(x.cell.angle - x.cell.car) < 0.5);
    if (!test.length || !ref.length) return null;
    const air = (x) => 1 + TRUTH.k(x.rpm, x.ro)[kk] * x.delta;
    const want = test[0].cell.angle - test[0].cell.car, got = mean(test.map(x => x.delta)) - mean(ref.map(x => x.delta));
    return { pct: (mean(test.map(air)) / mean(ref.map(air)) - 1) * 100 * want / got, got, want, n: test.length };
}
const counted5 = page.cam.passSamples().filter(x => x.cell && x.tracking);
check('5.0', '吸気の計画の結果が、あとから排気の計画と全開の計画をセットしても消えずに残る（画面の結果と比べは全部の所を見る）',
    ran.I.heldAfter.length > 0 && ran.I.heldAfter.every(a => passRows.some(h => keyOf(h) === a.key && h.ratio === a.ratio)) && pullRows.length === ran.C.results.length,
    `吸気の計画の直後 ${ran.I.heldAfter.length} 行、いま 部分負荷 ${passRows.length} 行（吸気 ${passRows.filter(h => h.pass.cam === 'intake').length}、排気 ${passRows.filter(h => h.pass.cam === 'exhaust').length}）、全開 ${pullRows.length} 行`);
const planned = [ran.I, ran.X].flatMap(r => r.plan.follow.cells.flatMap(c => c.angles.slice(1).filter(a => Math.abs(a - c.car) > 0.75).map(a => ({ cam: r.plan.follow.cam, rpm: c.rpm, ro: c.ro, angle: a }))));
const rowFor = (p) => passRows.find(h => h.pass.cam === p.cam && h.pass.cell.rpm === p.rpm && h.pass.cell.ro === p.ro && Math.abs(angleOf(h) - p.angle) < 0.5);
const valued = passRows.filter(h => h.ratio !== null);
const short = passRows.filter(h => h.ratio === null);
check('5.1', '二つの計画が角度を変えた所（セルと角度の組）すべてに結果の行があり、行は「値」か「通ったのが何回で足りないか」のどちらかを言う。値が出るのは、その角度でも車のマップの角度でも、別々に 3 回以上通った所だけ',
    planned.length > 0 && planned.every(p => !!rowFor(p)) && valued.length >= 6 && valued.every(h => h.pass.visits.length >= 3 && h.pass.baseVisits >= 3) && short.every(h => /\d+ 回/.test(h.missing ?? '') && (h.pass.visits.length < 3 || h.pass.baseVisits < 3)),
    `角度を変えた所 ${planned.length}、行 ${passRows.length}、値が出た ${valued.length}（${valued.map(h => `${idAt(h.pass.cam, h.pass.cell.rpm, h.pass.cell.ro)} ${angleOf(h)}°：${h.pass.visits.length} 回／基準 ${h.pass.baseVisits} 回`).join('、')}）`);
note('5.1', `値にならなかった所：${short.map(h => `${idAt(h.pass.cam, h.pass.cell.rpm, h.pass.cell.ro)}（${h.pass.cell.rpm}/${h.pass.cell.ro}）${angleOf(h)}°「${h.missing}」`).join('／') || 'なし'}`);
const table5 = valued.map(h => ({ h, id: idAt(h.pass.cam, h.pass.cell.rpm, h.pass.cell.ro), t: truthWhereCounted(h, counted5), centre: truthPct(h.pass.cam, angleOf(h), h.pass.cell.rpm, h.pass.cell.ro) }));
const offBy = (r) => (r.t === null ? Infinity : Math.abs((r.h.ratio - 1) * 100 - r.t.pct));
check('5.2', '出た値が、車の本当の値に合う（そのサンプルが居た所での、車のモデルの空気の変化。±1.5 ポイント以内）',
    table5.length > 0 && table5.every(r => offBy(r) <= 1.5),
    table5.map(r => `${r.id} ${angleOf(r.h)}°：${pc((r.h.ratio - 1) * 100)}（本当 ${r.t ? pc(r.t.pct) : '—'}）`).join('、') + `。いちばん大きい差 ${r1(Math.max(...table5.map(offBy)))} ポイント`);
note('5.2', `値は「その所」の平均で、格子の点そのものの値ではない。格子の点での車の本当の値との差：${table5.map(r => `${r.id} ${angleOf(r.h)}°：値 ${pc((r.h.ratio - 1) * 100)}／点 ${pc(r.centre)}`).join('、')}`);
{
    // The same engine speed at three openings (3,100 rpm: RO 20, 30, 45): three separate results, and
    // none of them stands in for another (the defect of 2026-12-21: RO 25 counted for RO 30).
    const at31 = valued.filter(h => h.pass.cam === 'intake' && h.pass.cell.rpm === 3100);
    const ros = [...new Set(at31.map(h => h.pass.cell.ro))].sort((a, b) => a - b);
    const off = counted5.filter(x => x.cam === 'intake' && x.cell.rpm === 3100 && Math.abs(x.ro - x.cell.ro) > 7.5);
    check('5.2b', '同じ回転数で開度の違う所（3,100 rpm の RO 20・30・45）は別々の結果になり、ある開度のサンプルが別の開度の所に数えられない',
        ros.length === 3 && off.length === 0 && passRows.every(h => CELLS.some(c => c.cam === h.pass.cam && c.rpm === h.pass.cell.rpm && c.ro === h.pass.cell.ro)),
        `3,100 rpm で値が出た開度：${ros.join('、')}。数えたサンプルの開度と所の開度の差の最大 ${r1(Math.max(0, ...counted5.map(x => Math.abs(x.ro - x.cell.ro))))}`);
}
// D13: a full-load acceleration is read as a range (src/lib/vanos/pullRange.ts). What it says must be
// true of the car: a value's range holds the truth, "at least" is not above it, "at most" not below.
const pullSays = (h) => h.ratio !== null ? `${pc((h.ratio - 1) * 100)} %（${pc(h.pull.loPct)} 〜 ${pc(h.pull.hiPct)}）`
    : h.pull.loPct !== null && h.pull.hiPct !== null ? `${pc(h.pull.loPct)} 〜 ${pc(h.pull.hiPct)} %（範囲が広く、値にしない）`
        : h.pull.loPct !== null ? `${pc(h.pull.loPct)} % 以上` : h.pull.hiPct !== null ? `${pc(h.pull.hiPct)} % 以下` : `読めない「${h.missing}」`;
const pullT = pullRows.map(h => ({ h, truth: truthPct('intake', h.intake, h.rpm, h.ro) }));
check('5.3', `全開の加速（セル C、${ran.gearC} 速で 3,000 rpm から）：言う範囲に車の本当の値が入っている。値を言えないステップは、範囲か、読めない理由を言う`,
    pullT.length > 0 && pullT.every(r => (r.h.pull.loPct === null || r.h.pull.loPct <= r.truth + 0.05) && (r.h.pull.hiPct === null || r.h.pull.hiPct >= r.truth - 0.05) && (r.h.ratio !== null || !!r.h.missing)),
    pullT.map(r => `吸気 ${r.h.intake}°：${pullSays(r.h)}、本当 ${pc(r.truth)}`).join('／'));
const compared = compareTest(sim, held);
const verdictOf = (pct, lo, hi) => {   // compareTest's rule, on a number
    const mid = (lo + hi) / 2;
    if (Math.sign(pct) !== 0 && Math.sign(mid) !== 0 && Math.sign(pct) !== Math.sign(mid) && Math.abs(pct) > 2) return 'reversed';
    return pct > hi ? 'above' : pct < lo ? 'below' : 'inside';
};
const vRows = compared.map(c => {
    const kw = displayToDegKw(c.cam, c.angle_display);
    const row = c.ro >= 85 ? null : table5.find(r => r.h.pass.cam === c.cam && r.h.pass.cell.rpm === c.rpm && r.h.pass.cell.ro === c.ro && Math.abs(angleOf(r.h) - kw) < 0.5);
    const pullValue = c.ro >= 85 && pullRows.some(h => h.ratio !== null && Math.abs(h.intake - kw) < 0.5);
    // A place nobody measured must say so, and nothing else; a measured one, what the car's truth says (±1 point).
    const ok = row ? new Set([-1, 0, 1].map(d => verdictOf(row.t.pct + d, c.expected.min_pct, c.expected.max_pct))) : pullValue ? null : new Set(['noMeasurement']);
    return { c, id: idAt(c.cam, c.rpm, c.ro), row, ok };
});
check('5.4', '実証テスト（シミュレーションとの比べ）：値が出た所の判定は、車の本当の空気量の変化から言える判定と同じ。値が出ていない所は、隣の開度や隣の回転数に値があっても「測れていない」と言う',
    vRows.every(v => v.ok === null || v.ok.has(v.c.verdict)) && vRows.filter(v => v.row).length >= 6 && vRows.some(v => !v.row && v.c.ro < 85),
    vRows.map(v => `${v.id} ${v.c.angle_display}：${v.c.verdict}${v.row ? `（本当 ${pc(v.row.t.pct)} %、シミュレーション ${v.c.expected.min_pct}〜${v.c.expected.max_pct}）` : ''}`).join('／'));
check('5.4s', '…画面が実際に出している比べ（今の page の状態）も同じ', JSON.stringify(page.tabs.compared.map(c => c.verdict)) === JSON.stringify(compared.map(c => c.verdict)),
    page.tabs.compared.map(c => c.verdict).join(','));
const screenScore = scoreSteps(page.tabs.testFill, held);
// RESULT (one grade per model) and FIELD TEST (inside the simulation's range or not) look at the
// same results: they must not tell the person two different things about one place.
const clash = [];
let crossChecked = 0;
const gradeWords = (row) => (row.between ? BETWEEN_WORDS.ja : row.models.map(m => `${m.name} ${m.grade.verdict}`).join('・'));
for (const v of vRows) {
    if (!v.row) continue;
    const kw = displayToDegKw(v.c.cam, v.c.angle_display);
    const row = screenScore.find(r => r.rpm === v.c.rpm && r.ro === v.c.ro && r[v.c.cam] !== null && Math.abs(r[v.c.cam] - kw) <= 0.75);
    if (!row || !row.models.length) continue;
    crossChecked++;
    const g = row.models.map(m => m.grade.verdict);
    const bad = (v.c.verdict === 'inside' && g.every(x => x === 'magnitude' || x === 'reversed') && !row.between)
        || ((v.c.verdict === 'above' || v.c.verdict === 'below') && g.every(x => x === 'matched'))
        || (v.c.verdict === 'reversed' && g.includes('matched'));
    if (bad) clash.push(`${v.id} ${v.c.angle_display}：実証テスト「${v.c.verdict}」、結果「${gradeWords(row)}」`);
}
check('5.5', '結果（採点）と実証テストが、同じ所について食い違わない（範囲の中なのに、どちらのモデルとも大きさが違う、と言わない）。採点のある所を 2 つ以上突き合わせる', clash.length === 0 && crossChecked >= 2,
    clash.join('／') || `突き合わせた所 ${crossChecked}：${vRows.filter(v => v.row).map(v => { const kw = displayToDegKw(v.c.cam, v.c.angle_display); const row = screenScore.find(r => r.rpm === v.c.rpm && r.ro === v.c.ro && r[v.c.cam] !== null && Math.abs(r[v.c.cam] - kw) <= 0.75); return `${v.id} ${v.c.angle_display} ${v.c.verdict}／${row ? gradeWords(row) : '—'}`; }).join('、')}`);
check('5.5b', '採点が付くのは、値が出た所だけ（通過回数が足りない所に、採点は付かない）',
    screenScore.filter(r => r.models.length).every(r => valued.some(h => h.pass.cell.rpm === r.rpm && h.pass.cell.ro === r.ro && Math.abs(angleOf(h) - r[h.pass.cam]) <= 0.75)),
    `採点のある行 ${screenScore.filter(r => r.models.length).length}、値が出た行 ${valued.length}`);
{
    const cant = vRows.filter(v => v.row && v.c.verdict === 'inside').map(v => { const kw = displayToDegKw(v.c.cam, v.c.angle_display); return { v, row: screenScore.find(r => r.rpm === v.c.rpm && r.ro === v.c.ro && r[v.c.cam] !== null && Math.abs(r[v.c.cam] - kw) <= 0.75) }; })
        .filter(x => x.row && x.row.models.some(m => m.grade.verdict === 'undeterminable'));
    if (cant.length) note('5.5', `シミュレーションの範囲の中に入っているのに、採点が「判定できない」になった所：${cant.map(x => `${x.v.id} ${x.v.c.angle_display}（通過ごとの値のばらつきの 2 倍が ${r1(x.row.models[0].grade.t)} ポイント）`).join('、')}。`
        + '一回の通過は数サンプルなので、通過ごとの値は 1 ポイント前後ばらつく。シミュレーションの変化が小さい所（2 % 以下）では、決まり（ばらつきの 2 倍が変化の半分を超えたら判定しない）で判定できない側に入る。通過を増やしても、ばらつきそのものは小さくならない');
}
const sum = await voice.call('tuner_vanos_summary');
const aiGraded = (sum.cells ?? []).filter(c => c.grades?.length).length;
const screenNow = scoreSteps(page.tabs.testFill, held).filter(r => r.models.length).length;
check('5.6', 'AI（声）：「結果は？」に、画面と同じ採点を返す', aiGraded === screenNow && screenNow > 0, `AI が採点した所 ${aiGraded}、画面 ${screenNow}。AI の一行：「${sum.line}」`);

// ── 6  the change, the check, the write ───────────────────────────────────────────────────────────
section('6 変更の計画、書き込み前の照合、書き込みと読み返し');
const near35 = (p) => Math.abs(p.rpm - 3500) <= 100 && Math.abs(p.ro - 30) < 2.5;
// The write rule (lib/vanos/writeGate.ts), asked the way CHANGE asks it: every result the screen
// lists carries the rule's answer, and only a result the rule lets in can be added.
const offers6 = page.offers();
const gateFor = (h) => offers6.find(o => o.step === h)?.gate ?? page.change.gateOf(h, page.cam.stepResults(), page.gateSim());
const says = (h) => { const g = gateFor(h); return g.ok ? `書ける（${g.runs} 回、比 ${g.ratio.toFixed(3)}）` : `書けない：${g.why}`; };
const label = (h) => (h.pass ? `${idAt(h.pass.cam, h.pass.cell.rpm, h.pass.cell.ro)} ${angleOf(h)}°` : `${h.rpm}/${r1(h.ro)} 吸気 ${h.intake}°`);
{
    // D13 is not confirmed on the car yet: nothing read from a full-load acceleration goes into a write.
    for (const h of pullRows) page.add(h);
    await page.rerender();
    check('6.0', '全開の加速から読んだステップは、書き込みの計画に入らない（この読み方を実車で確かめるまで、シミュレーションと比べるだけ）',
        pullRows.length > 0 && pullRows.every(h => !gateFor(h).ok && /全開の加速/.test(gateFor(h).why)) && page.change.rows.length === 0,
        `全開の加速のステップ ${pullRows.length}（値が出たステップ ${pullRows.filter(h => h.ratio !== null).length}）。${says(pullRows[0])}。計画の行 ${page.change.rows.length}`);
    for (const h of short) page.add(h);
    await page.rerender();
    check('6.0a', '通過回数が 3 回に満たない所は入らない', short.length > 0 && short.every(h => !gateFor(h).ok) && page.change.rows.length === 0, short.map(h => `${label(h)}：${says(h)}`).slice(0, 3).join('／'));
    const scoreOf = (h) => screenScore.find(x => x.rpm === h.pass.cell.rpm && x.ro === h.pass.cell.ro && x[h.pass.cam] !== null && Math.abs(x[h.pass.cam] - angleOf(h)) <= 0.75);
    // A value alone is not enough: the comparison with the simulation decides (design §9, D10).
    const differs = valued.filter(h => !gateFor(h).ok && !scoreOf(h)?.split);
    for (const h of differs) page.add(h);
    await page.rerender();
    check('6.0b', '値が出ていても、シミュレーションとの比べが「大きさが違う」「判定できない」の所は入らない（書けるのは、合ったとき、実車の方が同じ向きに大きかったとき、二つのモデルの間に入ったとき）',
        differs.length > 0 && differs.every(h => /大きさが違う|判定できない/.test(gateFor(h).why)) && page.change.rows.length === 0, differs.map(h => `${label(h)}：${says(h)}`).slice(0, 3).join('／'));
    const split = valued.filter(h => scoreOf(h)?.split);
    for (const h of split) page.add(h);
    await page.rerender();
    check('6.0c', '二つのモデルで増減の向きが食い違っている所（排気の 2,400 rpm・RO 30）は、値が出ていても入らない', split.length > 0 && split.every(h => !gateFor(h).ok && /食い違/.test(gateFor(h).why)) && page.change.rows.length === 0, split.map(h => `${label(h)}：${says(h)}`).join('／'));
    const onMap = passRows.filter(h => Math.abs(angleOf(h) - vanosMapTarget(readVanosMap(BASE, h.pass.cam), h.pass.cell.rpm, h.pass.cell.ro)) <= 0.75);
    check('6.0d', '車のマップの角度のまま通ったステップ（基準）は、比べる基準であって、結果の行にならない（書くものが無い）', onMap.length === 0, `基準の角度の行 ${onMap.length}`);
    check('6.0e', '計画の行の角度や比を、手で打ち込む口が無い（行は、決まりを通った結果からしか作れない）', !('updateRow' in page.change) && !('addRow' in page.change), Object.keys(page.change).join(', '));
}
const named35 = (pts) => pts.some(near35);
const cellA = cellOf('A');
const pick = offers6.filter(o => o.gate.ok && o.step.pass?.cam === 'intake' && o.step.pass.cell.rpm === cellA.rpm && o.step.pass.cell.ro === cellA.ro);
check('6.0f', 'セル A（3 回以上通り、左右のバンクがそろい、シミュレーションと合うか同じ向きに大きい）のステップは、決まりを通る', pick.length > 0,
    offers6.filter(o => o.step.pass?.cell.rpm === cellA.rpm && o.step.pass.cell.ro === cellA.ro).map(o => `吸気 ${o.step.intake}°：${says(o.step)}`).join('／'));
note('6.0', `決まりを通った所：${offers6.filter(o => o.gate.ok).map(o => `${label(o.step)}（${o.gate.runs} 回、比 ${o.gate.ratio.toFixed(3)}）`).join('、') || 'なし'}`);
const bestOffer = pick.reduce((a, b) => (b.step.intake > a.step.intake ? b : a), pick[0]);
const best = bestOffer?.step;
const bestGate = bestOffer ? page.add(best) : { ok: false, ratio: null };
await page.rerender();
const plan = page.change.plan;
check('6.1', '結果から行を足すと、計画が VANOS マップと kf_rf_soll のセルを名指す', !!plan && plan.refused.length === 0 && plan.cells.some(c => c.table === 'KF_EVAN1_SOLL') && plan.cells.some(c => c.table === 'kf_rf_soll'),
    plan ? `${plan.cells.length} セル：${[...new Set(plan.cells.map(c => c.table))].join('、')}` : 'なし');
check('6.1b', '計画が「確かめに走る点」を名指す（変えるセルから隣の点までの中間。カムが変化の一部だけ動き、燃料は直線で埋める所。3,500 rpm・RO 30 の近くを含む）',
    !!plan && plan.checkAt.length > 0 && plan.checkAt.every(p => p.share > 0 && p.share < 1) && named35(plan.checkAt),
    plan ? plan.checkAt.map(p => `${p.rpm}/${p.ro}（${Math.round(p.share * 100)} %）`).join('、') : 'なし');
// The usual road once more before the write, nothing commanded, so the next session can say
// before → after at those points. Nobody drives "to" a point: the accelerations pass through them.
const usualRoad = async (w) => {
    for (let k = 0; k < 2; k++) await passes(w, [...HABITS, FIRM]);
    for (let k = 0; k < 2; k++) { await passes(w, HABITS, HIGH5); await roundLow5(w); }
};
page.startRecord();
await dr.park(3);
await usualRoad(W);
await dr.park(3);
page.stopRecord();
const roadBefore = page.runs.at(-1);   // the usual road on the table before the write, for section 7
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
check('6.8', 'kf_rf_soll のそのセルが、書く前の値 × 通過ごとの比の平均になっている', Math.abs(rfNow * 1000 - rfCell.after) <= 1 && Math.abs(rfCell.after / rfCell.before - bestGate.ratio) <= 0.003,
    `${rfCell.before} → ${Math.round(rfNow * 1000)}（× ${(rfCell.after / rfCell.before).toFixed(4)}。${bestGate.runs} 回の通過の比の平均 ${bestGate.ratio?.toFixed(4)}）`);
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
check('7.2b', '次のセッションでも、この車の「試験の前」「一つ前」と、停車中の最初の確認、カム追従の確認の記録が残っている（車ごとに持つ）',
    !!page.change.beforeTest && page.change.history.length === 1 && page.cam.idlePassed && page.cam.followChecked && page.change.hasCar,
    `一つ前 ${page.change.history.length} 件、最初の確認 ${page.cam.idlePassed ? '済み' : '無し'}、カム追従の確認 ${page.cam.followChecked ? '済み' : '無し'}`);
check('7.2c', '書く前の表の上で測った結果は、新しい表の計画には出てこない（別の表の上の結果は書き込みに使わない）',
    page.offers().length === 0 && page.cam.stepResults().length > 0, `画面が持っている結果 ${page.cam.stepResults().length}、変更に出る結果 ${page.offers().length}`);
// D12 (owner, 2026-12-21): the plan named the points between VANOS breakpoints; the voice asks where.
const st7 = await voice.call('tuner_status');
const told7 = st7.vanos?.checkAfterWrite?.points ?? [];
check('7.4a', '書いたあとのセッションで、AI が「確かめに走る点」を言う。書く前のいつもの道でそこを通っていた点には、そのとき読んだ λ を添える',
    told7.length > 0 && told7.length === plan.checkAt.length && named35(told7) && told7.some(p => typeof p.lambdaBefore === 'number'),
    told7.map(p => `${p.rpm}/${p.ro}（書く前 λ ${p.lambdaBefore ?? '通っていない'}）`).join('、') || 'なし');
// The usual road on the new table, nothing commanded.
page.startRecord();
await dr.park(3);
await usualRoad(W);
await dr.park(3);
page.stopRecord();
await page.readBaseline(); await page.rerender();
{
    // Cell A's place, before and after: the same accelerations on the old table (the usual road
    // just before the write) and on the new one. The cam now goes to the new angle there by the
    // car's own map.
    const at = (p) => Math.abs(p.rpm - cellA.rpm) <= 150 && Math.abs(p.rawLoad - cellA.ro) <= 3;
    const was = roadBefore.filter(at), now = page.runs.at(-1).filter(at);
    const m = (a) => mean(a.map(p => (p.stft1 + p.stft2) / 2));
    const camNow = mean(now.map(p => p.evan1Ist));
    check('7.3', 'セル A の所を新しい表で通ると、カムは車のマップで新しい角度へ行き、λ 積分器は書く前と同じところに居る（新しい表が空気を知っている。差 0.015 以内）',
        was.length >= 5 && now.length >= 5 && Math.abs(m(now) - m(was)) < 0.015 && camNow > mean(was.map(p => p.evan1Ist)) + 5,
        `書く前 ${m(was).toFixed(3)}（${was.length} サンプル、カム ${r1(mean(was.map(p => p.evan1Ist)))}°）、書いたあと ${m(now).toFixed(3)}（${now.length} サンプル、カム ${r1(camNow)}°）`);
}
const cov7 = await voice.call('tuner_vanos_coverage');
const read7 = cov7.checkAfterWrite?.points ?? [];
check('7.4', 'いつもの道を通るだけで、名指した点のうち通った点の λ 積分器を、AI が「書く前 → 書いたあと」で読める（サンプル 5 個以上の点）。通っていない点は「まだ走っていない」と言う',
    read7.length === told7.length && read7.some(r => r.lambda !== null && typeof r.lambdaBefore === 'number') && read7.every(r => r.lambda !== null || /まだ走っていない/.test(r.words.ja)),
    read7.map(r => r.words.ja).join('／') || 'なし');
{   // What λ said near 3,500 rpm · RO 30, against the car model's truth: what is left is the VE mode's.
    const r35 = read7.find(near35);
    const at = r35 ?? { rpm: 3550, ro: 30 };
    const was = { rpm: car.rpm, ro: car.ro };
    car.rpm = at.rpm; car.ro = at.ro;        // read the car model at the point, then put it back
    const air = TRUTH.air(at.rpm, at.ro, car.target('intake'), car.target('exhaust'), car.baseTarget('intake'), car.baseTarget('exhaust'));
    const told = car.dmeFactor();
    Object.assign(car, was);
    const share = told7.find(near35)?.share ?? 0;
    note('7.4', `${at.rpm.toLocaleString('en-US')} rpm・RO ${at.ro}：λ 積分器 書く前 ${r35?.lambdaBefore?.toFixed(3) ?? '—'} → 書いたあと ${r35?.lambda?.toFixed(3) ?? '—'}（AI）。`
        + `カムは VANOS マップの補間でセルの変化の ${Math.round(share * 100)} % 動き、車の空気は本当は ${r1((air - 1) * 100)} % 変わった。kf_rf_soll は 3,100 と 3,900 rpm の間の直線で ${r1((told - 1) * 100)} % と DME に教えた。その差だけ λ が動く。`
        + `kf_rf_soll はこの二つの点の間で曲がれないので、この点だけに合う値は書けない（VE モードの補正の仕事）`);
}
// The corrected table, tested again: the same plan, armed on the new image. The cell that was
// written has no change left at the angle it was written to; the others are as before.
page.startRecord();
ran.I2 = await runFollow(W, 'intake', { maxRounds: 3 });   // the status says which places are short; this time the driver goes round once more
await page.rerender();
{
    const r = ran.I2, f = r.plan?.follow;
    const a = f?.cells.find(c => c.rpm === cellA.rpm && c.ro === cellA.ro);
    check('7.5', '補正した表で吸気の計画をもう一度セットする：書いたセル A は、車のマップの角度が新しい角度（25°）になっているので、その角度のステップでは変えるものが無く、もう一つの角度（20°）だけが「車のマップから −5 度」として試される。声の「次へ」で全ステップを進み、「止めて」でマップへ戻る',
        r.armed.ok && !!a && Math.abs(a.car - rowI.after) < 0.01 && a.angles.includes(20) && r.said.every(s => s.out.sent === true) && backConfirmed(r),
        a ? `セル A：車のマップ ${r1(a.car)}°、ステップごとの角度 ${a.angles.map(x => r1(x)).join('→')}°。${stageLine(r)}。${howStopped(r)}` : `計画なし：${r.armed.message}`);
    if (r.after?.stopReason && r.after.stopReason !== 'operator') note('7.5', `安全の止めが働いた：${r.after.message}`);
}
{
    // Against the earlier table (D11): a result measured on today's table is carried over the write
    // (earlier.ts), so the screen compares it with the simulation as before the write.
    const now7 = page.cam.stepResults();
    const vs = page.tabs.stepsVsSim();
    const counted7 = page.cam.passSamples().filter(x => x.cell && x.tracking);
    const rows7 = vs.filter(h => h.pass && h.viaWrite && h.ratio !== null).map(h => {
        const raw = now7.find(x => x.pass && x.table === h.table && keyOf(x) === keyOf(h));
        const t = truthWhereCounted(raw, counted7);
        // The car model's air on today's map over the earlier one, at the place's reference samples.
        const cam = h.pass.cam, kk = cam === 'intake' ? 'kI' : 'kE';
        const refs = counted7.filter(x => x.cam === cam && x.table === h.table && x.stage === 0 && x.cell.rpm === h.pass.cell.rpm && x.cell.ro === h.pass.cell.ro);
        const mapNow = readVanosMap(car.image, cam), mapThen = readVanosMap(BASE, cam);
        const moved = refs.length ? mean(refs.map(x => 1 + TRUTH.k(x.rpm, x.ro)[kk] * (vanosMapTarget(mapNow, x.rpm, x.ro) - vanosMapTarget(mapThen, x.rpm, x.ro)))) : 1;
        return { h, raw, id: idAt(cam, h.pass.cell.rpm, h.pass.cell.ro), t, vsEarlier: t ? ((1 + t.pct / 100) * moved - 1) * 100 : null, was: table5.find(r => keyOf(r.h) === keyOf(h)) };
    });
    const rawOff = rows7.map(r => (r.t ? Math.abs((r.raw.ratio - 1) * 100 - r.t.pct) : Infinity));
    check('7.6a', '新しい表の上で読んだ値も、車の本当の値に合う（±1.5 ポイント以内）', rows7.length >= 3 && rawOff.every(x => x <= 1.5),
        rows7.map(r => `${r.id} ${angleOf(r.h)}°：${pc((r.raw.ratio - 1) * 100)}（本当 ${r.t ? pc(r.t.pct) : '—'}）`).join('、') + `。いちばん大きい差 ${r1(Math.max(...rawOff))} ポイント`);
    const carriedOff = rows7.map(r => (r.vsEarlier === null ? Infinity : Math.abs((r.h.ratio - 1) * 100 - r.vsEarlier)));
    check('7.6', 'その値を書く前の表に直したものが、車の本当の値（書く前の表の角度から見た空気の変化）に合う（±2 ポイント以内。書き込みをまたぐと、二つの表それぞれで読んだ λ 積分器の平均が加わるぶん、精度が落ちる）',
        rows7.length >= 3 && carriedOff.every(x => x <= 2) && rows7.some(r => r.h.viaWrite === 'measured'),
        rows7.map(r => `${r.id} ${angleOf(r.h)}°：${pc((r.h.ratio - 1) * 100)}（本当 ${r.vsEarlier === null ? '—' : pc(r.vsEarlier)}。${r.h.viaWrite === 'measured' ? '書き込みのずれを測って直した' : '書き込みが正確だったとして直した'}。書く前に読んだ値 ${r.was ? pc((r.was.h.ratio - 1) * 100) : '—'}）`).join('、') + `。いちばん大きい差 ${r1(Math.max(...carriedOff))} ポイント`);
    const sum7 = await voice.call('tuner_vanos_summary');
    const screen7 = scoreSteps(page.tabs.testFill, vs).filter(r => r.models.length).length;
    check('7.7', 'AI（声）の採点も、画面と同じ数の所を、書く前の表と比べて言う', (sum7.cells ?? []).filter(c => c.grades?.length).length === screen7 && screen7 > 0, `AI ${(sum7.cells ?? []).filter(c => c.grades?.length).length}、画面 ${screen7}。「${sum7.line}」`);
}
await dr.park(3);
page.stopRecord();
await page.rerender();
// A second write, in this session, on the table the car holds now.
const offers7 = page.offers();
const d2 = offers7.filter(o => o.gate.ok && o.step.pass && !(o.step.pass.cell.rpm === cellA.rpm && o.step.pass.cell.ro === cellA.ro)).reduce((a, b) => (!a || b.gate.runs > a.gate.runs ? b : a), null);
check('7.8', '新しい表の上で 3 回以上通って比べた所（セル A のほか）が、決まりを通る', !!d2 && offers7.every(o => o.step.table === d2.step.table),
    offers7.filter(o => o.step.pass).map(o => `${label(o.step)}：${o.gate.ok ? `書ける（${o.gate.runs} 回、比 ${o.gate.ratio.toFixed(3)}）` : `書けない：${o.gate.why}`}`).join('／') || 'この表の上の結果が無い');
let wr2 = null;
if (d2) {
    page.add(d2.step); await page.rerender();
    page.change.setArmed(true); await page.rerender();
    wr2 = await page.write();
}
check('7.9', '二度目の書き込みも、同じ照合を通って焼かれ、「一つ前」が二件になる', !!wr2 && wr2.written && wr2.check?.ok && wr2.readbackSame && page.change.history.length === 2 && tablesOf(car.image) !== afterW1,
    wr2 ? `${label(d2.step)} を書いた。照合 ${wr2.check?.ok}、読み返し ${wr2.readbackSame}、一つ前 ${page.change.history.length} 件` : '書いていない');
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
    // Another car (another chain of sessions) in the same browser: none of this car's tables, and no checks.
    const o = world({ sessionId: 'sim-other-car' });
    await clock.flush();
    check('8.7', '同じブラウザで別の車のセッションを開くと、この車の「試験の前」「一つ前」も、最初の確認とカム追従の確認の記録も出てこない',
        o.page.change.beforeTest === null && o.page.change.history.length === 0 && !o.page.cam.idlePassed && !o.page.cam.followChecked && o.page.change.planRestore('beforeTest') !== null,
        `試験の前 ${o.page.change.beforeTest ? 'あり' : 'なし'}、一つ前 ${o.page.change.history.length} 件、最初の確認 ${o.page.cam.idlePassed ? '済み' : '無し'}、カム追従の確認 ${o.page.cam.followChecked ? '済み' : '無し'}`);
    for (const h of o.page.loops) clearInterval(h);
}

// ── 9  a car with no simulation file (D8) ─────────────────────────────────────────────────────────
section('9 シミュレーションのファイルが無い車（D8）');
{
    const w = world({ sessionId: 'sim-no-file' });
    const P = { rpm: 2400, ro: 20 };
    await idlePassed(w.page);
    w.page.startRecord(); await w.dr.park(4);
    const mapE = Math.round(vanosMapTarget(readVanosMap(BASE, 'exhaust'), P.rpm, P.ro));
    const step = (n, e) => ({ n, intake: null, exhaust: e, moveMaxRo: MOVE_MAX_RO, at: P });
    let o9 = await armOnScreen(w.page, { kind: 'drive', steps: [step(1, mapE - 9)] });
    check('9.1', 'シミュレーションが無いとき、マップから 9 度のステップはセットできない（一度に 5 度まで）', o9.refusal === 'stepTooLarge', o9.message);
    o9 = await armOnScreen(w.page, { kind: 'drive', steps: [{ n: 1, intake: null, exhaust: mapE - 5, moveMaxRo: MOVE_MAX_RO }] });
    check('9.2', '試す回転数と RO の無い走行の計画はセットできない', o9.refusal === 'noPoint', o9.message);
    check('9.3', 'シミュレーションが無い車には、画面が渡す計画が無い（「今回できる検証」はシミュレーションのある所から作る）', w.page.tabs.order.length === 0 && w.page.tabs.takePlan(0) === false, `一覧 ${w.page.tabs.order.length} 件`);
    note('9', 'シミュレーションの無い車で、部分負荷を「アクセル一定で加速する方法」で小さく探る計画（D8）は、まだ作っていない。いまあるのは上の上限（一度に 5 度、場所の指定）だけ。前の形（一点を保つ）の試験は、RO を保てないので外した');
    w.page.stopRecord();
    for (const h of w.page.loops) clearInterval(h);
}

// ── the end ──────────────────────────────────────────────────────────────────────────────────────
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length} / ${results.length} ok（模擬の時間 ${Math.round(clock.now / 60000)} 分）`);
if (reportPath) {
    writeFileSync(reportPath, JSON.stringify({
        at: new Date().toISOString(), design: '0.13', simulatedMinutes: Math.round(clock.now / 60000), truth: TRUTH.width, results, notes,
        drive: report.drive,
        plans: Object.fromEntries(Object.entries({ first: ran.first, intake: ran.I, exhaust: ran.X, intakeAfterWrite: ran.I2 }).map(([k, r]) => [k, r?.plan ? {
            cam: r.plan.follow.cam, cells: r.plan.follow.cells.map(c => ({ id: idAt(r.plan.follow.cam, c.rpm, c.ro), rpm: c.rpm, ro: c.ro, car: c.car, angles: c.angles })),
            box: r.plan.follow.box, stages: r.stages, letGoes: r.follow?.letGoes ?? null, worstReturnMs: r.follow?.worstReturnMs ?? null, stopped: r.after?.stopReason ?? null,
        } : null])),
        partLoad: passRows.map(h => { const t = table5.find(r => r.h === h); return {
            id: idAt(h.pass.cam, h.pass.cell.rpm, h.pass.cell.ro), cam: h.pass.cam, rpm: h.pass.cell.rpm, ro: h.pass.cell.ro, angle: angleOf(h),
            visits: h.pass.visits.length, baseVisits: h.pass.baseVisits, pct: h.ratio === null ? null : (h.ratio - 1) * 100, missing: h.missing ?? null,
            truthWhereCountedPct: t?.t?.pct ?? null, truthAtGridPointPct: truthPct(h.pass.cam, angleOf(h), h.pass.cell.rpm, h.pass.cell.ro),
            verdict: vRows.find(v => v.row?.h === h)?.c.verdict ?? 'noMeasurement', write: gateFor(h).ok ? 'ok' : gateFor(h).why,
        }; }),
        fullLoad: pullT.map(r => ({ intake: r.h.intake, rpm: r.h.rpm, loPct: r.h.pull.loPct, hiPct: r.h.pull.hiPct, pct: r.h.ratio === null ? null : (r.h.ratio - 1) * 100, truthPct: r.truth, missing: r.h.missing ?? null })),
        voice: voice.log.map(l => ({ t: Math.round(l.t / 100) / 10, tool: l.tool, args: l.args, said: l.out?.said ?? l.out?.line ?? l.out?.summary ?? null, err: l.err })),
        marks: page.marks.slice(0, 300),
    }, null, 2));
}
process.exit(failed.length ? 1 : 0);
