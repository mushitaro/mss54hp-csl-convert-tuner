/**
 * The people around the car: the driver (feet and hands; never the screen while moving) and the
 * voice assistant (the owner's AI on the phone, reaching the tab through the relay's mapping_vanos_*
 * tools, which arrive at the tab as tuner_vanos_*). The assistant does only what the mapping guide
 * lets it: read, say "next" with a step number it read from the status, stop at once, and leave a run
 * out only after reading it back and hearing yes. It never arms, picks an angle or writes — there is
 * no tool for that, and the harness checks there isn't.
 */
import { rng } from './car.mjs';
import { REGION_DEFAULTS } from '../../src/lib/vanos/drivenRegion.ts';

/**
 * The driver. Feet and a gear lever: a pedal position, a brake, a gear — never an engine speed or an
 * opening (the car makes those, car.mjs `drive`), and never an opening held (the owner, 2026-12-22:
 * 「RO を固定するの不可能だよ」). A foot is not a clamp either: while it "stays", it wobbles by about
 * one pedal point (the July 2026 drives: 1.1 at the median inside a steady stretch), and from one
 * pass to the next it finds the same position to within a point or two.
 */
export function driver(car, clock, { seed = 11, footSd = 1.0, repeatSd = 1.5 } = {}) {
    const r = rng(seed);
    const g = REGION_DEFAULTS.gearing;
    let wobble = 0;
    /** 50 ms with the foot aiming at `pedal` (0 = off the pedal) and the brake at `brake` m/s². */
    const step = async (pedal, brake = 0) => {
        wobble += -wobble * (50 / 1500) + r.n() * footSd * Math.sqrt(2 * 50 / 1500);
        car.pedal = pedal > 0 ? Math.min(117.5, Math.max(0, pedal + wobble)) : 0;
        car.brake = brake;
        await clock.advance(50);
    };
    const d = {
        /** Stop, neutral, idle for `sec`. */
        async park(sec, rpm = 800) {
            while (car.speed > 0.5) await step(0, 2.5);
            car.gear = 0; car.speed = 0; car.idleRpm = rpm;
            for (let t = 0; t < sec * 1000; t += 50) await step(0, 1);
            car.brake = 0;
        },
        /** Change gear: off the pedal, clutch, the next gear. */
        async shift(gear) {
            for (let t = 0; t < 300; t += 50) await step(0);
            car.gear = gear;
            for (let t = 0; t < 200; t += 50) await step(0);
        },
        /** The foot goes to `pedal` in 0.4 s and stays until `until(car)` (or `maxS`). */
        async press(pedal, until, maxS = 40) {
            const from = car.pedal;
            for (let t = 0; t < maxS * 1000 && !until(car); t += 50) await step(from + (pedal - from) * Math.min(1, t / 400));
        },
        async lift(sec) { for (let t = 0; t < sec * 1000; t += 50) await step(0); },
        /** Brake until the engine is down to `rpm` in this gear. */
        async slowTo(rpm, decel = 1.5) { while (car.rpm > rpm && car.speed > 5) await step(0, decel); car.brake = 0; },
        /** From a stop up through the gears to `gear`, changing at 3,000 rpm. */
        async away(gear, pedal = 58) {
            for (let k = 1; k <= gear; k++) {
                await d.shift(k);
                if (k < gear) await d.press(pedal, c => c.rpm >= 3000, 30);
            }
        },
        /** Keep a road speed for `sec` (a speed can be kept; the opening it takes is the car's business). */
        async cruise(kmh, sec) {
            let foot = car.pedal || 30;
            for (let t = 0; t < sec * 1000; t += 50) { foot = Math.min(70, Math.max(0, foot + 0.15 * (kmh - car.speed))); await step(foot); }
        },
        /**
         * One pass: in `gear`, get under `from` rpm, then the foot at `pedal` — the same position as
         * well as a foot finds it again — and kept there until `to` rpm; then off the pedal.
         */
        async pass(gear, from, to, pedal) {
            if (car.gear !== gear) { if (!car.gear) await d.away(gear); else await d.shift(gear); }
            if (car.rpm > from) await d.slowTo(from - 60);
            if (car.rpm < from - 250) await d.press(62, c => c.rpm >= from - 120, 40);
            const foot = pedal + r.n() * repeatSd;
            await d.press(foot, c => c.rpm >= to, 60);
            await d.lift(1);
            return { foot };
        },
        /** The pedal on the floor from `from` to `to` rpm in `gear`, then off. */
        async floor(gear, from, to) {
            if (car.gear !== gear) { if (!car.gear) await d.away(gear); else await d.shift(gear); }
            if (car.rpm > from) await d.slowTo(from - 60);
            if (car.rpm < from - 250) await d.press(62, c => c.rpm >= from - 120, 40);
            await d.press(117.5, c => c.rpm >= to, 40);
            await d.lift(1);
        },
        kmhAt(gear, rpm) { return rpm / 1000 * g.kmhPerKrpmAtRatio1 / g.ratios[gear - 1]; },
    };
    return d;
}

export class Voice {
    constructor(page, clock, latencyMs = 1500) {
        this.page = page; this.clock = clock; this.latencyMs = latencyMs; this.log = [];
    }
    /** A tool call as the relay delivers it: after the voice and network delay, then the tab answers. */
    async call(tool, args = {}) {
        await this.clock.advance(this.latencyMs);
        const h = this.page.handlers[tool];
        if (!h) throw new Error(`no tool ${tool}`);
        let out, err = null;
        try { out = await this.clock.until(h(args), 60_000); } catch (e) { err = e instanceof Error ? e.message : String(e); }
        this.log.push({ t: this.clock.now, tool, args, out, err });
        if (err) return { error: err };
        return out;
    }
    /** "次へ": the step after the one the status says is held. */
    async next({ offset = 1 } = {}) {
        const st = await this.call('tuner_status');
        const step = (st.vanos?.camTest?.step ?? 0) + offset;
        return { step, out: await this.call('tuner_vanos_next', { step }) };
    }
    stop() { return this.call('tuner_vanos_stop'); }
}
