/**
 * A simulation file (vanos-estimate/2) for the mock BIN, as the desk would send it into the session's
 * notebook, and the truth the simulated car really has.
 *
 * Shaped like the desk's version 5 (2026-12-21): a block of neighbouring part-load cells of one cam,
 * each tested in 5-degree steps from the car's angle towards the proposal, and one full-load cell.
 * Chosen so every verdict of the comparison has a case:
 *
 *   intake   A  3,100 rpm · RO 30   +10°   the simulation is right (inside its range)
 *            D  2,700 rpm · RO 20   +10°   the simulation is too small (above its range)
 *            E  3,100 rpm · RO 45   +5°    a small effect
 *            F  2,700 rpm · RO 30   +10°   the simulation is too large (below its range)
 *            G  3,100 rpm · RO 20   +5°    almost no effect, as the simulation says
 *            H  3,500 rpm · RO 30   +15°   exactly 15 degrees from the car's map, whose own RO axis
 *                                          says 29.9988 there (the map reads 14.9994°: the plan must
 *                                          still be armed — the seven cells of version 5 that were
 *                                          refused, 2026-12-21)
 *   exhaust  B  2,400 rpm · RO 20   −10°   the simulation has the direction wrong (reversed)
 *            B2 2,400 rpm · RO 30   −5°    no effect, as the simulation says
 *   intake   C  3,700 rpm · RO 85   +10°   full load, driven as full-throttle accelerations (the
 *                                          pedal on the floor opens the throttle fully only from
 *                                          about 3,400 rpm: car.mjs)
 *
 * Every test angle is within 15 degrees of the car's own map at its point.
 *
 * Angles in the file are DS2 display values (intake °KW = display − 70, exhaust °KW = 128 − display).
 */
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { CHANGE_TABLES } from '../../src/lib/vanos/change.ts';
import { readVanosMap, vanosMapTarget } from '../../src/lib/vanos/vanosMaps.ts';
import { degKwToDisplay } from '../../src/lib/vanos/estimate.ts';
import { ONE_OPENING, mapRoAt, readRoFactor } from '../../src/lib/vanos/opening.ts';
import { truthModel } from './car.mjs';

const sha = (b) => createHash('sha256').update(b).digest('hex');
const hex = (u8) => Buffer.from(u8).toString('hex');
const SHA0 = (s) => sha(Buffer.from(s));

function tableBytes(image, g, cell) {
    const axes = image.slice(g.x, g.x + g.axisBytes);
    const data = image.slice(g.data, g.data + g.rows * g.cols * cell);
    return {
        address: g.data, length: data.length, axis_x_address: g.x, axis_y_address: g.x + (g.name === 'kf_rf_soll' ? 40 : 32),
        axes_hex: hex(axes), bytes_hex: hex(data), sha256: sha(data),
    };
}

function map16(image, cam) {
    const m = readVanosMap(image, cam);
    return { x_axis: m.rpm, y_axis: m.load.map(v => +v.toFixed(4)), values: m.values.map(r => r.map(v => degKwToDisplay(cam, v))) };
}

/** The cells: the proposal's move from the car's angle (°KW), what the simulation expects at each
 *  5-degree step ([min, max] %), and what the car really does at the cell (fraction of air per °KW
 *  away from the BASE map; 0 = no bump of its own, only what reaches it from its neighbours). */
export const CELLS = [
    { id: 'A', cam: 'intake', rpm: 3100, ro: 30, move: 10, expected: [[2, 4], [5, 8]], truthK: 0.006 },
    { id: 'B', cam: 'exhaust', rpm: 2400, ro: 20, move: -10, expected: [[1, 2], [2, 4]], truthK: 0.0025 },
    { id: 'D', cam: 'intake', rpm: 2700, ro: 20, move: 10, expected: [[0.5, 1.5], [1, 3]], truthK: 0.006 },
    { id: 'E', cam: 'intake', rpm: 3100, ro: 45, move: 5, expected: [[0.5, 2]], truthK: 0.002 },
    { id: 'F', cam: 'intake', rpm: 2700, ro: 30, move: 10, expected: [[3, 5], [6, 9]], truthK: 0 },
    { id: 'G', cam: 'intake', rpm: 3100, ro: 20, move: 5, expected: [[0, 1.5]], truthK: 0 },
    { id: 'H', cam: 'intake', rpm: 3500, ro: 30, move: 15, expected: [[1, 2.5], [2, 5], [3, 7]], truthK: 0.003 },
    { id: 'I', cam: 'intake', rpm: 3500, ro: 20, move: 5, expected: [[0, 1.5]], truthK: 0 },
    { id: 'J', cam: 'intake', rpm: 3500, ro: 45, move: 5, expected: [[0, 1.5]], truthK: 0 },
    { id: 'B2', cam: 'exhaust', rpm: 2400, ro: 30, move: -5, expected: [[-1, 1]], truthK: 0 },
    { id: 'C', cam: 'intake', rpm: 3700, ro: 85, move: 10, expected: [[1.5, 4], [3, 7]], truthK: 0.005 },
];
/** The cell's test steps, °KW from the car's angle: 5 degrees at a time up to the proposal. */
export const stepsOf = (c) => Array.from({ length: Math.ceil(Math.abs(c.move) / 5) }, (_, i) => Math.sign(c.move) * Math.min(Math.abs(c.move), 5 * (i + 1)));

