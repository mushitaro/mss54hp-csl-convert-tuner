/**
 * The simulated car: an MSS54HP that runs whatever image was last flashed into it, two VANOS units,
 * the DS2 session that holds a cam override, and the λ integrators that show what the cams did to
 * the air.
 *
 * What it is built to make visible (the reason the λ path exists at all): the DME fuels from
 * kf_rf_soll, which was calibrated with the cams on the BASE maps. Move a cam away from that and the
 * cylinders take a different amount of air; the table does not know, the mixture moves, and the
 * integrator corrects it. So
 *
 *     stft target = carError(rpm, RO) × (1 + effect of the cams' distance from the BASE maps)
 *                   ÷ (kf_rf_soll now ÷ kf_rf_soll in the BASE)
 *
 * and a correct write (new angles + kf_rf_soll × the measured ratio) brings stft back to carError.
 * `truth` is the real effect, deliberately different from the simulation file at some cells, so the
 * scoring has something to find.
 *
 * The road (2026-12-22). Nobody sets the engine speed or the opening here: the driver has a pedal, a
 * gear and a brake, and the car does the rest. Until then the driver "held 3,100 rpm at RO 30", which
 * no car on a road does (the owner: 「RO を固定するの不可能だよ」): the longest stay within ±150 rpm
 * and ±2 RO in the July 2026 drives is 1.7 s. What the car does with the pedal is what those drives
 * show (`PEDAL_MAP`, `THROTTLE_RO`, `TORQUE_RO`):
 *
 *   - the DME's throttle target follows the pedal AND the engine speed, so with a steady foot the
 *     opening (RO) rises as the engine speed rises;
 *   - with the pedal on the floor the throttle is about 62 % (RO ≈ 45) up to 3,100 rpm and fully
 *     open only from about 3,400 rpm;
 *   - a few percent of opening is already half the torque, so the car accelerates at any opening
 *     worth testing: 3rd gear gains about 240 rpm a second at RO 5 – 10.
 *
 * The session: DS2 traffic of any kind keeps the diagnostic session (and the override) alive — the
 * keep-alive, a command, and the datalog's own polling while a record runs (`pollingHolds`). 2.5 s
 * without traffic ends it, and with it the override; ending the diagnostic mode ends it at once.
 */
import { describeVanosAck, VanosPin } from '../../src/ported/ds2-tool/ds2.ts';
import { CAM_COMMAND_REJECTED } from '../../src/lib/dme-link/camRefusal.ts';
import { readVanosMap, vanosMapTarget } from '../../src/lib/vanos/vanosMaps.ts';
import { readRfGrid } from '../../src/lib/vanos/change.ts';
import { ONE_OPENING, factorAt, readRoFactor } from '../../src/lib/vanos/opening.ts';
import { APP_CONFIG, DS2_VMAX } from '../../src/config/constants.ts';
import { REGION_DEFAULTS } from '../../src/lib/vanos/drivenRegion.ts';
import { readRfPtKorrCurves, rfPtKorrFor } from '../../src/lib/ve-calculator/chargeTemp.ts';

const RF_RPM = APP_CONFIG.MSS54HP.AXIS_RPM;
const RF_RO = APP_CONFIG.MSS54HP.AXIS_LOAD;

/**
 * The pedal map as the July 2026 drives show it (medians of the samples with a steady pedal; the
 * four logs, 4,500 samples). Throttle target, %, by pedal (PWG, 0 – 117.5) and engine speed. Above
 * pedal 85 the map runs to `floor`, the pedal on the floor (105 or more), which has its own shape.
 */
