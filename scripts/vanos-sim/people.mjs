/**
 * The people around the car: the driver (feet and hands; never the screen while moving) and the
 * voice assistant (the owner's AI on the phone, reaching the tab through the relay's mapping_vanos_*
 * tools, which arrive at the tab as tuner_vanos_*). The assistant does only what the mapping guide
 * lets it: read, say "next" with a step number it read from the status, stop at once, and leave a run
 * out only after reading it back and hearing yes. It never arms, picks an angle or writes — there is
 * no tool for that, and the harness checks there isn't.
 */
import { speedIn } from './car.mjs';

export function driver(car, clock) {
    const set = (rpm, ro, gear) => { car.rpm = rpm; car.ro = ro; car.gear = gear; car.speed = speedIn(gear, rpm); };
    const d = {
        async park(sec, rpm = 800) { set(rpm, 0.27, 0); car.speed = 0; await clock.advance(sec * 1000); },
        async hold(rpm, ro, gear, sec) { set(rpm, ro, gear); await clock.advance(sec * 1000); },
        /** A smooth change of rpm and opening over `sec`. */
        async ramp(to, gear, sec) {
            const from = { rpm: car.rpm, ro: car.ro };
            const n = Math.max(1, Math.round(sec * 20));
            for (let i = 1; i <= n; i++) { set(from.rpm + (to.rpm - from.rpm) * i / n, from.ro + (to.ro - from.ro) * i / n, gear); await clock.advance(50); }
        },
        /** Full load from `from` to `to` rpm at `rate` rpm/s, then lift. */
        async pull(gear, from, to, rate, ro = 100) {
            set(from, ro, gear);
            while (car.rpm < to) { set(Math.min(to, car.rpm + rate * 0.05), ro, gear); await clock.advance(50); }
            set(car.rpm, 8, gear);
            await clock.advance(1000);
        },
        /** Drive away from a stop to a cruise point. */
        async away(rpm, ro, gear) { await d.ramp({ rpm: 1500, ro: 15 }, 1, 3); await d.ramp({ rpm, ro }, gear, 6); },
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
