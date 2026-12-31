/**
 * VANOS — the cam work's shell (Motion M1, 2026-12-18): the estimate file, the record, the mode.
 *
 *   the schema    src/lib/vanos/vanos_estimate.schema.json is OpenWAM's, byte for byte apart from
 *                 line endings —
 *                 Source/LightVE/estimate/vanos_estimate.schema.json — when that checkout sits beside
 *                 this one; the validator reads every keyword the schema uses and refuses any other;
 *   the file      a synthetic estimate parses; each kind of wrong file is refused with a reason;
 *   the angles    intake °KW = display − 70, exhaust °KW = 128 − display, both ways;
 *   the base      the tables the estimate was computed on are found in an image byte for byte, and a
 *                 changed data byte, a moved breakpoint and a short image are each told apart;
 *   the record    the VANOS profile is the VE list with the cam telegram on every sample, on the fast
 *                 list and on the fallback, and VE itself still reads it one sample in eight;
 *   the registry  VANOS is ACW only, with its own tab second and no WRITE rows.
 *
 * And when OpenWAM-data's v1 estimate is on this PC, this validator agrees with Python's jsonschema
 * that it is valid. That file is read, never copied: the car's tables stay out of this repository.
 * Everything else here is synthetic.
 *
 *     node --experimental-strip-types --import ./scripts/ts-resolve.mjs scripts/verify-vanos.mjs
 */
import { existsSync, readFileSync } from 'node:fs';
import {
    parseEstimate, checkBase, baseMatches, displayToDegKw, degKwToDisplay, anglesAgree, BASE_TABLES,
} from '../src/lib/vanos/estimate.ts';
import { validate } from '../src/lib/vanos/jsonSchema.ts';
import { LOG_PROFILES, VANOS_CAM_READ_NAME, VANOS_SPEED_READ_NAME, selectableModes } from '../src/lib/log-engine/logProfile.ts';
import { FEATURES, MODE_TABS, MODE_WRITES, featureEnabled } from '../src/lib/features.ts';

import { followPlanFor } from '../src/lib/vanos/estimateV2.ts';
import { readVanosMap } from '../src/lib/vanos/vanosMaps.ts';
import { drivenSource, drivenTestCells } from '../src/lib/vanos/drivenCells.ts';
import { inBox, inCellPlace } from '../src/lib/vanos/follow.ts';

let failed = 0;
function check(name, ok, detail = '') {
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  (${detail})` : ''}`);
    if (!ok) failed++;
}

const here = new URL('.', import.meta.url);
const vendored = new URL('../src/lib/vanos/vanos_estimate.schema.json', here);
const schema = JSON.parse(readFileSync(vendored, 'utf8'));

console.log('[the schema]');
{
    const upstream = new URL('../../OpenWAM/Source/LightVE/estimate/vanos_estimate.schema.json', here);
    if (existsSync(upstream)) {
        // Line endings aside: OpenWAM's checkout turns LF into CRLF (core.autocrlf), and that is git's
        // doing, not a change to the schema. Every other byte must agree.
        const lf = u => readFileSync(u, 'utf8').replace(/\r\n/g, '\n');
        check('the vendored schema is the same as OpenWAM\'s, byte for byte apart from line endings',
            lf(upstream) === lf(vendored));
    } else {
        console.log('  SKIP  OpenWAM is not beside this checkout; the copy is not compared');
    }
    let threw = '';
    try { validate({}, { type: 'object', not: {} }); } catch (e) { threw = e.message; }
    check('a keyword the validator does not read is refused, not skipped', /not one this validator reads/.test(threw), threw);
    let walked = true;
    try { validate({}, schema); } catch (e) { walked = false; console.log('   ', e.message); }
    check('every keyword in the schema is one the validator reads', walked);
}

// ── A synthetic estimate and the image it describes ──────────────────────────────────────────────
// Addresses as the MSS54HP 0401 calibration lays the three tables out; the bytes are made up.
const LAYOUT = {
    KF_EVAN1_SOLL: { x: 0x18D0, nx: 16, y: 0x18F0, ny: 16, data: 0x1910, length: 256 },
    KF_AVAN1_SOLL: { x: 0x1BF6, nx: 16, y: 0x1C16, ny: 16, data: 0x1C36, length: 256 },
    kf_rf_soll: { x: 0xD2FE, nx: 20, y: 0xD326, ny: 24, data: 0xD356, length: 960 },
};
let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) & 0xff;
const image = new Uint8Array(0x10000).map(() => rnd());
const hex = (from, n) => Buffer.from(image.subarray(from, from + n)).toString('hex');
const sha = '0'.repeat(64);
const grid = v => Array.from({ length: 16 }, () => Array(16).fill(v));
const angle = (cam, display) => ({ display, degkw: displayToDegKw(cam, display) });
const vanosMap = () => ({ x_axis: Array(16).fill(1000), y_axis: Array(16).fill(10), stock: grid(0), proposal: grid(5), steps: [grid(5)] });