export const PEDAL_MAP = {
    rpm: [1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500],
    pedal: [0, 15, 25, 35, 45, 55, 65, 85],
    throttle: [
        [0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 1.1, 1.1, 3, 3, 3],
        [0, 1.5, 4, 6.4, 7.5, 9, 10, 10],
        [2.2, 5, 8, 10.1, 13.2, 17.2, 18.9, 21.2],
        [4.6, 7.3, 11.9, 16.2, 20.7, 24.4, 28.6, 34.7],
        [8, 10.4, 17, 26.5, 28, 46, 48, 50],
        [15, 28.4, 50, 53.3, 58, 90, 98.6, 100],
    ],
    floorFrom: 105,
    floor: { rpm: [1000, 1500, 2000, 2500, 2800, 3100, 3200, 3300, 3400, 3500], throttle: [30, 56, 75, 66, 62, 64, 83, 85, 97, 100] },
};
/** The opening (RO, aq_rel) the throttle gives; in the drives it depends on the throttle alone. */
export const THROTTLE_RO = { throttle: [0, 2, 4.5, 7.5, 11, 15.5, 21.5, 30, 42.5, 60, 80, 95, 100], ro: [0.27, 1.3, 1.4, 2, 2.6, 4.2, 6.8, 11.4, 25.3, 45.2, 73.9, 97, 100] };
/** Engine torque by opening, Nm, from the drives' own accelerations in 2nd to 4th gear (1,650 kg,
 *  the drag below): closed it brakes, and RO 7.5 is already a third of full load. */
export const TORQUE_RO = { ro: [0.3, 0.75, 1.5, 3.5, 7.5, 15, 30, 57, 77, 100], nm: [-35, -15, 30, 63, 95, 147, 175, 197, 265, 300] };
export const ROAD = { massKg: 1650, rotating: 1.06, finalDrive: 3.62, driveline: 0.9, wheelM: 0.32, dragN: (v) => 0.5 * 1.2 * 0.65 * v * v + 180, idleRpm: 800, slipRpm: 1500 };

function lerp(xs, ys, x) {
    if (x <= xs[0]) return ys[0];
    for (let i = 0; i < xs.length - 1; i++) if (x <= xs[i + 1]) return ys[i] + (ys[i + 1] - ys[i]) * (x - xs[i]) / (xs[i + 1] - xs[i]);
    return ys[ys.length - 1];
}
/** The DME's throttle target for this pedal at this engine speed, %. */
export function throttleFor(pedal, rpm) {
    const M = PEDAL_MAP;
    const floor = lerp(M.floor.rpm, M.floor.throttle, rpm);
    if (pedal >= M.floorFrom) return floor;
    const row = (i) => lerp(M.rpm, M.throttle[i], rpm);
    const last = M.pedal.length - 1;
    if (pedal >= M.pedal[last]) {
        const a = row(last);
        return a + (Math.max(a, floor) - a) * (pedal - M.pedal[last]) / (M.floorFrom - M.pedal[last]);
    }
    let i = 0;
    while (M.pedal[i + 1] < pedal) i++;
    const a = row(i), b = row(i + 1);
    return a + (b - a) * (pedal - M.pedal[i]) / (M.pedal[i + 1] - M.pedal[i]);
}
export const roFor = (throttle) => lerp(THROTTLE_RO.throttle, THROTTLE_RO.ro, throttle);

export function rng(seed) {
    let a = seed >>> 0;
    const u = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const n = () => { const x = Math.max(1e-12, u()); return Math.sqrt(-2 * Math.log(x)) * Math.cos(2 * Math.PI * u()); };
    return { u, n };
}

function bilinear(xs, ys, grid, x, y) {
    const seg = (a, v) => {
        if (v <= a[0]) return [0, 0, 0];
        for (let i = 0; i < a.length - 1; i++) if (v <= a[i + 1]) return [i, i + 1, (v - a[i]) / (a[i + 1] - a[i])];
        return [a.length - 1, a.length - 1, 0];
    };
    const [x0, x1, fx] = seg(xs, x), [y0, y1, fy] = seg(ys, y);
    const v = (r, c) => grid[r][c];
    return (v(y0, x0) * (1 - fx) + v(y0, x1) * fx) * (1 - fy) + (v(y1, x0) * (1 - fx) + v(y1, x1) * fx) * fy;
}

/**
 * The real effect of the cams on the air, per degree away from the BASE map, as bumps around anchors.
 * `width` says how far the effect reaches: 'narrow' (rpm 250, RO 7: gone 400 rpm away, sharper than
 * the maps' breakpoints) or 'broad' (rpm 700, RO 15: about one breakpoint). Nobody has measured it on
 * the car yet, so the workflow is run with both (SIM_TRUTH).
 */
