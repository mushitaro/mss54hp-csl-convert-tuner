/**
 * A virtual clock for the whole page: performance.now, Date.now, setTimeout and setInterval all run
 * on it, so the production code (the cam controller's ramps and keep-alive, the host's step windows,
 * the bridge's 400 ms answer race) runs exactly as written, but a 40-minute campaign takes seconds and
 * every run is the same.
 *
 * Nothing moves unless the harness advances it. `until(promise)` advances in 50 ms steps until the
 * promise settles — the harness's "wait for the page".
 */
const realImmediate = setImmediate;
const flush = async (n = 4) => { for (let i = 0; i < n; i++) await new Promise(r => realImmediate(r)); };

export function installClock(epochMs = Date.UTC(2026, 11, 21, 3, 0, 0)) {
    let now = 0;
    let id = 0;
    const timers = new Map();
    const add = (fn, ms, every) => { const k = ++id; timers.set(k, { fn, due: now + Math.max(0, ms | 0), every }); return k; };
    const fakePerf = { now: () => now, timeOrigin: epochMs, mark() {}, measure() {} };
    Object.defineProperty(globalThis, 'performance', { value: fakePerf, configurable: true, writable: true });
    globalThis.setTimeout = (fn, ms = 0, ...a) => add(() => fn(...a), ms, null);
    globalThis.setInterval = (fn, ms = 0, ...a) => add(() => fn(...a), ms, Math.max(1, ms | 0));
    globalThis.clearTimeout = (k) => { timers.delete(k); };
    globalThis.clearInterval = (k) => { timers.delete(k); };
    const RealDate = Date;
    class SimDate extends RealDate {
        constructor(...a) { if (a.length) super(...a); else super(epochMs + now); }
        static now() { return epochMs + now; }
    }
    globalThis.Date = SimDate;

    const clock = {
        get now() { return now; },
        /** Run every timer due in the next `ms`, in order, letting promises settle between them. */
        async advance(ms) {
            const until = now + ms;
            for (;;) {
                let next = null;
                for (const [k, t] of timers) if (t.due <= until && (!next || t.due < next[1].due || (t.due === next[1].due && k < next[0]))) next = [k, t];
                if (!next) break;
                const [k, t] = next;
                now = Math.max(now, t.due);
                if (t.every) t.due += t.every; else timers.delete(k);
                try { t.fn(); } catch (e) { console.error('timer threw', e); }
                await flush();
            }
            now = until;
            await flush();
        },
        /** Advance until `p` settles (or `maxMs` passes); returns its value. */
        async until(p, maxMs = 120_000, stepMs = 50) {
            let done = false, value, error;
            p.then(v => { done = true; value = v; }, e => { done = true; error = e; });
            await flush();
            const end = now + maxMs;
            while (!done && now < end) await clock.advance(stepMs);
            if (!done) throw new Error(`still waiting after ${maxMs} ms`);
            if (error) throw error;
            return value;
        },
        timers: () => timers.size,
        flush,
    };
    return clock;
}