// Full load is driven at RO 92 and more (the throttle wide open); its truth sits there.
export const TRUTH = truthModel(CELLS.filter(c => c.truthK).map(c => ({ rpm: c.rpm, ro: c.ro >= 85 ? 92 : c.ro, [c.cam === 'intake' ? 'kI' : 'kE']: c.truthK })),
    process.env.SIM_TRUTH || 'narrow');

/** Moves of the proposal (display units added to the car's map) — what the desk proposes to write. */
export const MOVE_MAX_RO = 12;

/** `cells`: the file's test cells, when not the campaign's own (`CELLS`; verify:vanos-daily gives a
 *  file that reaches down into the ordinary drive).
 *  `ve`: the file carries the VE table's bytes too (`base.tables.kf_rf_soll`), as the PC writes from
 *  version 6; without it, the version 5 the PC wrote until 2026-12-23. `axis`: the file moves the
 *  intake map's breakpoint as the real one does (`AXIS_MOVE`); false for a file that keeps the car's. */
export const AXIS_MOVE = { removed: 7000, added: 3500 };

export function buildEstimate(image, session, { ve = false, axis = true, cells: CELLS_ = CELLS, stock = null, camAlone = null } = {}) {
    const carSha = sha(image);
    const maps = {};
    for (const cam of ['intake', 'exhaust']) {
        const car = map16(image, cam);
        // The real file moves the intake map's last breakpoint to where the test cells are: 7,000 rpm
        // out, 3,500 rpm in (the car's map has no column between 3,100 and 4,000). The car's map on
        // those breakpoints is the map read there, the way the DME interpolates it.
        const out = cam === 'intake' && axis ? AXIS_MOVE : null;
        if (out && car.x_axis.includes(out.removed) && !car.x_axis.includes(out.added)) {
            const x = [...car.x_axis.filter(v => v !== out.removed), out.added].sort((p, q) => p - q);
            const m = readVanosMap(image, cam);
            const on = { x_axis: x, y_axis: car.y_axis, values: m.load.map(ro => x.map(rpm => degKwToDisplay(cam, Math.round(vanosMapTarget(m, rpm, ro))))) };
            maps[cam] = { car, car_on_proposal_axis: on, proposal: { ...on, values: on.values.map(r => r.slice()) }, axis_removed: [out.removed], axis_added: [out.added] };
            continue;
        }
        const proposal = { ...car, values: car.values.map(r => r.slice()) };
        maps[cam] = { car, car_on_proposal_axis: car, proposal, axis_removed: [], axis_added: [] };
    }
    const m = { intake: readVanosMap(image, 'intake'), exhaust: readVanosMap(image, 'exhaust') };
    // As the PC's program writes it (OpenWAM LightVE vanos_estimate.py `angle()`): a row's and a
    // cell's `ro` is kf_rf_soll's opening, and the car's angle there is the map read at that opening
    // times the DME's factor at the engine speed (src/lib/vanos/opening.ts). Until 2026-12-27 this
    // file read the map at `ro` itself, which is the same only from 2,400 rpm up.
    const f = readRoFactor(image) ?? ONE_OPENING;
    const carKw = (cam, rpm, ro) => Math.round(vanosMapTarget(m[cam], rpm, mapRoAt(f, rpm, ro)));
    const cells = CELLS_.map(c => {
        const kw = carKw(c.cam, c.rpm, c.ro);
        const other = c.cam === 'intake' ? 'exhaust' : 'intake';
        const car_angles = { [c.cam]: degKwToDisplay(c.cam, kw), [other]: degKwToDisplay(other, carKw(other, c.rpm, c.ro)) };
        return {
            rpm: c.rpm, ro: c.ro, cam: c.cam, hold_ro_min: c.ro >= 85 ? 85 : c.ro - 2,
            hold: c.ro >= 85 ? 'pull' : 'hold',
            car_angles,
            steps: [
                { angle_display: degKwToDisplay(c.cam, kw), role: 'reference', expected: null },
                ...stepsOf(c).map((d, i) => ({
                    angle_display: degKwToDisplay(c.cam, kw + d), role: 'test',
                    expected: {
                        min_pct: c.expected[i][0], max_pct: c.expected[i][1], how: 'C2 and D2, reverse flow 0.5 and 1',
                        by: [{ setting: 'C2', reverse_flow: 1, pct: c.expected[i][0] }, { setting: 'D2', reverse_flow: 1, pct: c.expected[i][1] }],
                    },
                })),
                { angle_display: degKwToDisplay(c.cam, kw), role: 'reference', expected: null },
            ],
        };
    });
    // results: the proposal's gain at the proposal's angles of each cell, per RO row, for the check list.
    // `stock`: points the file computed at the car's own angles and proposes no change for (the real
    // sixth file has 25 of them below its test cells): a value in the results, no test cell.
    const rpm = [...new Set([...CELLS_.map(c => c.rpm), ...(stock?.rpm ?? [])])].sort((x, y) => x - y);
    const ros = [...new Set([...CELLS_.map(c => (c.ro >= 85 ? 85.01 : c.ro)), ...(stock?.ro ?? [])])].sort((x, y) => x - y);
    const atStock = (r, ro) => !!stock && stock.rpm.includes(r) && stock.ro.includes(ro);
    const at = (r, ro, cam) => CELLS_.find(x => x.rpm === r && Math.abs((x.ro >= 85 ? 85.01 : x.ro) - ro) < 0.1 && (!cam || x.cam === cam));
    // `camAlone(setting, ro, rpm)`: what the file says one cam moved alone gains there, % per cam
    // ({ intake, exhaust }), or nothing where it computed none (the rows' `cam_alone_gain_pct`).
    const alone = (setting, ro, cam) => rpm.map(r => camAlone(setting, ro, r)?.[cam] ?? null);
    const rows = [];
    for (const setting of ['C2', 'D2']) {
        for (const ro of ros) {
            const gain = rpm.map(r => { const c = at(r, ro); return c ? c.expected.at(-1)[setting === 'C2' ? 0 : 1] : atStock(r, ro) ? 0 : null; });
            const angles = rpm.map(r => {
                const i = carKw('intake', r, ro) + (at(r, ro, 'intake')?.move ?? 0);
                const e = carKw('exhaust', r, ro) + (at(r, ro, 'exhaust')?.move ?? 0);
                return [degKwToDisplay('intake', i), degKwToDisplay('exhaust', e)];
            });
            rows.push({
                setting, reverse_flow: 1, ro, base_pct: rpm.map(() => 90), compare_gain_pct: null, proposal_gain_pct: gain, proposal_angles: angles,
                ...(camAlone ? { cam_alone_gain_pct: { intake: alone(setting, ro, 'intake'), exhaust: alone(setting, ro, 'exhaust') } } : {}),
            });
        }
    }
    return {
        schema: 'vanos-estimate/2',
        identity: {
            version: ve ? 6 : 5, made: '2026-12-22T03:00:00Z', previous: null, title: 'simulated campaign fixture',
            asked: 'the workflow simulation', request: { file: 'tuner.json', sha256: SHA0('req') },
            sources: [{ file: 'car.bin', sha256: carSha }], exporter: { file: 'vanos_estimate.py', sha256: SHA0('exp') },
            code: [{ file: 'light_ve.cpp', sha256: SHA0('code') }], kernel: { exe: 'light_ve.exe', sha256: SHA0('k') },
            settings: { C2: 'C2', D2: 'D2' }, common_args: '--sim',
            session: {
                id: session.id, seq: session.seq, label: `#${session.seq}`, status: 'draft', car_image_sha256: carSha,
                car_image_source: 'base', attach: 'this', to: { id: session.id, seq: session.seq }, why: 'workflow simulation',
            },
        },
        writable: true, not_writable_because: null,
        base: {
            vanos_source: { file: 'car.bin', sha256: carSha },
            tables: {
                KF_EVAN1_SOLL: tableBytes(image, CHANGE_TABLES.KF_EVAN1_SOLL, 1),
                KF_AVAN1_SOLL: tableBytes(image, CHANGE_TABLES.KF_AVAN1_SOLL, 1),
                ...(ve ? { kf_rf_soll: tableBytes(image, CHANGE_TABLES.kf_rf_soll, 2) } : {}),
            },
        },
        maps, compare: null,
        results: { meaning: 'gain of inlet air at the proposal angles, %', rpm, rows },
        test: { what: 'cam steps, 5 degrees at a time, at the cells the proposal moves', move_max_ro: MOVE_MAX_RO, cells },
        missing_runs: [], limits: ['fixture for the workflow simulation'],
    };
}

/** The notebook entry the desk writes (what the page's notebook reads the file from). */
export function notebookEntry(est, session) {
    const raw = Buffer.from(JSON.stringify(est));
    return {
        id: '00000000-0000-4000-8000-000000000001', sessionId: session.id, at: Date.UTC(2026, 11, 21), by: 'desk',
        body: {
            kind: 'estimate', schema: 'vanos-estimate/2', version: est.identity.version, title: est.identity.title,
            sha256: sha(raw), bytes: raw.length, base: est.identity.session.car_image_sha256, attach: 'this',
            gz: gzipSync(raw, { level: 9 }).toString('base64'),
        },
    };
}

export { sha };