/**
 * The λ loop as the DME runs it (src/lib/ve-calculator/rampState.ts: `KF_LA_KI_POS` / `KI_NEG` /
 * `KP_POS` / `KP_NEG` of the 0401 binary) and as the July 2026 drives show it. At RO 2 % or more
 * the integrator climbs 0.0498 a second while the sensor says lean and falls 0.0405 while it says
 * rich (medians; the binary says 0.05 and 0.0406); below RO 2 % it is slower, 0.033 and 0.028.
 * When the sensor switches it jumps once: +0.020 at lean, −0.0098 at rich. Until 2026-12-21 the car
 * here ramped at 0.0375 / 0.031 with no jump: the medians over all loads, which the low loads
 * dominate.
 */
export const INTEGRATOR = { upPerS: 0.0498, downPerS: 0.0405, lowRo: 2, lowUpPerS: 0.033, lowDownPerS: 0.028, jumpUp: 0.020, jumpDown: 0.0098 };

export const TRUTH_WIDTHS = { narrow: { rpm: 250, ro: 7 }, broad: { rpm: 700, ro: 15 } };
export function truthModel(anchors, width = 'narrow') {
    const s = TRUTH_WIDTHS[width];
    if (!s) throw new Error(`unknown truth width ${width}`);
    const w = (a, rpm, ro) => Math.exp(-(((rpm - a.rpm) / s.rpm) ** 2 + ((ro - a.ro) / s.ro) ** 2));
    return {
        width,
        anchors,
        k(rpm, ro) {
            let kI = 0, kE = 0;
            for (const a of anchors) { const x = w(a, rpm, ro); kI += x * (a.kI ?? 0); kE += x * (a.kE ?? 0); }
            return { kI, kE };
        },
        /** Air relative to the BASE angles, for the cams at (i, e) °KW where the BASE map says (bi, be). */
        air(rpm, ro, i, e, bi, be) {
            const { kI, kE } = this.k(rpm, ro);
            return 1 + kI * (i - bi) + kE * (e - be);
        },
        /** What the car's table is off by with the cams on the BASE map (the error TUNER's VE work exists for). */
        carError(rpm, ro) { return 1 + 0.015 * Math.sin(rpm / 650) + 0.008 * (ro / 50); },
    };
}

