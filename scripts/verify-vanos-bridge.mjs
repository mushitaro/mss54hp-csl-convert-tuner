/**
 * verify:vanos-bridge — the VANOS tools the owner's assistant reaches (Motion design §6, M3).
 *
 * Holds: the five tuner_vanos_* tools exist and answer only while the session is in the VANOS
 * mode; status carries the cam test and the one-line result; coverage counts the session's runs
 * and lists today's checks against the estimate; leaving a run out needs the reason and a
 * confirmed read-back, writes the same mark the screen reads, and announces it so the screen
 * recounts; "next" passes the step number to the controller and returns its refusal word for
 * word, or says the cams are on their way; stop answers whether the cams are back on the map.
 */
import { existsSync, readFileSync } from 'node:fs';
import { bridgeHandlers, TOOL_NAMES } from '../src/lib/bridge/tools.ts';
import { EXCLUDED_EVENT, readExcluded } from '../src/lib/vanos/excluded.ts';

let failed = 0;
const check = (name, ok, extra = '') => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`);
    if (!ok) failed++;
};
const rejects = async (p) => { try { await p; return null; } catch (e) { return e.message; } };

// A browser's storage and window, as far as the marks need them.
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
const events = [];
globalThis.window = new EventTarget();
window.addEventListener(EXCLUDED_EVENT, e => events.push(e.detail));

const estPath = 'C:/Users/kazuh/OpenWAM-data/active/vanos_estimate_v1_20261218/estimate.json';
const estimate = existsSync(estPath) ? JSON.parse(readFileSync(estPath, 'utf8')) : null;

const pt = (time, rpm) => ({ time, rpm, rawLoad: 30, load: 30 });
const runs = [
    { run: 1, raw: [pt(0, 2000), pt(0.4, 2010)], usable: [pt(0, 2000)], loadOf: p => p.rawLoad },
    { run: 2, raw: [pt(0, 3000)], usable: [], loadOf: p => p.rawLoad },
];

let nextCalls = [];
let nextAnswer = null;      // null = still moving
let state = { phase: 'armed', plan: { kind: 'idle', steps: [{ n: 1 }, { n: 2 }] }, step: 0, sent: { intake: null, exhaust: null }, message: 'ステップ 1 を待っています。', stopReason: null, releasedBy: null, releasedAfterMs: null };
const cam = {
    state: () => state,
    stepResults: () => [
        { n: 1, intake: 30, exhaust: null, rpm: 800, ro: 3, heldN: 8, baseN: 8, ratio: 1.02, missing: null },
        { n: 2, intake: 30, exhaust: 15, rpm: 800, ro: 3, heldN: 2, baseN: 8, ratio: null, missing: 'ステップで保ったサンプルが 2 個で、5 個に足りない' },
    ],
    next: (n) => { nextCalls.push(n); return nextAnswer ?? new Promise(() => {}); },
    stop: async () => ({ ...state, phase: 'stopped', message: 'カムはマップの角度に戻りました。', releasedBy: 'keepAliveStopped' }),
};
let inVanos = true;
const vanos = {
    simulation: () => (estimate ? { version: estimate.identity.version, made: estimate.identity.made } : null),
    checkCells: () => estimate, gradeCells: () => estimate, sessionId: () => 's1', loadRuns: async () => runs, cam: () => cam };
const h = bridgeHandlers({ status: () => ({ app: 'TUNER' }), vanos: () => (inVanos ? vanos : null) });

console.log('\n[the tools]');
for (const t of ['tuner_vanos_coverage', 'tuner_vanos_summary', 'tuner_vanos_runs', 'tuner_vanos_next', 'tuner_vanos_stop']) {
    check(`${t} is offered`, TOOL_NAMES.includes(t) && typeof h[t] === 'function');
}
inVanos = false;
check('outside the VANOS mode they refuse and say how to get there', /MODE → VANOS/.test(await rejects(h.tuner_vanos_summary({})) ?? ''));
const plain = await h.tuner_status({});
check('...and status carries no vanos block', plain.vanos === undefined);
inVanos = true;

console.log('\n[status]');
const st = await h.tuner_status({});
check('status keeps the tab\'s own fields and adds vanos', st.app === 'TUNER' && st.vanos?.camTest?.phase === 'armed' && st.vanos.camTest.plan.steps === 2);
check('...with the one-line result', typeof st.vanos.result === 'string' && /カム角の試験/.test(st.vanos.result) && !/手順/.test(st.vanos.result), st.vanos.result);

console.log('\n[coverage]');
const cov = await h.tuner_vanos_coverage({});
check('counts the session\'s runs', Array.isArray(cov.runsIn) && cov.runsIn.length === 2 && /2 run\(s\) in/.test(cov.summary), cov.summary);
check('names what no record can check', cov.notChecked.includes('oilTemp'));
if (estimate) check('lists today\'s checks against the estimate', typeof cov.possibleCount === 'number' && typeof cov.notPossibleCount === 'number' && cov.possibleCount + cov.notPossibleCount > 0,
    `${cov.possibleCount} possible, ${cov.notPossibleCount} not`);
check('max_rows bounds the lists', (await h.tuner_vanos_coverage({ max_rows: 2 })).notPossible?.length <= 2 || !estimate);

console.log('\n[summary]');
const sum = await h.tuner_vanos_summary({});
check('a held step is one row, the car at +2 %', sum.cells.length === 1 && sum.cells[0].carPct === 2 && sum.cells[0].runs === 1);
check('one run is graded "too few"', sum.cells[0].grades.every(g => g.verdict === 'insufficient') || !!sum.cells[0].noSimulation);
check('a step with no ratio says why', sum.stepsWithoutRatio?.[0]?.step === 2 && /足りない/.test(sum.stepsWithoutRatio[0].why));
check('it says the banks are compared before a write, and what may be written', /both banks moved the same way/.test(sum.banks) && /2 runs or more/.test(sum.write) && /not written/.test(sum.write));
check('it never names a dynamometer, and says "simulation"', !/dyno|dynamometer|estimate/i.test(JSON.stringify(sum)));

console.log('\n[runs]');
const list = await h.tuner_vanos_runs({});
check('lists the runs with their samples', list.runs.length === 2 && list.runs[0].samples === 2);
check('leaving out without a reason is refused', /Say why/.test(await rejects(h.tuner_vanos_runs({ exclude: 2 })) ?? ''));
const rb = await h.tuner_vanos_runs({ exclude: 2, reason: '渋滞で止まっていた' });
check('without confirmed it only reads back', rb.changed === false && /Leave run 2/.test(rb.readBack) && Object.keys(readExcluded('s1')).length === 0);
const done = await h.tuner_vanos_runs({ exclude: 2, reason: '渋滞で止まっていた', confirmed: true });
check('with confirmed it marks the run, with the reason as said', done.changed === true && readExcluded('s1')[2] === '渋滞で止まっていた');
check('...and tells the screen to recount', events.length === 1 && events[0].run === 2);
check('the counts leave it out', (await h.tuner_vanos_coverage({})).runsIn.join() === '1');
check('a run that is not there is named', /No run 9/.test(await rejects(h.tuner_vanos_runs({ restore: 9, confirmed: true })) ?? ''));
const back = await h.tuner_vanos_runs({ restore: 2, confirmed: true });
check('putting it back clears the mark', back.changed === true && readExcluded('s1')[2] === undefined);

console.log('\n[next and stop]');
check('next without a number is refused, nothing sent', /Which step/.test(await rejects(h.tuner_vanos_next({})) ?? '') && nextCalls.length === 0);
nextAnswer = Promise.resolve({ ok: false, refusal: 'wrongStep', message: 'いまはステップ 0 です。次はステップ 1 で、ステップ 2 ではありません。' });
const wrong = await h.tuner_vanos_next({ step: 2 });
check('the controller\'s refusal comes back word for word', wrong.sent === false && wrong.refused === 'wrongStep' && /ステップ 1 で/.test(wrong.said) && nextCalls.at(-1) === 2);
nextAnswer = null;
const t0 = Date.now();
const going = await h.tuner_vanos_next({ step: 1 });
check('an accepted step answers while the cams move (no wait for arrival)', going.sent === true && /動かしています/.test(going.said) && Date.now() - t0 < 2000);
const stop = await h.tuner_vanos_stop({});
check('stop says whether the cams are back on the map', stop.backOnTheMap === true && stop.releasedBy === 'keepAliveStopped');

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
