/**
 * verify:vanos-change — step 2 of the VANOS work (Motion design §3.6, review answers 09 and 10).
 *
 * On the community partial in public/mock:
 *   - the plan names exactly the cells it changes, refuses what the maps cannot hold;
 *   - one build carries the two VANOS maps (CALIBRATION edits) and kf_rf_soll (the ALPHA-N seed);
 *   - the check before the write passes on that build and names the cell on every kind of miss:
 *     a byte that is not the planned one, a change outside the plan, a BASE that moved, an edit the
 *     CALIBRATION apply skipped, a cell the measured derivation owns;
 *   - nothing outside the three tables and the checksum slots changes;
 *   - "before the test" restores the three tables byte for byte through the same build and check;
 *   - a VANOS map's breakpoints are written WITH its values, as one table rebuilt on the new axes
 *     (owner, 2026-12-18), checked whole, and restored whole.
 */
import { readFileSync } from 'node:fs';
import { buildImage, buildImageReport, sameBytes } from '../src/lib/binary-engine/buildImage.ts';
import { readLogicPatches } from '../src/lib/binary-engine/patcher.ts';
import {
    CHANGE_TABLES, VANOS_PARAM_IDS, planChange, checkBuild, restorePlan, readRfGrid, tablesFingerprint,
    readRfAxes, nearestVanosCell, reachedRfCells, snapshotTables, withTables, rowsToInput,
    rebuildOnAxes, axesFor, readVanosAxes,
} from '../src/lib/vanos/change.ts';
import { stepRatios } from '../src/lib/vanos/stepResult.ts';
import { checkLine, readCheckPoints, withBefore } from '../src/lib/vanos/checkAt.ts';
import { VANOS_MAP_LAYOUT, readVanosMap, vanosMapTarget } from '../src/lib/vanos/vanosMaps.ts';
import { factorAt, readRoFactor } from '../src/lib/vanos/opening.ts';
import { afterWriteResult } from '../src/lib/vanos/afterWrite.ts';