export class SimCar {
    /**
     * @param base   the BASE image (Uint8Array 64 KiB): what the truth is measured against
     * @param truth  truthModel(...)
     */
    /**
     * How a sample is put together (`lanes`), as the real record does it (webSerialDmeLink's poll):
     * one sample is a string of telegrams over about 0.35 s, so what it carries was not all read at
     * the moment it is handed over. The λ integrators are read first (`stftLagMs` before the hand
     * over; the sample says when, `stftAtS`), rpm and RO next, the cams and the road speed last.
     * The ignition angles come from a block read once in eight samples; they are on the sample that
     * read them and on no other (the record does not carry an angle forward: webSerialDmeLink).
     * RO's own noise is what the July 2026 drives show: at idle RO is about 0.27 and moves by 0.04
     * (it was 1.5 ± 0.25 here, which made the map's idle angles wander by degrees).
     * Until 2026-12-21 every value here was read at the instant of the hand over (review).
     * A sample comes every 0.43 s (the July drives: median 0.426 s; it was 0.35 here until 2026-12-22).
     */
    constructor({ base, truth, seed = 7, sessionTimeoutMs = 2500, camRateDegS = 80, pollingHolds = true, samplePeriodMs = 430,
        lanes = { stftLagMs: 300, engineLagMs: 200, camLagMs: 100, ignitionEvery: 8 }, integrator = INTEGRATOR, sensorDelayMs = 300, vin = 'SIMCAR00000000001' }) {
        // What this car's DME says it is. Not a real number: the page compares it and shows it to nobody.
        this.vin = vin;
        // After a flash the DME answers no logon until the key was off and on again (assumed here:
        // the app tells the owner to cycle the key and drops the link, page.tsx after a write).
        this.awaitsKeyCycle = false;
        this.base = base.slice();
        this.baseMaps = { intake: readVanosMap(this.base, 'intake'), exhaust: readVanosMap(this.base, 'exhaust') };
        this.baseRf = readRfGrid(this.base);
        this.truth = truth;
        this.r = rng(seed);
        this.o = { sessionTimeoutMs, camRateDegS, pollingHolds, samplePeriodMs, lanes, integrator, sensorDelayMs };
        this.flash(base);
        // What the driver has: a pedal (PWG, 0 – 117.5), a gear (0 = neutral) and a brake (m/s²).
        this.pedal = 0; this.gear = 0; this.brake = 0; this.idleRpm = ROAD.idleRpm;
        // What the car makes of it (`drive`): nobody sets these.
        this.rpm = ROAD.idleRpm; this.ro = 0.27; this.throttle = 0; this.speed = 0; this.coolant = 90;
        this.cam = { intake: this.target('intake'), exhaust: this.target('exhaust') };
        this.cmd = { intake: null, exhaust: null };
        this.stft = [1, 1];
        this.sawLean = [null, null];
        this.delay = [];
        this.lastTraffic = -1e9;
        this.linkUp = true;
        this.polling = false;       // a record is running and reading samples
        this.faults = {};
        this.events = [];           // what really happened on the car, for the report
        this.sent = [];             // every VANOS telegram the car received
        this.t = 0;
        this.egt = 450;
        this.past = [];             // what the engine was doing in the last second, for the lanes
        this.sampleNo = 0;
        this.ignitionHeld = null;
        // What the DME has learned about its two VANOS units (EVAN1_ADAP / AVAN1_ADAP, degrees).
        this.vanosAdapt = { evan1_adap: 1.4, avan1_adap: -0.9 };
    }

    /** Key OFF and ON again: the diagnostic session and any override end, the integrators start from 1. */
    keyCycle() {
        this.awaitsKeyCycle = false;
        this.cmd = { intake: null, exhaust: null };
        this.stft = [1, 1]; this.sawLean = [null, null]; this.delay = [];
        this.events.push({ t: this.t, what: 'key off / on' });
    }
    /** The DS2 job that clears the VANOS adaptations, as a DmeLink does it: clears, then reads back. */
    async clearVanosAdaptations() {
        if (!this.linkUp) throw new Error('link lost');
        this.vanosAdapt = { evan1_adap: 0, avan1_adap: 0 };
        this.events.push({ t: this.t, what: 'VANOS adaptations cleared' });
        return { fields: Object.entries(this.vanosAdapt).map(([name, value]) => ({ name, group: 'VANOS', value })) };
    }

    /** The DS2 job behind RESET ADAPT: the mixture adaptations cleared and read back. The VANOS
     *  adaptations are not among them (AdaptationResetDialog). */
    async clearTuneAdaptations() {
        if (!this.linkUp || this.awaitsKeyCycle) throw new Error('link lost');
        this.events.push({ t: this.t, what: 'mixture adaptations reset' });
        return { at: this.t, readings: ['ltft_add_1', 'ltft_add_2', 'ltft_mul_1', 'ltft_mul_2'].map(symbol => ({ symbol, label: symbol, unit: '', group: 'MIXTURE', value: 0, cleared: 0 })) };
    }

    /** The bytes the DME now runs. */
    flash(bytes) {
        this.image = Uint8Array.from(bytes);
        this.maps = { intake: readVanosMap(this.image, 'intake'), exhaust: readVanosMap(this.image, 'exhaust') };
        this.rf = readRfGrid(this.image);
        this.roFactor = readRoFactor(this.image) ?? ONE_OPENING;
        this.curves = readRfPtKorrCurves(this.image.buffer.slice(this.image.byteOffset, this.image.byteOffset + this.image.byteLength));
        if (this.events) { this.events.push({ t: this.t, what: 'flash' }); this.awaitsKeyCycle = true; }
    }
    readback() { return this.image.slice(); }

