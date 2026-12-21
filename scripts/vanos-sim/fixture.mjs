/**
 * A simulation file (vanos-estimate/2) for the mock BIN, as the desk would send it into the session's
 * notebook, and the truth the simulated car really has.
 *
 * Five test cells, chosen so every verdict of the comparison has a case:
 *
 *   A  intake,  3,100 rpm, RO 30 — the simulation is right (inside its range)
 *   B  exhaust, 2,400 rpm, RO 20 — the simulation has the direction wrong (reversed)
 *   D  intake,  2,700 rpm, RO 20 — the simulation is too small (above its range)
 *   E  intake,  3,100 rpm, RO 45 — part load, at the very angles cell C tests at full load (the
 *      cam controller arms a full-load step only where the same angle was compared at part load)
 *   C  intake,  3,100 rpm, RO 85 — full load, driven as full-throttle accelerations
 *
 * Every test angle is within 15 degrees of the car's own map at its point (the cam controller
 * refuses a plan that is not; until 2026-12-21 cell C asked for +20 degrees).
 *
 * Angles in the file are DS2 display values (intake °KW = display − 70, exhaust °KW = 128 − display).
 */
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { CHANGE_TABLES } from '../../src/lib/vanos/change.ts';
import { readVanosMap, vanosMapTarget } from '../../src/lib/vanos/vanosMaps.ts';
import { degKwToDisplay } from '../../src/lib/vanos/estimate.ts';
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

/** The cells, and what the car really does there (fraction of air per °KW away from the BASE map). */
export const CELLS = [
    { id: 'A', cam: 'intake', rpm: 3100, ro: 30, testsDeg: [6, 12], expected: [[3, 6], [6, 11]], truthK: 0.008 },
    { id: 'B', cam: 'exhaust', rpm: 2400, ro: 20, testsDeg: [-7, -14], expected: [[2, 4], [4, 7]], truthK: 0.0025 },
    { id: 'D', cam: 'intake', rpm: 2700, ro: 20, testsDeg: [8], expected: [[2, 4]], truthK: 0.009 },
    { id: 'E', cam: 'intake', rpm: 3100, ro: 45, testsDeg: [-1, 6], expected: [[-1, 0.5], [1, 3]], truthK: 0.003 },
    { id: 'C', cam: 'intake', rpm: 3100, ro: 85, testsDeg: [7, 14], expected: [[2, 5], [5, 9]], truthK: 0.005 },
];

// Full load is driven at RO 92 (the throttle wide open); its truth sits there.
export const TRUTH = truthModel(CELLS.map(c => ({ rpm: c.rpm, ro: c.ro >= 85 ? 92 : c.ro, [c.cam === 'intake' ? 'kI' : 'kE']: c.truthK })),
    process.env.SIM_TRUTH || 'narrow');

/** Moves of the proposal (display units added to the car's map) — what the desk proposes to write. */
export const MOVE_MAX_RO = 12;

export function buildEstimate(image, session) {
    const carSha = sha(image);
    const maps = {};
    for (const cam of ['intake', 'exhaust']) {
        const car = map16(image, cam);
        const proposal = { ...car, values: car.values.map(r => r.slice()) };
        maps[cam] = { car, car_on_proposal_axis: car, proposal, axis_removed: [], axis_added: [] };
    }
    const m = { intake: readVanosMap(image, 'intake'), exhaust: readVanosMap(image, 'exhaust') };
    const cells = CELLS.map(c => {
        const kw = Math.round(vanosMapTarget(m[c.cam], c.rpm, c.ro));
        const other = c.cam === 'intake' ? 'exhaust' : 'intake';
        const car_angles = { [c.cam]: degKwToDisplay(c.cam, kw), [other]: degKwToDisplay(other, Math.round(vanosMapTarget(m[other], c.rpm, c.ro))) };
        return {
            rpm: c.rpm, ro: c.ro, cam: c.cam, hold_ro_min: c.ro >= 85 ? 85 : c.ro - 2,
            hold: c.ro >= 85 ? 'pull' : 'hold',
            car_angles,
            steps: [
                { angle_display: degKwToDisplay(c.cam, kw), role: 'reference', expected: null },
                ...c.testsDeg.map((d, i) => ({
                    angle_display: degKwToDisplay(c.cam, kw + d), role: 'test',
                    expected: {
                        min_pct: c.expected[i][0], max_pct: c.expected[i][1], how: 'C2 and D2, reverse flow 0.5 and 1',
                        by: [{ setting: 'C2', reverse_flow: 1, pct: c.expected[i][0] }, { setting: 'D2', reverse_flow: 1, pct: c.expected[i][1] }],
                    },
                })),
            ],
        };
    });
    // results: the proposal's gain at the test angles of each cell, per RO row, for the check list.
    const rpm = [2400, 2700, 3100];
    const rows = [];
    for (const setting of ['C2', 'D2']) {
        for (const ro of [20, 30, 45, 85.01]) {
            const gain = rpm.map(r => {
                const c = CELLS.find(x => x.rpm === r && Math.abs(x.ro - ro) < 0.1);
                return c ? c.expected[0][setting === 'C2' ? 0 : 1] : null;
            });
            const angles = rpm.map(r => {
                const c = CELLS.find(x => x.rpm === r && Math.abs(x.ro - ro) < 0.1);
                const i = Math.round(vanosMapTarget(m.intake, r, ro)) + (c?.cam === 'intake' ? c.testsDeg[0] : 0);
                const e = Math.round(vanosMapTarget(m.exhaust, r, ro)) + (c?.cam === 'exhaust' ? c.testsDeg[0] : 0);
                return [degKwToDisplay('intake', i), degKwToDisplay('exhaust', e)];
            });
            rows.push({ setting, reverse_flow: 1, ro, base_pct: rpm.map(() => 90), compare_gain_pct: null, proposal_gain_pct: gain, proposal_angles: angles });
        }
    }
    return {
        schema: 'vanos-estimate/2',
        identity: {
            version: 4, made: '2026-12-21T03:00:00Z', previous: null, title: 'simulated campaign fixture',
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
            },
        },
        maps, compare: null,
        results: { meaning: 'gain of inlet air at the proposal angles, %', rpm, rows },
        test: { what: 'cam steps at five cells', move_max_ro: MOVE_MAX_RO, cells },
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