function synthetic() {
    const tables = {};
    for (const [name, L] of Object.entries(LAYOUT)) {
        tables[name] = {
            address: L.data, length: L.length, axis_x_address: L.x, axis_y_address: L.y,
            axes_hex: hex(L.x, 2 * L.nx) + hex(L.y, 2 * L.ny), bytes_hex: hex(L.data, L.length), sha256: sha,
        };
    }
    return {
        schema: 'vanos-estimate/1',
        identity: {
            version: 1, made: '2026-12-18T00:00:00Z', previous: null, changes_from_previous: [],
            kernel: { file: 'kernel', sha256_used: 'abcdef0123456789', sha256_now: sha },
            topology: 'synthetic', settings: { cycles: '40' },
            atmosphere: { pressure_mbar: 1013, intake_temp_c: 20 },
            proposal: { folder: 'synthetic', proposal_sha256: sha, cells_sha256: sha, decision: 'synthetic', made: '2026-12-17' },
            exporter: 'verify-vanos',
        },
        angle_units: {
            intake: { degkw_equals: 'display - 70' }, exhaust: { degkw_equals: '128 - display' }, note: '',
        },
        base: { vanos_source: { file: 'a.bin', sha256: sha }, fill_source: { file: 'b.json', sha256: sha }, tables },
        window_deg: 15,
        vanos: {
            maps: { intake: vanosMap(), exhaust: vanosMap() },
            cells: [{ map: 'exhaust', rpm: 3100, row_pct: 100, stock: angle('exhaust', 87), proposal: angle('exhaust', 85), steps: [angle('exhaust', 85)], beyond_window: false }],
            step_count: 1,
        },
        fill: {
            x_axis: Array(20).fill(0), y_axis: Array(24).fill(0), estimate_rule: 'synthetic',
            cells: [{
                rpm: 3100, ro: 100, table_pct: 60,
                angles: { stock: { intake: 70, exhaust: 87 }, proposal: { intake: 76, exhaust: 85 }, steps: [{ intake: 76, exhaust: 85 }] },
                estimate: {
                    proposal: { C2: { inlet_gain_pct: 2.5, estimate_pct: 62.5, converged: true, run_folder: 'x' } },
                    steps: [{ status: 'same_as_proposal' }],
                },
                direction: 'up', write_candidate_pct: 62.5,
            }],
        },
        reference_candidates: [{ setting: 'x', rpm: 3100, ro: 100, intake_display: 100, exhaust_display: 128, inlet_pct: 80, stock_inlet_pct: 61, ratio: 1.3, use: 'reference_only' }],
        transitions: [{ map: 'exhaust', row_pct: 85, from_rpm: 3000, to_rpm: 3100, delta_deg: 40, stock_delta_deg: 5, demand_deg_per_s: { gear4: 111 }, dme_dmax_deg_per_s: 1000, dme_target_limited: false, actuator_follows: 'unknown' }],
        band_estimates: { status: 'not_computed' },
        trust: { verified_on_car: [], untrusted: [{ rpm_from: 2100, rpm_to: 3100, reason: 'synthetic' }] },
        pending: { step_estimate_runs: 4, note: '' },
    };
}

console.log('\n[the file]');
{
    const good = parseEstimate(JSON.stringify(synthetic()));
    check('a synthetic estimate parses', good.ok, good.ok ? '' : good.errors.join('; '));
    const refused = (name, mutate, pattern) => {
        const e = synthetic(); mutate(e);
        const r = parseEstimate(JSON.stringify(e));
        check(name, !r.ok && r.errors.some(x => pattern.test(x)), r.ok ? 'accepted' : r.errors.join('; '));
    };
    refused('another schema version is refused', e => { e.schema = 'vanos-estimate/2'; }, /^\/schema: must be/);
    refused('an unknown key is refused', e => { e.identity.note = 'x'; }, /"note" is not allowed/);
    refused('a missing key is refused', e => { delete e.pending; }, /missing "pending"/);
    refused('a malformed sha256 is refused', e => { e.base.vanos_source.sha256 = 'XYZ'; }, /does not match/);
    refused('a VANOS map with 15 rows is refused', e => { e.vanos.maps.intake.stock.pop(); }, /fewer than 16/);
    refused('a map cell that is a string is refused', e => { e.vanos.maps.intake.stock[0][0] = '5'; }, /expected number/);
    refused('a window over 30° is refused', e => { e.window_deg = 45; }, /above 30/);
    refused('reference candidates that claim more than reference are refused', e => { e.reference_candidates[0].use = 'write'; }, /must be "reference_only"/);
    refused('an exhaust angle unit written the other way round is refused', e => { e.angle_units.exhaust.degkw_equals = 'display - 128'; }, /must be "128 - display"/);
    const notJson = parseEstimate('{');
    check('a file that is not JSON is refused', !notJson.ok && /not JSON/.test(notJson.errors[0]));
}