    target(cam) { return vanosMapTarget(this.maps[cam], this.rpm, this.ro); }
    baseTarget(cam) { return vanosMapTarget(this.baseMaps[cam], this.rpm, this.ro); }
    overridden(cam) { return this.cmd[cam] !== null; }

    /**
     * The opening the DME reads kf_rf_soll with: aq_rel_rf = AQ_REL ÷ kl_aq_rel_rf_fakt(N), the
     * curve of the image it runs (src/lib/vanos/opening.ts). `this.ro` is AQ_REL: what the VANOS
     * maps are read with and what the record calls `rawLoad`. Until 2026-12-27 this car read both
     * with one number, which the real DME does only from 2,400 rpm up.
     */
    rfRo(rpm = this.rpm, ro = this.ro) { return ro / factorAt(this.roFactor, rpm); }

    /** The DME's own air figure relative to BASE at this point: kf_rf_soll now ÷ in the BASE. */
    dmeFactor() { return bilinear(RF_RPM, RF_RO, this.rf, this.rpm, this.rfRo()) / bilinear(RF_RPM, RF_RO, this.baseRf, this.rpm, this.rfRo()); }

    stftTarget() {
        const air = this.truth.air(this.rpm, this.ro, this.cam.intake, this.cam.exhaust, this.baseTarget('intake'), this.baseTarget('exhaust'));
        return this.truth.carError(this.rpm, this.ro) * air / this.dmeFactor();
    }

    // ── DS2, as the controller's CamLink ──────────────────────────────────────────────────────────
    get camLink() {
        // eslint-disable-next-line @typescript-eslint/no-this-alias -- the link's methods are called detached, as the page calls a CamLink
        const car = this;
        return {
            async setVanosTarget(pin, angle) {
                if (!car.linkUp) throw new Error('link lost');
                const cam = pin === VanosPin.INTAKE ? 'intake' : 'exhaust';
                car.lastTraffic = car.t;
                // With what the car was doing then (its own truth): the road speed and where its map had the cam.
                car.sent.push({ t: car.t, cam, angle, kmh: car.speed, map: car.target(cam) });
                // The page stood still over the answer.
                if (car.faults.answerLostMs) { const ms = car.faults.answerLostMs; car.faults.answerLostMs = 0; await new Promise(r => setTimeout(r, ms)); throw new Error('Timed out waiting for 7 byte(s) (received 0)'); }
                if (car.faults.throwOnSend && car.sent.length >= car.faults.throwOnSend) { car.faults.throwOnSend = 0; throw new Error('echo mismatch'); }
                // Either processor of the car's own program refuses above its limit (DS2_VMAX), before anything else.
                if (car.speed > Math.min(...DS2_VMAX.ADDRESSES.map(a => car.image[a]))) return CAM_COMMAND_REJECTED;
                if (car.faults.refuse) { car.faults.refuse = false; return describeVanosAck(4); }
                if (!car.faults.ignoreCommand) car.cmd[cam] = angle;
                return describeVanosAck(0);
            },
            async keepAlive() { if (!car.linkUp) return false; car.lastTraffic = car.t; return true; },
            async endDiagnosticMode() {
                if (!car.linkUp) throw new Error('link lost');
                if (car.faults.overrideNeverDrops) return;
                if (car.cmd.intake !== null || car.cmd.exhaust !== null) car.events.push({ t: car.t, what: 'override dropped (diagnostic mode ended)' });
                car.cmd = { intake: null, exhaust: null };
            },
        };
    }