let failed = 0;
const check = (name, ok, extra = '') => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`);
    if (!ok) failed++;
};

const raw = readFileSync(new URL('../public/mock/csl-0401-community-patch-v1.partial.bin', import.meta.url));
const MOCK = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
const u8 = (b) => new Uint8Array(b);
const s8 = (v) => (v > 127 ? v - 256 : v);
const u16 = (b, a) => (b[a] << 8) | b[a + 1];

const seeded = (image) => {
    const p = readLogicPatches(image);
    return {
        applyPatch: p.applyPatch, applyWotDisable: p.applyWotDisable,
        applyTankVentDisable: p.applyTankVentDisable, applyRfKorrHold: !!p.applyRfKorrHold, applyDs2Vmax: !!p.applyDs2Vmax,
        writeWarmup: false, restoreWotFuel: false, restoreVe: false, restoreWarmup: false, writeVe: false,
    };
};
const buildWith = (base, plan, { source = base, conflictSpans = [], toggles = seeded(base), newMap = null } = {}) =>
    buildImageReport({
        source, base, newMap, toggles,
        extras: { calibrationEdits: { edits: plan.edits, conflictSpans }, vanosRfSeed: plan.rfSeed },
    });

/** Bytes that differ, outside the checksum slots. */
const diff = (a, b) => {
    const x = u8(a), y = u8(b), out = [];
    for (let i = 0; i < x.length; i++) {
        if ((i >= 0x3FFC && i <= 0x3FFF) || (i >= 0xBFFC && i <= 0xBFFF)) continue;
        if (x[i] !== y[i]) out.push(i);
    }
    return out;
};
const inTables = (a) => Object.values(CHANGE_TABLES).some(g =>
    (a >= g.x && a < g.x + g.axisBytes) || (a >= g.data && a < g.data + g.rows * g.cols * g.cell));

console.log('\n[the catalog and the layout name the same tables]');
{
    const graph = JSON.parse(readFileSync(new URL('../public/data/calibration-graph.json', import.meta.url), 'utf8'));
    const nodes = Array.isArray(graph.nodes) ? graph.nodes : Object.values(graph.nodes);
    const byId = new Map(nodes.map(n => [n.id, n]));
    const i = byId.get(VANOS_PARAM_IDS.intake), e = byId.get(VANOS_PARAM_IDS.exhaust);
    check('intake id is KF_EVAN1_SOLL at the layout x axis', i?.name.startsWith('KF_EVAN1_SOLL') && i.addr === CHANGE_TABLES.KF_EVAN1_SOLL.x);
    check('exhaust id is KF_AVAN1_SOLL at the layout x axis', e?.name.startsWith('KF_AVAN1_SOLL') && e.addr === CHANGE_TABLES.KF_AVAN1_SOLL.x);
    const ex = (n) => n?.axes?.x?.n === 16 && n?.axes?.y?.n === 16;
    check('both are 16x16 in the catalog', ex(i) && ex(e), JSON.stringify(i?.axes?.x?.n));
}

const base = u8(MOCK);
const imap = readVanosMap(base, 'intake');
const emap = readVanosMap(base, 'exhaust');
check('the mock holds both VANOS maps', !!imap && !!emap);

// A cell in the part-load rows, one off its stock value in each map.
const R = 3, C = 6;
const iWas = imap.values[R][C], eWas = emap.values[R][C];
const iNew = iWas === 30 ? 31 : 30, eNew = eWas === 15 ? 16 : 15;
const rfGrid = readRfGrid(base);
const RF = [{ row: 5, col: 12 }, { row: 5, col: 13 }];

console.log('\n[the plan]');
const plan = planChange(base, {
    vanos: [
        { cam: 'intake', row: R, col: C, degKw: iNew, why: 'step 1, step 2' },
        { cam: 'exhaust', row: R, col: C, degKw: eNew, why: 'step 1, step 2' },
        { cam: 'intake', row: R, col: C + 1, degKw: imap.values[R][C + 1], why: 'unchanged' },
    ],
    rf: RF.map(c => ({ ...c, ratio: 1.05, why: 'step 1 ratio' })),
});
check('nothing refused', plan.refused.length === 0, JSON.stringify(plan.refused));
check('four cells: two cams and two kf_rf_soll (an unchanged angle is not a cell)', plan.cells.length === 4);
check('one edit per VANOS map', plan.edits.length === 2 && plan.edits.every(e => e.count === 256 && e.bits === 8 && e.signed));
check('edits carry the catalog ids', plan.edits.map(e => e.paramId).sort().join() === [VANOS_PARAM_IDS.intake, VANOS_PARAM_IDS.exhaust].sort().join());
const rfCell = plan.cells.find(c => c.table === 'kf_rf_soll' && c.row === 5 && c.col === 12);
check('kf_rf_soll cell = BASE x ratio, rounded to the stored step', rfCell && rfCell.after === Math.round(rfGrid[5][12] * 1.05 * 1000), `${rfCell?.before}->${rfCell?.after}`);
check('a VANOS cell knows its address and both bytes', plan.cells.some(c => c.table === 'KF_EVAN1_SOLL' && c.address === CHANGE_TABLES.KF_EVAN1_SOLL.data + R * 16 + C && c.before === iWas && c.after === iNew));

console.log('\n[the points to drive to after the write (D12)]');
{
    const ax = readVanosAxes(base, 'intake');
    const half = plan.checkAt.filter(p => p.share === 0.5);
    // Two changed cells, each half-way to up to four neighbours; a point two cells share is named once.
    check('half-way to each neighbouring breakpoint of a changed cell, at half the change',
        half.length === plan.checkAt.length && plan.checkAt.some(p => p.rpm === Math.round((ax.rpm[C] + ax.rpm[C + 1]) / 2) && Math.abs(p.ro - Math.round(ax.ro[R] * 10) / 10) < 0.05),
        JSON.stringify(plan.checkAt));
    check('an unchanged angle names no point', !plan.checkAt.some(p => p.rpm === Math.round((ax.rpm[C + 1] + ax.rpm[C + 2]) / 2)));
    check('no point twice', new Set(plan.checkAt.map(p => `${p.rpm}:${p.ro}`)).size === plan.checkAt.length);
    const rp = restorePlan(base, base, 'x');
    check('a restore names none', rp.checkAt.length === 0);
    const pts = [{ rpm: 3550, ro: 30, share: 0.5, before: 0.996 }];
    // A check point is on the VANOS map's opening, so a sample is read by the opening as logged (`rawRo`).
    const s = (rpm, ro, lambda, usable = true) => ({ rpm, ro, rawRo: ro, lambda, usable });
    const samples = [...Array(6)].map(() => s(3560, 30.5, 0.95)).concat([s(3100, 30, 0.99), s(3550, 30, 0.80, false), s(3700, 30, 0.7)]);
    const [r] = readCheckPoints(pts, samples);
    check('λ at a point: usable samples inside ±75 rpm and ±5 % of the opening only', r.n === 6 && r.lambda === 0.95, JSON.stringify(r));
    check('fewer than 5 samples read as not driven', readCheckPoints(pts, samples.slice(0, 4))[0].lambda === null);
    check('the line says before → after with the change', /書く前 0\.996 → 書いたあと 0\.950（差 -4\.6 %/.test(checkLine(r, true)), checkLine(r, true));
    check('withBefore keeps λ as before only where driven', withBefore(pts, samples)[0].before === 0.95 && withBefore(pts, [])[0].before === undefined);
}

console.log('\n[what the plan refuses]');
{
    const bad = planChange(base, {
        vanos: [
            { cam: 'intake', row: 0, col: 0, degKw: 61, why: '' },
            { cam: 'exhaust', row: 0, col: 0, degKw: -1, why: '' },
            { cam: 'intake', row: 16, col: 0, degKw: 20, why: '' },
            { cam: 'intake', row: 1, col: 1, degKw: 20, why: '' },
            { cam: 'intake', row: 1, col: 1, degKw: 21, why: '' },
        ],
        rf: [{ row: 0, col: 0, ratio: 2, why: '' }, { row: 0, col: 1, ratio: NaN, why: '' }],
    });
    check('intake 61, exhaust -1, row 16, a cell named twice, ratio 2 and NaN: six refusals', bad.refused.length === 6, bad.refused.map(r => r.why).join(' | '));
}

console.log('\n[one build, checked before the device]');
const { buffer: built, report } = buildWith(MOCK, plan);
const B = u8(built);
check('the CALIBRATION apply applied both maps and skipped nothing', report.calibration?.applied.length === 2 && report.calibration.skipped.length === 0);
check('the intake cell holds the new angle', s8(B[CHANGE_TABLES.KF_EVAN1_SOLL.data + R * 16 + C]) === iNew);
check('the exhaust cell holds the new angle', s8(B[CHANGE_TABLES.KF_AVAN1_SOLL.data + R * 16 + C]) === eNew);
check('kf_rf_soll cell holds the planned value', u16(B, rfCell.address) === rfCell.after);
const good = checkBuild(plan, base, B, report);
check('the check passes', good.ok, JSON.stringify(good.problems.slice(0, 3)));
const changed = diff(MOCK, built);
check('every changed byte is inside the three tables', changed.every(inTables), changed.filter(a => !inTables(a)).map(a => a.toString(16)).join());
check('...and is a planned cell', changed.every(a => plan.cells.some(c => a === c.address || (c.table === 'kf_rf_soll' && a === c.address + 1))));
check('buildImage gives the same bytes as buildImageReport', sameBytes(buildImage({ source: MOCK, base: MOCK, newMap: null, toggles: seeded(MOCK), extras: { calibrationEdits: { edits: plan.edits, conflictSpans: [] }, vanosRfSeed: plan.rfSeed } }), built));

console.log('\n[the check names every kind of miss]');
{
    const off = B.slice();
    off[CHANGE_TABLES.KF_EVAN1_SOLL.data + R * 16 + C] = (iNew + 1) & 0xff;
    const r = checkBuild(plan, base, off, report);
    check('a planned cell with another byte: notPlanned, naming the cell', !r.ok && r.problems.some(p => p.kind === 'notPlanned' && p.cell.table === 'KF_EVAN1_SOLL' && p.cell.row === R && p.cell.col === C));
}
{
    const off = B.slice();
    off[CHANGE_TABLES.KF_AVAN1_SOLL.data + 200] ^= 1;
    const r = checkBuild(plan, base, off, report);
    check('a byte outside the plan in a VANOS map: unplannedChange', !r.ok && r.problems.some(p => p.kind === 'unplannedChange' && p.table === 'KF_AVAN1_SOLL'));
}
{
    const off = B.slice();
    off[CHANGE_TABLES.kf_rf_soll.x + 3] ^= 1;
    const r = checkBuild(plan, base, off, report);
    check('a breakpoint that moved: unplannedChange', !r.ok && r.problems.some(p => p.kind === 'unplannedChange' && p.table === 'kf_rf_soll'));
}
{
    const moved = base.slice();
    moved[CHANGE_TABLES.KF_EVAN1_SOLL.data] ^= 1;
    check('the fingerprint sees one byte', tablesFingerprint(moved) !== plan.baseTables);
    const r = checkBuild(plan, moved, B, report);
    check('a BASE that moved since the plan: baseMoved', !r.ok && r.problems.some(p => p.kind === 'baseMoved'));
}
{
    const span = [{ address: CHANGE_TABLES.KF_EVAN1_SOLL.data, length: 256, owner: 'TEST OWNER' }];
    const { buffer, report: rep } = buildWith(MOCK, plan, { conflictSpans: span });
    const r = checkBuild(plan, base, u8(buffer), rep);
    check('an edit the apply skipped: skipped, and the intake cell is notPlanned',
        !r.ok && r.problems.some(p => p.kind === 'skipped' && p.reason.includes('TEST OWNER'))
        && r.problems.some(p => p.kind === 'notPlanned' && p.cell.table === 'KF_EVAN1_SOLL'));
}
{
    // The measured derivation armed and owning one of the seed's cells: the seed keeps out, the
    // check stops the write on that cell. Every other cell of the derivation is BASE.
    const data = rfGrid.map(row => [...row]);
    data[5][12] = rfGrid[5][12] + 0.05;
    const toggles = { ...seeded(MOCK), writeVe: true };
    const { buffer, report: rep } = buildWith(MOCK, plan, { toggles, newMap: { data } });
    const r = checkBuild(plan, base, u8(buffer), rep);
    check('a cell the measurement owns is not overwritten, and the check names it',
        u16(u8(buffer), rfCell.address) === Math.round(data[5][12] * 1000)
        && r.problems.some(p => p.kind === 'notPlanned' && p.cell.row === 5 && p.cell.col === 12)
        && !r.problems.some(p => p.kind === 'notPlanned' && p.cell.col === 13));
}

console.log('\n[back to "before the test"]');
{
    const back = restorePlan(B, base, 'before the test');
    check('nothing refused (same breakpoints)', back.refused.length === 0, JSON.stringify(back.refused));
    check('the restore names the same four cells', back.cells.length === 4);
    const { buffer, report: rep } = buildWith(built, back, { source: built, toggles: seeded(built) });
    const r = checkBuild(back, B, u8(buffer), rep);
    check('the restore build passes the same check', r.ok, JSON.stringify(r.problems.slice(0, 3)));
    check('the three tables are BASE again, byte for byte', tablesFingerprint(u8(buffer)) === tablesFingerprint(base));
    check('...and the whole image equals the mock outside the checksum slots', diff(buffer, MOCK).length === 0);
}
{
    const otherAxes = base.slice();
    otherAxes[CHANGE_TABLES.kf_rf_soll.x + 1] ^= 1;
    const back = restorePlan(B, otherAxes, 'before the test');
    check('a target with other kf_rf_soll breakpoints is refused, not half-restored', back.refused.some(r => r.what.includes('kf_rf_soll')));
}

console.log('\n[a VANOS map\'s axis written with its values: 7,000 rpm out, 3,500 rpm in (owner, 2026-12-18)]');
{
    const g = CHANGE_TABLES.KF_EVAN1_SOLL;
    const oldX = readVanosAxes(base, 'intake').rpm;
    check('the mock\'s intake axis has 7,000 and not 3,500', oldX.includes(7000) && !oldX.includes(3500), oldX.join(' '));
    const newX = [...oldX.filter(v => v !== 7000), 3500].sort((a, b) => a - b);
    const c35 = newX.indexOf(3500);
    const ROW = 15;
    const want = 25;
    const ap = planChange(base, {
        vanos: [{ cam: 'intake', row: ROW, col: c35, degKw: want, why: 'step 1 at 3,500 rpm' }],
        rf: [],
        axes: [{ cam: 'intake', x: newX, why: 'v3' }],
    });
    check('nothing refused', ap.refused.length === 0, JSON.stringify(ap.refused));
    check('one breakpoint run planned: the intake rpm axis, old and new', ap.axes.length === 1 && ap.axes[0].axis === 'x'
        && ap.axes[0].address === g.x && ap.axes[0].after.join() === newX.join() && ap.axes[0].before.join() === oldX.join());
    const axisEdit = ap.edits.find(e => e.address === g.x);
    check('the axis travels as its own edit: 16 × u16 at the x axis, catalog id of the map', !!axisEdit && axisEdit.bits === 16 && !axisEdit.signed
        && axisEdit.count === 16 && axisEdit.paramId === VANOS_PARAM_IDS.intake);
    check('...beside the values edit, and the exhaust map is not touched', ap.edits.length === 2 && ap.edits.every(e => e.paramId === VANOS_PARAM_IDS.intake));
    const rebuilt = rebuildOnAxes(base, 'intake', newX, Array.from({ length: 16 }, (_, i) => u16(base, g.y + 2 * i)));
    let kept = true;
    newX.forEach((rpm, c) => {
        const old = oldX.indexOf(rpm);
        if (old < 0) return;
        for (let r = 0; r < 16; r++) if (rebuilt[r * 16 + c] !== imap.values[r][old]) kept = false;
    });
    check('a kept breakpoint keeps its column, every row', kept);
    let between = true;
    for (let r = 0; r < 16; r++) if (rebuilt[r * 16 + c35] !== Math.round(vanosMapTarget(imap, 3500, imap.load[r]))) between = false;
    check('the new 3,500 column is the car\'s map read at 3,500 rpm as the DME interpolates it', between);
    const { buffer: b2, report: rep2 } = buildWith(MOCK, ap);
    const B2 = u8(b2);
    check('the apply wrote both runs and skipped nothing', rep2.calibration?.applied.length === 2 && rep2.calibration.skipped.length === 0);
    check('the built image holds the new axis', readVanosAxes(B2, 'intake').rpm.join() === newX.join());
    check('...and the planned angle in the 3,500 column', s8(B2[g.data + ROW * 16 + c35]) === want);
    const ok2 = checkBuild(ap, base, B2, rep2);
    check('the check passes', ok2.ok, JSON.stringify(ok2.problems.slice(0, 3)));
    const ch = diff(MOCK, b2);
    const axisByte = (a) => a >= g.x && a < g.x + 32;
    check('every changed byte is a planned cell or a byte of the planned axis', ch.every(a => axisByte(a) || ap.cells.some(c => c.address === a)),
        ch.filter(a => !axisByte(a) && !ap.cells.some(c => c.address === a)).map(a => a.toString(16)).join());
    const off = B2.slice();
    off[g.x + 2 * c35 + 1] ^= 1;
    const r3 = checkBuild(ap, base, off, rep2);
    check('an axis byte that is not the planned one: axisNotPlanned', !r3.ok && r3.problems.some(p => p.kind === 'axisNotPlanned' && p.axis.table === 'KF_EVAN1_SOLL'));
    const noAxis = planChange(base, { vanos: [{ cam: 'intake', row: ROW, col: c35, degKw: want, why: '' }], rf: [] });
    const r4 = checkBuild(noAxis, base, B2, rep2);
    check('the same bytes against a plan without the axis: the axis is outside the plan', !r4.ok && r4.problems.some(p => p.kind === 'unplannedChange' && p.table === 'KF_EVAN1_SOLL' && axisByte(p.address)));
    const bad1 = planChange(base, { vanos: [], rf: [], axes: [{ cam: 'intake', x: [...newX].reverse(), why: '' }] });
    const bad2 = planChange(base, { vanos: [], rf: [], axes: [{ cam: 'intake', x: newX.slice(1), why: '' }] });
    check('an axis not strictly ascending, or not 16 long: refused', bad1.refused.length === 1 && bad2.refused.length === 1);

    // Where the next write puts a held step: on the new axis.
    const on = axesFor(base, 'intake', [{ cam: 'intake', x: newX, why: '' }]);
    const near = nearestVanosCell(base, 'intake', 3480, 99, on);
    check('3,480 rpm lands in the new 3,500 column', near.rpm === 3500 && near.col === c35, `${near.rpm}`);
    const reach = reachedRfCells(base, 'intake', near.row, near.col, on);
    const rfAx = readRfAxes(base);
    const rpms = [...new Set(reach.map(c => rfAx.rpm[c.col]))];
    check('...and reaches kf_rf_soll strictly between its new neighbours (3,100 and 4,000): 3,900', rpms.join() === '3900', rpms.join());
    const { input } = rowsToInput(base, [{ id: 'x', cam: 'intake', row: near.row, col: near.col, degKw: want, ratio: 1.03, why: 'step' }], [{ cam: 'intake', x: newX, why: 'v3' }]);
    const ap2 = planChange(base, input);
    check('rows on the new axis carry the axis into the plan', ap2.refused.length === 0 && ap2.axes.length === 1 && ap2.rfSeed !== null);

    // What that write did to the air, read afterwards (afterWrite.ts): the one cell the write
    // changed, its angle before read off the old map at the new point, and nothing for the cells
    // the rebuild only laid on the new breakpoints.
    {
        const was = rebuilt[ROW * 16 + c35];
        const rfB = readRfGrid(base), rfA2 = readRfAxes(base);
        const nearI = (axis, v) => axis.reduce((best, x, i) => (Math.abs(x - v) < Math.abs(axis[best] - v) ? i : best), 0);
        const rr = nearI(rfA2.ro, imap.load[ROW]), cc = nearI(rfA2.rpm, 3500);
        const grid = rfB.map(line => line.slice());
        grid[rr][cc] = rfB[rr][cc] * 1.032;
        const aw = afterWriteResult(base, B2, { grid, measured: (r, c) => r === rr && c === cc }, (cam, rpm, ro, from, to) => (cam === 'intake' && rpm === 3500 && from === was && to === want ? 3.5 : null));
        check('after a write that also moved the axis: the result is the one changed cell, from the old map read at 3,500 rpm to the written angle',
            was !== want && aw.cells.length === 1 && aw.cells[0].cam === 'intake' && aw.cells[0].rpm === 3500 && aw.cells[0].from === was && aw.cells[0].to === want,
            JSON.stringify(aw.cells.slice(0, 3)));
        check('...its air change is the corrected kf_rf_soll over the one before the write, beside the simulation\'s', Math.abs(aw.cells[0]?.airPct - 3.2) < 1e-6 && aw.cells[0]?.simPct === 3.5
            && aw.compared === 1 && Math.abs(aw.meanAirPct - 3.2) < 1e-6 && aw.meanSimPct === 3.5, `${aw.meanAirPct} / ${aw.meanSimPct}`);
        const notDriven = afterWriteResult(base, B2, { grid, measured: () => false }, () => 3.5);
        check('...and a cell the driving since has not corrected has no measured number, and no mean is made of it', notDriven.cells.length === 1 && notDriven.cells[0].airPct === null && notDriven.compared === 0 && notDriven.meanAirPct === null);
        const onlyAxis = planChange(base, { vanos: [], rf: [], axes: [{ cam: 'intake', x: newX, why: 'v3' }] });
        const { buffer: bAx } = buildWith(MOCK, onlyAxis);
        check('a write that only laid the map on new breakpoints changed no cell', afterWriteResult(base, u8(bAx), null, () => null).cells.length === 0);
        // The same with the axes as they were.
        const plain = planChange(base, { vanos: [{ cam: 'intake', row: ROW, col: 3, degKw: imap.values[ROW][3] + 4, why: '' }], rf: [] });
        const { buffer: bP } = buildWith(MOCK, plain);
        const awP = afterWriteResult(base, u8(bP), null, () => null);
        check('a write on the axes as they were: the one cell, from its own old angle', awP.cells.length === 1 && awP.cells[0].from === imap.values[ROW][3] && awP.cells[0].to === imap.values[ROW][3] + 4 && awP.cells[0].rpm === oldX[3] && awP.cells[0].airPct === null);
    }

    // Back to "before the test": axis and values together, byte for byte.
    const back = restorePlan(B2, base, 'before the test');
    check('restoring across a moved axis: nothing refused', back.refused.length === 0, JSON.stringify(back.refused));
    check('...the old axis is planned back', back.axes.length === 1 && back.axes[0].after.join() === oldX.join());
    const { buffer: b3, report: rep3 } = buildWith(b2, back, { source: b2, toggles: seeded(b2) });
    check('...the restore build passes the same check', checkBuild(back, B2, u8(b3), rep3).ok);
    check('...and the whole image is the mock again outside the checksum slots', diff(b3, MOCK).length === 0);
}

console.log('\n[a seed with nothing to change writes nothing]');
{
    const none = planChange(base, { vanos: [], rf: [] });
    check('empty plan: no edits, no seed', none.edits.length === 0 && none.rfSeed === null);
    const { buffer } = buildWith(MOCK, none);
    check('...and the build is the mock unchanged', sameBytes(buffer, MOCK));
}


console.log('\n[step 1 result: the λ integrator ratio at a held step]');
{
    const S = [];
    // 3 s on the map at 3100 rpm, RO 20, integrator 1.00; then the step, arrived at t=4000,
    // integrator settling to 1.05 (the cams gave 5 % more air than the table says).
    for (let t = 0; t < 3000; t += 250) S.push({ atMs: t, rpm: 3100 + (t % 500 ? 20 : -20), ro: 20, stft: 1.0, free: true });
    for (let t = 3000; t < 9000; t += 250) S.push({ atMs: t, rpm: 3100, ro: 20.5, stft: t < 5000 ? 1.02 : 1.05, free: false });
    const [r] = stepRatios(S, [{ n: 1, intake: 30, exhaust: null, arrivedAtMs: 4000, leftAtMs: 9000 }], 9000);
    check('a ratio from samples after settling only', r.ratio !== null && Math.abs(r.ratio - 1.05) < 1e-9, String(r.ratio));
    check('...at the step\'s own rpm and RO', Math.round(r.rpm) === 3100 && Math.abs(r.ro - 20.5) < 1e-9);
    const [none] = stepRatios(S.filter(s => !s.free), [{ n: 1, intake: 30, exhaust: null, arrivedAtMs: 4000, leftAtMs: 9000 }], 9000);
    check('no map-side samples at that point: no ratio, and it says why', none.ratio === null && /マップの角度/.test(none.missing));
    const wander = S.map(s => (s.free ? s : { ...s, rpm: 2600 + (s.atMs % 1000) }));
    const [w] = stepRatios(wander, [{ n: 1, intake: 30, exhaust: null, arrivedAtMs: 4000, leftAtMs: 9000 }], 9000);
    check('rpm wandered while held: no ratio, and it says so', w.ratio === null && /回転数/.test(w.missing), w.missing);
    const [short] = stepRatios(S, [{ n: 1, intake: 30, exhaust: null, arrivedAtMs: 8500, leftAtMs: 9000 }], 9000);
    check('too short a hold: no ratio', short.ratio === null && short.heldN < 5);
    // The integrator as the July drives show it: a ramp of ~0.016 a sample (2.35 Hz), then swinging
    // around the answer. Counted from its turn, the mean is the answer; a fixed settling time would
    // have taken the ramp in and come out short.
    const R = [];
    for (let t = 0; t < 4000; t += 425) R.push({ atMs: t, rpm: 3100, ro: 20, stft: 1.0 + (Math.floor(t / 425) % 2 ? 0.006 : -0.006), free: true });
    let v = 1.0, up = true;
    for (let t = 4250; t < 16000; t += 425) {
        v += up ? 0.016 : -0.014;
        if (up && v > 1.062) up = false; else if (!up && v < 1.038) up = true;
        R.push({ atMs: t, rpm: 3100, ro: 20, stft: v, free: false });
    }
    const [rr] = stepRatios(R, [{ n: 1, intake: 30, exhaust: null, arrivedAtMs: 4250, leftAtMs: 16000 }], 16000);
    check('a ramping integrator: counted from its turn, the ratio is the answer (1.05 ± 0.006)', rr.ratio !== null && Math.abs(rr.ratio - 1.05) < 0.006, String(rr.ratio));
    const ramping = R.filter(x => x.free || x.atMs < 6000);
    const [rn] = stepRatios(ramping, [{ n: 1, intake: 30, exhaust: null, arrivedAtMs: 4250, leftAtMs: 6000 }], 6000);
    check('...still ramping when the step ends: no ratio', rn.ratio === null, rn.missing);
    // Full load (D13): the same integrator, held at 3,100 rpm, gives the ratio.
    const full = (sweep) => R.map(x => ({ ...x, ro: 95, rpm: sweep ? 2600 + ((x.atMs % 4250) / 4250) * 1000 : 3100 }));
    const [held] = stepRatios(full(false), [{ n: 1, intake: 30, exhaust: null, arrivedAtMs: 4250, leftAtMs: 16000, at: { rpm: 3100, ro: 95 } }], 16000);
    check('full load held at one rpm: a ratio, as at part load', held.ratio !== null && Math.abs(held.ratio - 1.05) < 0.006 && !held.pull, String(held.ratio));
    // A pull (D13, pullRange.ts): the integrator moves as the DME moves it — 0.0498 a second up while
    // the sensor says lean, 0.0405 down while it says rich. Swinging around a value (up at the full
    // rate, then back) it brackets that value; running one way through the rpm it bounds one side only.
    const UP = 0.0498 * 0.425, DOWN = 0.0405 * 0.425;
    const pulls = (shape) => {
        const out = [];
        for (let k = 0; k < 8; k++) for (let i = 0; i < 12; i++) {
            const free = k < 4, v = shape(free, i);
            out.push({ atMs: k * 6000 + i * 425, rpm: 2700 + i * 70, ro: 95, stft: v, banks: [v, v], free });
        }
        return out;
    };
    const at = { n: 1, intake: 30, exhaust: null, arrivedAtMs: 24000, leftAtMs: 48000, at: { rpm: 3100, ro: 95 } };
    const swing = (mid) => (i) => mid - UP / 2 + (i % 2 ? UP : 0);
    const [pull] = stepRatios(pulls((free, i) => swing(free ? 1.0 : 1.08)(i)), [at], 48000);
    // The range is what is claimed; a middle value is given only when the range is narrow and there
    // were enough pulls (verify:vanos-pull drives the reading against a λ loop made independently).
    check('full load on pulls, the integrator swinging around its value in both: a range on both sides that holds 8 %, and "more air"',
        pull.pull?.loPct !== null && pull.pull?.hiPct !== null && pull.pull.loPct <= 8 && pull.pull.hiPct >= 8 && pull.pull.direction === 'more'
        && (pull.ratio === null || Math.abs(pull.ratio - 1.08) < 0.012),
        `${pull.ratio?.toFixed(3)} (${pull.pull?.loPct} … ${pull.pull?.hiPct} %)`);
    const [climbing] = stepRatios(pulls((free, i) => (free ? swing(1.0)(i) : 1.02 + i * UP)), [at], 48000);
    check('...still climbing through the rpm at the step: "at least", no ratio, and what to drive',
        climbing.ratio === null && climbing.pull?.loPct > 0 && climbing.pull?.hiPct === null && climbing.pull?.direction === 'more' && /以上/.test(climbing.missing) && /ゆっくり回転が上がるギア/.test(climbing.missing), climbing.missing);
    const [rich] = stepRatios(pulls((free, i) => (free ? 1.10 - i * DOWN : swing(1.0)(i))), [at], 48000);
    check('...the map-side integrator falling through the whole pull (July 2026): nothing to compare against, match the full-load VE first',
        rich.ratio === null && /下がり続けていた/.test(rich.missing) && /VE モードで全開の表を合わせる/.test(rich.missing), rich.missing);
}

console.log('\n[which cells: nearest VANOS cell, and the kf_rf_soll cells it reaches]');
{
    const near = nearestVanosCell(base, 'intake', 3150, 19);
    check('3150 rpm, RO 19 % → intake cell at 3100 × 20 %', near.rpm === 3100 && Math.abs(near.ro - 20) < 0.01, `${near.rpm} × ${near.ro}`);
    const reach = reachedRfCells(base, 'intake', near.row, near.col);
    const ax = readRfAxes(base);
    const rpms = [...new Set(reach.map(c => ax.rpm[c.col]))].sort((a, b) => a - b);
    const ros = [...new Set(reach.map(c => +ax.ro[c.row].toFixed(2)))].sort((a, b) => a - b);
    // Intake rpm neighbours of 3100 are 2900 and 4000; RO neighbours of 20 are 15 and 25.
    check('reach is strictly between the neighbouring rpm breakpoints (2900, 4000)', rpms.join() === '3100,3900', rpms.join());
    check('...and strictly between the neighbouring RO breakpoints (15, 25)', ros.join() === '20', ros.join());
    const edge = reachedRfCells(base, 'intake', 15, 15);
    check('the last breakpoint reaches to the end of the table (clamped lookup)', edge.some(c => ax.rpm[c.col] === 7900) && edge.some(c => ax.ro[c.row] > 99));

    // The two openings (opening.ts, 2026-12-27). The DME reads the cam's map with AQ_REL and
    // kf_rf_soll with AQ_REL ÷ factor(rpm), so the kf_rf_soll cells a changed cam cell reaches are
    // the ones where the cam's target really moves: found here by moving the one byte in a copy of
    // the image and reading the target at every kf_rf_soll cell's rpm and (row × factor), not by
    // the rule under test.
    const f = readRoFactor(base);
    check('the image holds the factor between the two openings: 12 points, 0.70 at 900 rpm up to 1.00 from 2,400 rpm',
        !!f && f.rpm.join() === '900,1100,1300,1400,1600,1800,2100,2400,3000,3900,7000,8000'
        && f.values.map(v => v.toFixed(2)).join() === '0.70,0.70,0.75,0.80,0.85,0.90,0.95,1.00,1.00,1.00,1.00,1.00', JSON.stringify(f));
    const vx = readVanosAxes(base, 'intake');
    const moved = (row, col) => {
        const img = base.slice();
        const at = VANOS_MAP_LAYOUT.intake.data + row * 16 + col;
        img[at] = (img[at] + 10) & 0xFF;
        const was = readVanosMap(base, 'intake'), now = readVanosMap(img, 'intake');
        return ax.ro.flatMap((ro, r) => ax.rpm.flatMap((rpm, c) => {
            const d = vanosMapTarget(now, rpm, ro * factorAt(f, rpm)) - vanosMapTarget(was, rpm, ro * factorAt(f, rpm));
            return Math.abs(d) > 1e-9 ? [{ row: r, col: c, weight: d / 10 }] : [];
        }));
    };
    const key = (c) => `${c.row}:${c.col}`;
    const same = (a, b) => a.length === b.length && a.every(x => { const y = b.find(z => key(z) === key(x)); return y && Math.abs(y.weight - x.weight) < 1e-6; });
    const lowCol = vx.rpm.indexOf(1800), lowRow = vx.ro.findIndex(r => Math.abs(r - 1.2) < 0.01);
    const low = reachedRfCells(base, 'intake', lowRow, lowCol), lowTruth = moved(lowRow, lowCol);
    const lowRows = [...new Set(low.map(c => +ax.ro[c.row].toFixed(2)))].join(' ');
    check('below 2,400 rpm the reach is the kf_rf_soll cells where the cam really moves (intake 1,800 rpm × RO 1.2: the cam is there at kf_rf_soll\'s row × 0.90)',
        lowCol >= 0 && lowRow >= 0 && low.length > 0 && same(low, lowTruth), `kf_rf_soll rows ${lowRows}; ${low.length} cells, by moving the byte ${lowTruth.length}`);
    const oneOpening = ax.ro.flatMap((ro, r) => ax.rpm.flatMap((rpm, c) => (ro > vx.ro[lowRow - 1] && ro < vx.ro[lowRow + 1] && rpm > vx.rpm[lowCol - 1] && rpm < vx.rpm[lowCol + 1] ? [key({ row: r, col: c })] : [])));
    check('...which is not the cells with the same RO number (the reading until 2026-12-27)', oneOpening.join() !== low.map(key).join(),
        `same-number rows ${[...new Set(oneOpening.map(k => +ax.ro[+k.split(':')[0]].toFixed(2)))].join(' ')}`);
    const hiTruth = moved(near.row, near.col);
    check('from 2,400 rpm up nothing changes: the reach at 3,100 rpm × RO 20 is still the cells where the cam moves', same(reach, hiTruth), `${reach.length} cells`);
}

console.log('\n[rows to a plan: the ratio reaches every cell, and disagreements refuse]');
{
    const rows = [
        { id: 'a', cam: 'intake', row: 10, col: 9, degKw: 30, ratio: 1.04, why: 'step 1' },
        { id: 'b', cam: 'exhaust', row: 10, col: 7, degKw: 15, ratio: 1.04, why: 'step 1' },
    ];
    const { input, refused } = rowsToInput(base, rows);
    check('same ratio from both cams over shared cells: no refusal', refused.length === 0);
    const reachA = reachedRfCells(base, 'intake', 10, 9).length;
    check('the rf cells are the union of both reaches', input.rf.length >= reachA);
    const p = planChange(base, input);
    check('...and plan without refusals', p.refused.length === 0 && p.rfSeed !== null, JSON.stringify(p.refused[0]));
    const bad = rowsToInput(base, [rows[0], { ...rows[1], ratio: 0.97 }]);
    check('intake and exhaust, measured apart, giving one rf cell different ratios: refused, naming it', bad.refused.some(r => r.what.startsWith('kf_rf_soll[') && /吸気と排気の両方/.test(r.why)));
    // Two neighbouring cells of one cam with different measured ratios (they are never equal on a
    // car): written together, the rf cells between them take both shares (2026-12-23).
    const two = [
        { id: 'c', cam: 'intake', row: 10, col: 9, degKw: 30, ratio: 1.04, why: 'cell c' },
        { id: 'd', cam: 'intake', row: 10, col: 10, degKw: 28, ratio: 1.02, why: 'cell d' },
    ];
    const both = rowsToInput(base, two);
    const rc = reachedRfCells(base, 'intake', 10, 9), rd = reachedRfCells(base, 'intake', 10, 10);
    const shared = rc.filter(x => rd.some(y => y.row === x.row && y.col === x.col));
    const sumOk = shared.every(x => {
        const y = rd.find(z => z.row === x.row && z.col === x.col);
        const got = both.input.rf.find(z => z.row === x.row && z.col === x.col)?.ratio;
        return x.weight + y.weight <= 1 + 1e-9 && Math.abs(got - (1 + x.weight * 0.04 + y.weight * 0.02)) < 1e-9;
    });
    check('two neighbouring cells of one cam with different ratios: not refused; a shared rf cell is 1 + Σ weight × (ratio − 1)', both.refused.length === 0 && shared.length > 0 && sumOk
        && planChange(base, both.input).refused.length === 0, `${shared.length} shared rf cells`);
    const alone = rowsToInput(base, [two[0]]).input.rf;
    check('...and an rf cell only one of them reaches is as it was for that cell alone', rc.filter(x => !rd.some(y => y.row === x.row && y.col === x.col))
        .every(x => Math.abs(both.input.rf.find(z => z.row === x.row && z.col === x.col).ratio - alone.find(z => z.row === x.row && z.col === x.col).ratio) < 1e-12));
    const noRatio = rowsToInput(base, [{ ...rows[0], ratio: null }]);
    check('a row without a ratio: refused', noRatio.refused.length === 1 && noRatio.input.rf.length === 0);
}

console.log('\n[restore targets kept small: snapshot and back]');
{
    const snap = snapshotTables(base, '2026-12-18T00:00:00Z');
    check('three tables in under 2 KB (under 4 KB as hex)', snap.hex.length < 4096, String(snap.hex.length));
    const back = withTables(B, snap);
    check('the built image with the snapshot laid back is the mock\'s tables', back && tablesFingerprint(back) === tablesFingerprint(base));
    check('a damaged snapshot is refused, not half-applied', withTables(B, { ...snap, hex: snap.hex.slice(0, -2) + 'zz' }) === null
        && withTables(B, { ...snap, fingerprint: 'deadbeef' }) === null);
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