console.log('\n[the angles]');
{
    check('intake display 140 is 70 °KW', displayToDegKw('intake', 140) === 70);
    check('exhaust display 100 is 28 °KW', displayToDegKw('exhaust', 100) === 28);
    check('exhaust display 128 is 0 °KW', displayToDegKw('exhaust', 128) === 0);
    check('both ways, intake', degKwToDisplay('intake', displayToDegKw('intake', 76)) === 76);
    check('both ways, exhaust', degKwToDisplay('exhaust', displayToDegKw('exhaust', 85)) === 85);
    check('a stored angle agrees with itself', anglesAgree('exhaust', { display: 85, degkw: 43 }));
    check('an exhaust angle converted the intake way is caught', !anglesAgree('exhaust', { display: 85, degkw: 15 }));
}

console.log('\n[the base, against an image]');
{
    const est = synthetic();
    const all = checkBase(est, image);
    check('all three tables are found byte for byte', baseMatches(all) && all.length === BASE_TABLES.length,
        JSON.stringify(all));
    const dataByte = image.slice(); dataByte[LAYOUT.kf_rf_soll.data + 7] ^= 0xff;
    const d = checkBase(est, dataByte).find(c => c.name === 'kf_rf_soll');
    check('one changed kf_rf_soll byte is one differing byte', d.differingBytes === 1 && d.axesMatch, JSON.stringify(d));
    check('...and the base no longer matches', !baseMatches(checkBase(est, dataByte)));
    const axisByte = image.slice(); axisByte[LAYOUT.KF_AVAN1_SOLL.y + 3] ^= 0x01;
    const a = checkBase(est, axisByte).find(c => c.name === 'KF_AVAN1_SOLL');
    check('a moved breakpoint is told apart from the data', !a.axesMatch && a.differingBytes === 0, JSON.stringify(a));
    const short = checkBase(est, image.subarray(0, 0x8000)).find(c => c.name === 'kf_rf_soll');
    check('a table past the end of the image is outside it', short.outOfImage, JSON.stringify(short));
}

console.log('\n[the record]');
{
    const ve = LOG_PROFILES.VE, vanos = LOG_PROFILES.VANOS;
    const isCam = x => x.kind === 'ram' && x.name === VANOS_CAM_READ_NAME;
    const veCam = ve.exchanges.find(isCam);
    check('VE reads the cam telegram one sample in eight', veCam?.every === 8, JSON.stringify(veCam?.every));
    const cam = vanos.exchanges.filter(isCam);
    check('VANOS reads it once per sample, on every sample', cam.length === 1 && cam[0].every === undefined, JSON.stringify(cam));
    check('...from the same window', cam[0]?.address === veCam?.address && cam[0]?.count === veCam?.count);
    // The road speed is read with every sample too (2026-12-21): once in 32 it was eleven seconds
    // old, which read pulls in the wrong gear and let a plan be armed while rolling.
    const isSpeed = x => x.kind === 'ram' && x.name === VANOS_SPEED_READ_NAME;
    const veSpeed = ve.exchanges.find(isSpeed);
    const speed = vanos.exchanges.filter(isSpeed);
    check('VE reads the road speed one sample in many', (veSpeed?.every ?? 1) > 1, JSON.stringify(veSpeed?.every));
    check('VANOS reads it once per sample, on every sample', speed.length === 1 && speed[0].every === undefined, JSON.stringify(speed));
    const own = x => isCam(x) || isSpeed(x);
    check('everything else is the VE list, in its order',
        JSON.stringify(vanos.exchanges.filter(x => !own(x))) === JSON.stringify(ve.exchanges.filter(x => !own(x))));
    const fb = vanos.fallback ?? [];
    check('the fallback reads the cams every sample too', fb.filter(isCam).length === 1 && fb.find(isCam).every === undefined);
    check('...and the road speed', fb.filter(isSpeed).length === 1 && fb.find(isSpeed).every === undefined);
    check('...on top of the VE fallback', JSON.stringify(fb.filter(x => !own(x))) === JSON.stringify((ve.fallback ?? []).filter(x => !own(x))));
    check('VANOS needs the VE patch', JSON.stringify(vanos.requires) === JSON.stringify(['PATCH']));
    check('VANOS is runnable', vanos.runnable === true);
}