    // ── Physics ───────────────────────────────────────────────────────────────────────────────────
    /** The road: pedal, gear and brake in; throttle, opening, speed and engine speed out. */
    drive(dtMs) {
        const dt = dtMs / 1000;
        const R = ROAD, g = REGION_DEFAULTS.gearing;
        const want = throttleFor(this.pedal, this.rpm);
        this.throttle += (want - this.throttle) * (1 - Math.exp(-dtMs / 100));   // the throttle motors
        this.ro = roFor(this.throttle);
        const v = this.speed / 3.6;
        if (!this.gear) {
            // Out of gear: the engine idles, the car rolls.
            this.rpm += (this.idleRpm - this.rpm) * (1 - Math.exp(-dtMs / 400));
            const a = -(v > 0 ? R.dragN(v) / R.massKg : 0) - this.brake;
            this.speed = Math.max(0, (v + a * dt) * 3.6);
            return;
        }
        const ratio = g.ratios[this.gear - 1];
        const torque = lerp(TORQUE_RO.ro, TORQUE_RO.nm, this.ro);
        const force = torque * ratio * R.finalDrive * R.driveline / R.wheelM;
        const a = (force - R.dragN(v)) / (R.massKg * R.rotating) - this.brake;
        this.speed = Math.max(0, (v + a * dt) * 3.6);
        const locked = this.speed / (g.kmhPerKrpmAtRatio1 / ratio) * 1000;
        // Below the speed the gear can turn the engine at, the clutch slips (pulling away, stopping).
        this.rpm = locked >= R.slipRpm ? locked : (this.pedal > 0 ? R.slipRpm : Math.max(this.idleRpm, locked));
    }
    tick(dtMs) {
        this.t += dtMs;
        this.drive(dtMs);
        if (this.linkUp && this.polling && this.o.pollingHolds) this.lastTraffic = this.t;
        if ((this.cmd.intake !== null || this.cmd.exhaust !== null) && !this.faults.overrideNeverDrops && this.t - this.lastTraffic > this.o.sessionTimeoutMs) {
            this.events.push({ t: this.t, what: 'override dropped (session timed out)' });
            this.cmd = { intake: null, exhaust: null };
        }
        // The DME stops following the command by itself although the session is alive (a fault).
        if (this.faults.dmeDropsAt !== undefined && this.t >= this.faults.dmeDropsAt && (this.cmd.intake !== null || this.cmd.exhaust !== null)) {
            this.events.push({ t: this.t, what: 'override dropped (by the DME itself)' });
            this.cmd = { intake: null, exhaust: null };
            this.faults.ignoreCommand = true;
        }
        for (const cam of ['intake', 'exhaust']) {
            if (this.faults.stuck === cam) continue;
            const want = this.cmd[cam] ?? this.target(cam);
            const d = want - this.cam[cam];
            const max = this.o.camRateDegS * dtMs / 1000;
            this.cam[cam] += Math.abs(d) <= max ? d : Math.sign(d) * max;
        }
        // Exhaust temperature follows the load with a lag of a few seconds.
        const egtSteady = 400 + 2.4 * this.ro + 0.06 * this.rpm + (this.faults.egtAdd ?? 0);
        this.egt += (egtSteady - this.egt) * (1 - Math.exp(-dtMs / 4000));
        // λ integrators (INTEGRATOR above): the narrowband sensor says only rich or lean, 0.3 s late,
        // so the integrator never jumps to the answer; at the answer it swings around it.
        this.delay.push({ t: this.t, v: this.stftTarget(), s: [...this.stft] });
        while (this.delay.length > 1 && this.delay[1].t <= this.t - this.o.sensorDelayMs) this.delay.shift();
        const seen = this.delay[0];
        const I = this.o.integrator;
        const low = this.ro < I.lowRo;
        for (const b of [0, 1]) {
            const want = seen.v * (b ? 1.003 : 1);
            const lean = seen.s[b] < want;   // the mixture the sensor sees now was made 0.3 s ago
            let v = this.stft[b];
            if (this.sawLean[b] !== null && lean !== this.sawLean[b]) v += lean ? I.jumpUp : -I.jumpDown;
            this.sawLean[b] = lean;
            const perS = lean ? (low ? I.lowUpPerS : I.upPerS) : (low ? I.lowDownPerS : I.downPerS);
            v += (lean ? perS : -perS) * dtMs / 1000;
            this.stft[b] = Math.min(1.3, Math.max(0.7, v));
        }
        this.past.push({ t: this.t, rpm: this.rpm, ro: this.ro, pedal: this.pedal, throttle: this.throttle, stft: [...this.stft], cam: { ...this.cam }, over: [this.overridden('intake'), this.overridden('exhaust')], soll: [this.target('intake'), this.target('exhaust')] });
        while (this.past.length > 1 && this.past[1].t <= this.t - 1000) this.past.shift();
    }
    /** The engine as it was `lagMs` ago (the newest state at or before then). */
    was(lagMs) {
        const at = this.t - lagMs;
        let hit = null;
        for (const p of this.past) { if (p.t <= at) hit = p; else break; }
        return hit ?? this.past[0] ?? { t: this.t, rpm: this.rpm, ro: this.ro, pedal: this.pedal, throttle: this.throttle, stft: [...this.stft], cam: { ...this.cam }, over: [this.overridden('intake'), this.overridden('exhaust')], soll: [this.target('intake'), this.target('exhaust')] };
    }

