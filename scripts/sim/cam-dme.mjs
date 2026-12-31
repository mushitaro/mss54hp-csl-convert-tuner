/**
 * The simulated DME with its VANOS side: an engine that runs, two cams, and the DS2 cam command (0x0C)
 * answered with the refusals the real program has, so a command that would never arrive on a car does
 * not arrive here either.
 *
 * What is the car's and where it was read (program 0401, slave processor unless it says otherwise):
 *
 *   - 0x0C goes to a fixed table (slave 0x8E006, 14 bytes a pin): pin 0x07 is the intake cam and 0x0A the
 *     exhaust cam of bank 1, both switched on. Any other pin is answered "not enabled" (1) here.
 *   - The handler (slave 0x2C454 / 0x2CA1E) takes −20 … +80; above is 2, below is 3. With the engine not
 *     running, or EVAN1_ST bit 3 down (the oil-pressure latch), the answer is 4. Taking it sets bit 2 of
 *     EVAN1_ST / AVAN1_ST and the cam goes to the angle.
 *   - The dispatcher (0x10A4 – 0x1164, both processors) answers 0xA2 to 0x0C while the road speed is above
 *     K_DS2_VMAX and the engine turns: the master's constant is at XDF 0xF004, the slave's at 0x6004, both
 *     20 km/h as delivered. One processor that refuses is a refusal (0x1182 merges the two answers).
 *   - The command is let go on the background cycle once `b_diag` is 0. Every valid telegram sets it; 0x9F
 *     clears it 250 ticks later (0x1C3E; about 1 ms a tick: 1,024 of them are one count of the seconds).
 *
 * Not from the car: how fast a cam turns (80 °KW/s) and how long the DME keeps a silent session (2.5 s).
 */
import { SimDme, healthyPair } from './sim-dme.mjs';
import { buildDs2Frame, Ds2Control, Ds2ProgrammingControl, Ds2Status, Mss54HpDataTuneLayout, VanosPin } from '../../src/ported/ds2-tool/ds2.ts';
import {
    STANDARD_MEASUREMENT_BLOCK, OPERATING_MEASUREMENTS_BLOCK,
} from '../../src/ported/ds2-tool/liveValueBlocks.ts';
import { DS2_VMAX } from '../../src/config/constants.ts';
import { byteLength } from '../../src/ported/ds2-tool/blockDecoder.ts';
import { Mss54HpRamSignals } from '../../src/lib/dme-link/ramMap.ts';

/** The answer to a telegram the DME does not take in this state. */
const NOT_NOW = 0xA2;
const CAM_RATE = 80, SESSION_MS = 2500, END_MS = 250;

const put = (out, at, size, raw) => { for (let i = 0; i < size; i++) out[at + i] = (raw >> (8 * (size - 1 - i))) & 255; };
function block(def, values) {
    const out = new Uint8Array(def.expectedLength);
    for (const [name, v] of Object.entries(values)) {
        const f = def.fields[name];
        put(out, f.offset, byteLength(f.format), Math.round((v - f.add) / f.scale));
    }
    return out;
}

export class CamDme extends SimDme {
    /** `tune`: the 64 KB data partition (slave half, then master), read and written as a car's is. Without one
     *  the limits are `vmax`; with one they are the two bytes of it, as in the car. */
    constructor({ pair = healthyPair('TESTVIN000001'), now = () => performance.now(), vmax = {}, tune = null } = {}) {
        super(pair);
        this.now = now;
        this.tune = tune;
        this.vmax = { slave: 20, master: 20, ...vmax };
        this.engine = { rpm: 850, ro: 0.3, kmh: 0, coolant: 92, oilLatch: true };
        /** Where the car's own map has the cams; a test may replace it. */
        this.map = () => ({ intake: 60, exhaust: 20 });
        this.cam = this.map();
        this.cmd = { intake: null, exhaust: null };
        this.diagUntil = -Infinity;
        this.endAt = null;
        this.at = now();
        /** Every 0x0C that arrived, with what was answered. */
        this.commands = [];
        this.releases = [];
    }

    /** The background cycle, caught up to now. */
    turn() {
        const t = this.now(), dt = Math.max(0, t - this.at) / 1000;
        this.at = t;
        const ended = this.endAt !== null && t >= this.endAt;
        if ((ended || t >= this.diagUntil) && (this.cmd.intake !== null || this.cmd.exhaust !== null)) {
            this.releases.push({ t, by: ended ? 'end' : 'silence' });
            this.cmd = { intake: null, exhaust: null };
        }
        if (ended) this.endAt = null;
        for (const [cam, to] of Object.entries(this.map(this.engine))) {
            const d = (this.cmd[cam] ?? to) - this.cam[cam];
            this.cam[cam] += Math.sign(d) * Math.min(Math.abs(d), CAM_RATE * dt);
        }
    }