console.log('\n[the registry]');
{
    check('VANOS is experimental', FEATURES.vanos.stage === 'experimental');
    check('...so production does not show it', !featureEnabled('vanos', false));
    check('...and production does not offer the mode', !selectableModes(false).includes('VANOS'));
    check('ACW offers the mode', selectableModes(true).includes('VANOS'));
    // Three tabs since 2026-12-19 (owner): the VE tabs' way — the maps, the drive, the difference.
    check('its three tabs come after STARTUP, in order', JSON.stringify(MODE_TABS.VANOS.slice(1, 4)) === JSON.stringify(['vanosmap', 'vanostest', 'vanosdiff']), MODE_TABS.VANOS.join(', '));
    check('...and they are the vanos feature\'s tabs', JSON.stringify(FEATURES.vanos.tabs) === JSON.stringify(['vanosmap', 'vanostest', 'vanosdiff']), JSON.stringify(FEATURES.vanos.tabs));
    // Since M6: one WRITE row, VANOS, carrying both maps and kf_rf_soll (design §3.6).
    check('it offers exactly one WRITE row, vanos', MODE_WRITES.VANOS.length === 1 && MODE_WRITES.VANOS[0] === 'vanos', JSON.stringify(MODE_WRITES.VANOS));
}

console.log('\n[the v1 estimate on this PC, read and not copied]');
{
    const v1 = new URL('../../OpenWAM-data/active/vanos_estimate_v1_20261218/estimate.json', here);
    if (existsSync(v1)) {
        const r = parseEstimate(readFileSync(v1, 'utf8'));
        check('this validator agrees with jsonschema that v1 is valid', r.ok, r.ok ? '' : r.errors.slice(0, 3).join('; '));
        if (r.ok) {
            const bad = r.estimate.vanos.cells.flatMap(c => [c.stock, c.proposal, ...c.steps].filter(a => !anglesAgree(c.map, a)));
            check('every angle in v1 carries the same value twice', bad.length === 0, `${bad.length} disagree`);
        }
    } else {
        console.log('  SKIP  OpenWAM-data is not on this PC');
    }
}

console.log('\n[the range of a driven plan]');
{
    // Every part-load point of the real maps, as the drive names it (RO to two decimals), alone and
    // beside a point of the same row that is not measured. The app may command from one breakpoint
    // below the cell to one above, so a car a little to either side of it is followed.
    const image = new Uint8Array(readFileSync(new URL('../public/mock/csl-0401-community-patch-v1.partial.bin', here)));
    const maps = { intake: readVanosMap(image, 'intake'), exhaust: readVanosMap(image, 'exhaust') };
    let points = 0;
    const cut = [], split = [];
    for (const cam of ['intake', 'exhaust']) {
        const { rpm, load } = maps[cam];
        for (let r = 1; r + 1 < load.length && load[r + 1] < 85; r++) for (let c = 1; c + 1 < rpm.length; c++) {
            points++;
            const cell = (col, more = {}) => ({ cam, rpm: rpm[col], ro: Math.round(load[r] * 100) / 100, car: 20, otherCar: 20, visitsSeen: 3, samplesSeen: 20, ...more });
            for (const beside of [false, true]) {
                const cells = drivenTestCells([cell(c), ...(beside ? [cell(c + 1, { notSteady: true })] : [])], []);
                const f = followPlanFor(drivenSource(maps, { rpm: [], load: [], values: [] }, cells), cam, [cells[0]], { referenceOnly: true }).follow;
                const near = (a, b) => (3 * a + b) / 4;
                const sides = [near(load[r], load[r - 1]), near(load[r], load[r + 1])];
                const where = `${cam} ${rpm[c]} rpm RO ${load[r].toFixed(2)}`;
                if (!sides.every(y => inBox(f, rpm[c], y))) cut.push(where);
                if (!inCellPlace(f, f.cells[0], rpm[c], load[r]) || f.grid.ro.some((y, k) => k && y - f.grid.ro[k - 1] < 0.1)) split.push(where);
            }
        }
    }
    check(`all ${points} points are followed on both sides of their RO`, points > 200 && cut.length === 0, `${cut.length} cut, e.g. ${cut[0]}`);
    check('and none has a second line of the grid beside its own', split.length === 0, `${split.length}, e.g. ${split[0]}`);
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