    /** One sample, as the live record hands it to the page. Null when nothing comes over the link. */
    measure() {
        if (!this.linkUp || this.faults.silent) return null;
        const n = this.r.n;
        // A lean fault (a vacuum leak, an injector) drives both integrators to 1.22, whatever they read before.
        const leanOn = this.faults.leanFrom !== undefined && this.t >= this.faults.leanFrom;
        const L = this.o.lanes;
        const trim = this.was(L.stftLagMs), eng = this.was(L.engineLagMs), cams = this.was(L.camLagMs);
        // Block 19 (the ignition angles) is read once in `ignitionEvery` samples, and is on that sample only.
        const ign = 32 - eng.ro * 0.18 - (this.faults.retard ?? 0);
        const withIgnition = this.sampleNo++ % L.ignitionEvery === 0;
        const s = {
            time: this.t / 1000,
            stftAtS: trim.t / 1000,
            rpm: Math.round(eng.rpm + n() * 15),
            rawLoad: Math.max(0, +(eng.ro + n() * (0.03 + 0.008 * eng.ro)).toFixed(2)),
            // The pedal, the throttle target and the throttle: one telegram with rpm and RO.
            pwg1: +eng.pedal.toFixed(1), edkSoll: +throttleFor(eng.pedal, eng.rpm).toFixed(1), wdk1: +eng.throttle.toFixed(1),
            coolantTemp: this.coolant,
            vehicleSpeed: +this.speed.toFixed(1),
            gear: this.gear,
            intakeTemp: 32,
            exhaustTemp: Math.round(this.egt),
            // The readout's own noise: 0.00045 a sample in the July 2026 drives (207 runs of three
            // full-rate pairs in a row at RO 2 % or more; it was 0.003 here until 2026-12-21).
            stft1: +((leanOn ? 1.22 : trim.stft[0]) + n() * 0.0005).toFixed(4),
            stft2: +((leanOn ? 1.22 : trim.stft[1]) + n() * 0.0005).toFixed(4),
            ltft1: 1, ltft2: 1,
            tankVent: 0, lambdaFreeze: 0,
            evan1Ist: +(cams.cam.intake + n() * 0.3).toFixed(1),
            evanSoll: +cams.soll[0].toFixed(1),
            avan1Ist: this.faults.exhaustMissing ? undefined : +(cams.cam.exhaust + n() * 0.3).toFixed(1),
            avanSoll: +cams.soll[1].toFixed(1),
            evan1St: 0x88 | (cams.over[0] ? 4 : 0),
            avan1St: 0x88 | (cams.over[1] ? 4 : 0),
        };
        if (withIgnition) for (let c = 1; c <= 6; c++) s[`ignitionAngle${c}`] = +(ign + n() * 0.3).toFixed(1);
        // The VE record's air channels (the VANOS record is the VE record with the cams on every
        // sample): ambient pressure and RF, which the DME reports as its own rf_soll × rf_korr. Part
        // load with the rf_korr gate shut, so RF is rf_soll, truncated to 0.1 %.
        s.ambientPressure = 1005;
        const pt = rfPtKorrFor({ intakeTemp: s.intakeTemp, ambientPressure: s.ambientPressure }, this.curves) ?? 1;
        s.rf = Math.floor(bilinear(RF_RPM, RF_RO, this.rf, eng.rpm, this.rfRo(eng.rpm, eng.ro)) * pt * 1000) / 10;
        if (s.avan1Ist === undefined) delete s.avan1Ist;
        return s;
    }
}
