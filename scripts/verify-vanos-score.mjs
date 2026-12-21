/**
 * verify:vanos-score — the RESULT step's grade (Motion design §9; review answer 05).
 *
 * The review's own table (estimate +6 %, car +4 / +2 / 0 / −3, spread u = 1 and u = 4) must come
 * out exactly as the design says; the order is the design's; a quotient-style pass of a reversed
 * car is impossible; and the real estimate v1 (OpenWAM-data) grades a held step at its proposal
 * angles and refuses one held anywhere else.
 */
import { existsSync, readFileSync } from 'node:fs';
import { grade, mayWrite, scoreSteps, summaryLine } from '../src/lib/vanos/score.ts';

let failed = 0;
const check = (name, ok, extra = '') => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`);
    if (!ok) failed++;
};

/** Three runs with mean m and sample sd exactly u: m − u, m, m + u. */
const runs = (m, u) => [m - u, m, m + u];

console.log('\n[the review\'s table: estimate +6 %]');
{
    const table = [
        [4, 'matched', 'undeterminable'],
        [2, 'magnitude', 'undeterminable'],
        [0, 'magnitude', 'undeterminable'],
        [-3, 'reversed', 'undeterminable'],
    ];
    for (const [car, u1, u4] of table) {
        const a = grade(6, runs(car, 1));
        const b = grade(6, runs(car, 4));
        check(`car ${car >= 0 ? '+' : ''}${car} %, u = 1 → ${u1}`, a.verdict === u1, `${a.verdict} (u ${a.u.toFixed(3)}, e ${a.e.toFixed(2)})`);
        check(`car ${car >= 0 ? '+' : ''}${car} %, u = 4 → ${u4}`, b.verdict === u4, b.verdict);
    }
}

console.log('\n[the order and the edges]');
check('one run: too few, whatever it says', grade(6, [6]).verdict === 'insufficient' && grade(6, []).carPct === null);
check('a car that went the other way against a small estimate is reversed, not passed (0.6\'s quotient would be near 1)',
    grade(0.5, [-3, -3.05, -2.95]).verdict === 'reversed');
check('...but with a spread larger than half the effect it cannot tell', grade(0.5, [-3, -2, -4]).verdict === 'undeterminable');
check('|e| exactly T is matched (≤), just past it is not', grade(6, runs(4, 1)).verdict === 'matched' && grade(6, runs(3.9, 1)).verdict === 'magnitude');
check('runs that agree perfectly: T is the 1-point floor, not 0 (D10, 2026-12-21)', grade(6, [5, 5, 5]).verdict === 'matched' && grade(6, [5, 5, 5]).t === 1 && grade(6, [4.9, 4.9]).verdict === 'magnitude' && grade(6, [6, 6]).verdict === 'matched');
check('...the floor does not make a small effect "cannot tell" (that is the runs\' own spread)', grade(0.5, [-3, -3.05, -2.95]).verdict === 'reversed');

console.log('\n[may it be written]');
check('matched and banks agree: yes', mayWrite(grade(6, runs(5.5, 0.5)), 6, true));
check('matched but the banks disagree: no', !mayWrite(grade(6, runs(5.5, 0.5)), 6, false));
check('car larger in the same direction: yes', mayWrite(grade(3, runs(6, 0.3)), 3, true));
check('car smaller ("size differs" the other way): no', !mayWrite(grade(6, runs(2, 0.3)), 6, true));
check('reversed: no', !mayWrite(grade(6, runs(-3, 0.3)), 6, true));

console.log('\n[against the real estimate v1]');
const estPath = 'C:/Users/kazuh/OpenWAM-data/active/vanos_estimate_v1_20261218/estimate.json';
if (!existsSync(estPath)) {
    console.log('skip (OpenWAM-data not on this machine)');
} else {
    const est = JSON.parse(readFileSync(estPath, 'utf8'));
    const cell = est.fill.cells.find(c => c.rpm === 2100 && Math.abs(c.ro - 1.39) < 1e-9);
    const inDeg = cell.angles.proposal.intake - 70, exDeg = 128 - cell.angles.proposal.exhaust;
    const held = (n, ratio, intake = Math.round(inDeg), exhaust = Math.round(exDeg)) =>
        ({ n, intake, exhaust, rpm: 2110, ro: 1.4, heldN: 20, baseN: 20, ratio, missing: null });
    const rows = scoreSteps(est, [held(1, 1.028), held(2, 1.030), held(3, 1.026)]);
    check('three held steps at the proposal near 2100 × 1.39 make one row', rows.length === 1 && rows[0].runs.length === 3 && rows[0].rpm === 2100);
    const c2 = rows[0].models.find(m => m.name === 'C2');
    check('graded against C2 +2.87 and D2 +2.48', !!c2 && Math.abs(c2.estimatePct - 2.87) < 1e-9 && rows[0].models.some(m => m.name === 'D2'));
    check('car +2.8 % with u 0.2 against C2 +2.87: matched', c2.grade.verdict === 'matched', `${c2.grade.verdict} e ${c2.grade.e.toFixed(2)} T ${c2.grade.t.toFixed(2)}`);
    const off = scoreSteps(est, [held(1, 1.03, Math.round(inDeg) - 5)]);
    check('a step held at other angles has no estimate, and says which angles it has', off[0].models.length === 0 && /確定案の角度/.test(off[0].missing));
    const idleRow = scoreSteps(est, [{ ...held(1, 1.02), rpm: 800, ro: 3 }]);
    check('a step held at idle is not snapped to a far estimate cell', idleRow[0].rpm === 800 && idleRow[0].models.length === 0 && /シミュレーションが無い/.test(idleRow[0].missing), JSON.stringify({ rpm: idleRow[0].rpm, missing: idleRow[0].missing }));
    const line = summaryLine(rows);
    check('the one line names the rpm and both numbers', /2100 回転/.test(line) && /\+2\.8 %/.test(line) && /シミュレーション/.test(line), line);
    const split = est.fill.cells.find(c => Object.values(c.estimate.proposal).map(m => Math.sign(m.inlet_gain_pct)).some((s, i, a) => s !== a[0]));
    if (split) {
        const r = scoreSteps(est, [{ ...held(1, 1.01), rpm: split.rpm, ro: split.ro,
            intake: Math.round(split.angles.proposal.intake - 70), exhaust: Math.round(128 - split.angles.proposal.exhaust) }]);
        check(`C2 and D2 split at ${split.rpm} × ${split.ro}: marked split`, r[0].split === true);
    }
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