    tooFast() {
        const limits = this.tune ? DS2_VMAX.ADDRESSES.map(a => this.tune[a]) : Object.values(this.vmax);
        return this.engine.rpm > 0 && this.engine.kmh > Math.min(...limits);
    }

    /** The data partition beside the service blocks. */
    sector(address) {
        const { slave, master } = Mss54HpDataTuneLayout;
        for (const [area, from] of [[slave, 0], [master, slave.length]]) {
            if (this.tune && address >= area.address && address < area.address + area.length) return [this.tune.subarray(from, from + area.length), address - area.address];
        }
        return super.sector(address);
    }
    program(p, address, ok, refuse) {
        if (this.engine.rpm > 0) return refuse();           // the DME takes no write while the engine turns
        if (p[0] === 6 && this.tune && address === Ds2ProgrammingControl.DataProgrammingSessionAddress) {
            this.tune.fill(0xFF);
            this.session = true;
            this.flashes = (this.flashes ?? 0) + 1;
            return ok([6, (address >> 16) & 255, (address >> 8) & 255, address & 255, 0, 1]);
        }
        return super.program(p, address, ok, refuse);
    }

    ram() {
        const R = Mss54HpRamSignals, e = this.engine, soll = this.map(e);
        const st = (cam) => 0x80 | (e.oilLatch ? 0x18 : 0) | (this.cmd[cam] !== null ? 4 : 0);
        return [
            [R.EVAN1_IST, this.cam.intake], [R.AVAN1_IST, this.cam.exhaust], [R.EVAN_SOLL, soll.intake], [R.AVAN_SOLL, soll.exhaust],
            [R.EVAN1_ST, st('intake')], [R.AVAN1_ST, st('exhaust')], [R.V, e.kmh], [R.T_UMG, 15],
            [R.LA_F_REGLER1, 1.01], [R.LA_F_REGLER2, 1.0], [R.LAA_F1, 1], [R.LAA_F2, 1], [R.ZUSTAND_MOTOR, 4],
        ];
    }
    byteAt(address) {
        if (address < 0xFF8000 || address >= 0xFFF000) return super.byteAt(address);
        for (const [s, value] of this.ram()) {
            if (address < s.address || address >= s.address + s.size) continue;
            const raw = Math.round(value / s.scale);
            return (raw >> (8 * (s.size - 1 - (address - s.address)))) & 255;
        }
        return 0;
    }

    command(pin, angle) {
        const cam = pin === VanosPin.INTAKE ? 'intake' : pin === VanosPin.EXHAUST ? 'exhaust' : null;
        const code = !cam ? 1 : angle > 80 ? 2 : angle < -20 ? 3 : !(this.engine.rpm > 0 && this.engine.oilLatch) ? 4 : 0;
        if (code === 0) this.cmd[cam] = angle;
        return code;
    }

    answer(control, p, address) {
        this.turn();
        if (control !== Ds2Control.END_DIAGNOSTIC_MODE) this.diagUntil = this.now() + SESSION_MS;
        const ok = (x = []) => buildDs2Frame(0x12, Ds2Status.ACKNOWLEDGE, Uint8Array.from(x));
        const e = this.engine;
        if (control === Ds2Control.SET_IO_STATUS) {
            const angle = (p[1] << 24) >> 24;
            const entry = { t: this.now(), pin: p[0], angle, kmh: e.kmh, bytes: [...p] };
            this.commands.push(entry);
            if (this.tooFast()) { entry.answer = NOT_NOW; return buildDs2Frame(0x12, NOT_NOW); }
            entry.answer = this.command(p[0], angle);
            return ok([p[0], entry.answer]);
        }
        if (control === Ds2Control.END_DIAGNOSTIC_MODE) { this.endAt = this.now() + END_MS; return ok(); }
        if (control === Ds2Control.READ_IO_STATUS && p[0] === STANDARD_MEASUREMENT_BLOCK.selection) {
            return ok(block(STANDARD_MEASUREMENT_BLOCK, {
                rpm: e.rpm, rawLoad: e.ro, coolantTemp: e.coolant, exhaustTemp: 450, rf: 20, wdk1: 1, pwg1: 0, edkSoll: 1, llrNSoll: 850, ub: 13.8,
            }));
        }
        if (control === Ds2Control.READ_IO_STATUS && p[0] === OPERATING_MEASUREMENTS_BLOCK.selection) {
            const angles = Object.fromEntries([1, 2, 3, 4, 5, 6].map(c => [`ignitionAngle${c}`, 12]));
            return ok(block(OPERATING_MEASUREMENTS_BLOCK, { stft1: 1.01, stft2: 1, frRegler: 1, llsTv: 30, mdLlri: 0, ...angles }));
        }
        return super.answer(control, p, address);
    }
}
