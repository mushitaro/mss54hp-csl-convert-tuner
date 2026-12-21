/**
 * verify:vanos-pull — the full-load reading (lib/vanos/pullRange.ts) against a λ loop written
 * independently of it (the review of 2026-12-21).
 *
 * `verify:vanos-workflow` drives pulls on the simulated car of scripts/vanos-sim, whose loop the
 * reading was developed against. This one is a second model, written by the reviewer from the
 * DME's description alone: a two-point loop that ramps and jumps on a delayed sensor, sampled the
 * way the record samples (seven short samples and one long, the trim read early in each), with
 * the things the reading assumes varied one at a time: the loop's rates, the sensor's delay, a
 * steep table error under the point, two banks that differ, one pull only, a narrow effect.
 *
 * What must hold in every case: a range the reading states contains the truth (`wrong` is 0), and
 * a range narrow enough to be called a value has its middle within 2 points of the truth. How
 * often a case gives a value, a two-sided range, one side or nothing is printed, not judged: on a
 * hard case the honest answer is a wide range or none.
 *
 *     node --experimental-strip-types --import ./scripts/ts-resolve.mjs scripts/verify-vanos-pull.mjs [--n 200] [--report out.json]
 */
import { writeFileSync } from 'node:fs';
const { pullRange, PULL_RANGE_DEFAULTS } = await import('../src/lib/vanos/pullRange.ts');

const arg = (k) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : null);
const N = Number(arg('--n') ?? 100);

function rng(seed) { let a = seed >>> 0; const u = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; const n = () => Math.sqrt(-2 * Math.log(Math.max(1e-12, u()))) * Math.cos(2 * Math.PI * u()); return { u, n }; }

/** One pull. Returns samples (PullSample[]). opts: truth(rpm, bank), rate rpm/s, rpm0, rpm1, delayMs, up, down, jUp, jDown, timing, noise, f0 */
function pull(o, R, tOffset) {
    const dt = 5;
    const hist = []; // {t, f:[..], rpm}
    const f = [...o.f0];
    const saw = [null, null];
    const samples = [];
    // timing model
    let nextStart = 0, idx = Math.floor(R.u() * 8);
    const pending = [];
    const pre = 1500; // ms at part load before the throttle opens (ro 30, rpm constant)
    const tEnd = pre + ((o.rpm1 - o.rpm0) / o.rate) * 1000;
    const rpmAt = t => (t < pre ? o.rpm0 : o.rpm0 + (t - pre) * o.rate / 1000);
    const roAt = t => (t < pre ? 30 : 100);
    for (let t = 0; t <= tEnd; t += dt) {
        const rpm = rpmAt(t);
        hist.push({ t, f: [...f], rpm, ro: roAt(t) });
        const d = typeof o.delayMs === 'function' ? o.delayMs(rpm) : o.delayMs;
        const k = Math.max(0, hist.length - 1 - Math.round(d / dt));
        const seen = hist[k];
        for (const b of [0, 1]) {
            const T = seen.ro < 85 ? (o.partTruth ?? 1) : o.truth(seen.rpm, b);
            const lean = seen.f[b] < T;
            if (saw[b] !== null && lean !== saw[b]) f[b] += lean ? o.jUp : -o.jDown;
            saw[b] = lean;
            f[b] += (lean ? o.up : -o.down) * dt / 1000;
        }
        // sampling
        if (t >= nextStart) {
            const slow = (o.timing === 'lanes' || o.timing === 'lanesRead') && idx % 8 === 0;
            const D = (o.timing === 'lanes' || o.timing === 'lanesRead') ? (slow ? o.slowMs ?? 700 : o.fastMs ?? 280) : 425;
            // rpm (block 3) read ~20 ms in, stft (RAM) ~60 ms in, delivered at the end
            pending.push({ deliver: t + D, rpmT: t + 20, stftT: t + 60 });
            nextStart = t + D; idx++;
        }
        for (const p of pending) {
            if (p.rpm === undefined && t >= p.rpmT) { p.rpm = rpm; p.ro = roAt(t); }
            if (p.banks === undefined && t >= p.stftT) p.banks = f.map(v => +(v + R.n() * o.noise).toFixed(4));
        }
        while (pending.length && t >= pending[0].deliver) {
            const p = pending.shift();
            const at = o.timing === 'lanes' ? p.deliver : p.stftT; // uniform: stamp == read time, like car.mjs
            samples.push({ atMs: tOffset + at, rpm: Math.round(p.rpm + R.n() * 15), ro: p.ro, banks: p.banks });
        }
    }
    return { samples, fEnd: f };
}

function trial(cfg, seed) {
    const R = rng(seed);
    const mk = (truth, n) => {
        let out = [], t0 = 0;
        for (let i = 0; i < n; i++) {
            const f0s = cfg.f0 ?? (1 + (R.u() - 0.5) * 0.02);
            const r = pull({ ...cfg, truth, f0: [f0s, f0s], rpm0: cfg.rpm0 + Math.round((R.u() - 0.5) * 100) }, R, t0);
            out = out.concat(r.samples); t0 = out[out.length - 1].atMs + 20000;
        }
        return out;
    };
    const base = mk(cfg.base, cfg.nBase ?? 2), held = mk(cfg.held, cfg.nHeld ?? 2).map(s => ({ ...s, atMs: s.atMs + 1e6 }));
    const r = pullRange(base, held, cfg.at, cfg.opts ?? {});
    const truth = cfg.held(cfg.at, 0) / cfg.base(cfg.at, 0);
    const truth2 = cfg.held(cfg.at, 1) / cfg.base(cfg.at, 1);
    return { r, truth, truth2 };
}

function campaign(name, cfg, n = 200) {
    let value = 0, both = 0, bothWrong = 0, oneSided = 0, oneWrong = 0, none = 0, worst = 0, worstVal = 0;
    for (let s = 1; s <= n; s++) {
        const { r, truth, truth2 } = trial(cfg, s * 7919);
        const tLo = Math.min(truth, truth2), tHi = Math.max(truth, truth2);
        const eps = 1e-9;
        const loBad = r.lo !== null && r.lo > tHi + eps, hiBad = r.hi !== null && r.hi < tLo - eps;
        const miss = Math.max(loBad ? r.lo - tHi : 0, hiBad ? tLo - r.hi : 0);
        worst = Math.max(worst, miss);
        if (r.lo !== null && r.hi !== null) {
            both++; if (loBad || hiBad) bothWrong++;
            if (r.value !== null) { value++; worstVal = Math.max(worstVal, Math.abs(r.value - (truth + truth2) / 2)); }
        } else if (r.lo !== null || r.hi !== null) { oneSided++; if (loBad || hiBad) oneWrong++; }
        else none++;
    }
    const wrong = bothWrong + oneWrong;
    console.log(`${wrong ? 'FAIL' : 'ok  '} ${name.padEnd(58)} value ${String(value).padStart(3)}  two-sided ${String(both).padStart(3)}  one-sided ${String(oneSided).padStart(3)}  none ${String(none).padStart(3)}  wrong ${wrong}  worst |value − truth| ${(worstVal * 100).toFixed(1)} pt`);
    return { name, n, value, both, oneSided, none, wrong, worstMissPt: worst * 100, worstValuePt: worstVal * 100 };
}


const results = [];
let timing = 'lanesRead';
const run = (name, cfg) => { results.push({ timing, ...campaign(name, cfg, N) }); };
const bump = (amp, c = 3100, w = 700) => rpm => 1 + amp * Math.exp(-(((rpm - c) / w) ** 2));
const D = { up: PULL_RANGE_DEFAULTS.upPerS, down: PULL_RANGE_DEFAULTS.downPerS, jUp: 0.020, jDown: 0.0098, noise: 0.0005, delayMs: 300, timing: 'uniform', rate: 180, rpm0: 2200, rpm1: 4200, at: 3100 };
const flat = () => 1.0;
const OPTS = {};

// Twice: the trim stamped with the time it was read (as the record now does, LiveMeasurement.stftAtS),
// and stamped with the time the sample was handed over (a record without that stamp).
for (timing of ['lanesRead', 'lanes']) {
    console.log(`\n=== samples stamped ${timing === 'lanesRead' ? 'when the trim was read' : 'when the sample was handed over'} ===`);
    console.log('--- A. the author\'s own conditions (uniform 425 ms, the assumed rates, delay 300 ms) ---');
    for (const amp of [0, 0.05, 0.10]) run(`5th 180rpm/s, flat base, held +${amp * 100}% broad`, { ...D, opts: OPTS, base: flat, held: bump(amp) });
    for (const amp of [0, 0.05, 0.10]) run(`4th 280rpm/s from 2600, held +${amp * 100}%`, { ...D, opts: OPTS, rate: 280, rpm0: 2600, base: flat, held: bump(amp) });
    
    console.log('--- B. sample timing as the real link delivers it (7 fast samples, 1 slow; stamped at delivery) ---');
    for (const amp of [0, 0.05, 0.10]) run(`lanes 280/700ms, held +${amp * 100}%`, { ...D, opts: OPTS, timing, base: flat, held: bump(amp) });
    for (const amp of [0, 0.05, 0.10]) run(`lanes 220/600ms, held +${amp * 100}%`, { ...D, opts: OPTS, timing, fastMs: 220, slowMs: 600, base: flat, held: bump(amp) });
    
    console.log('--- C. the integrator\'s real rates are not the assumed constants ---');
    for (const [up, down] of [[0.0375, 0.031], [0.065, 0.053], [0.04, 0.0405], [0.0498, 0.03]]) for (const amp of [0.05, 0.10]) run(`rates up ${up} down ${down}, held +${amp * 100}%`, { ...D, opts: OPTS, up, down, base: flat, held: bump(amp) });
    
    console.log('--- D. sensor delay outside 100..450 ms ---');
    for (const d of [50, 600, 800]) for (const amp of [0.05, 0.10]) run(`delay ${d} ms, held +${amp * 100}%`, { ...D, opts: OPTS, delayMs: d, base: flat, held: bump(amp) });
    
    console.log('--- E. the table\'s own error is steep near the point (truth slope beyond 3.5 %/100 rpm) ---');
    for (const slope of [0.0006, 0.001, 0.0015]) for (const amp of [0, 0.05]) {
        const base = rpm => 1 + slope * (rpm - 3100) * Math.exp(-(((rpm - 3100) / 400) ** 2));
        run(`base slope ${(slope * 1e4).toFixed(0)}%/100rpm at 3100, held +${amp * 100}%`, { ...D, opts: OPTS, base, held: (rpm) => base(rpm) * bump(amp)(rpm) });
    }
    console.log('--- F. the two banks do not get the same change ---');
    for (const diff of [0.02, 0.04]) run(`held bank1 +5%, bank2 +${5 + diff * 100}%`, { ...D, opts: OPTS, base: flat, held: (rpm, b) => bump(0.05 + (b ? diff : 0))(rpm) });
    
    console.log('--- G. how little evidence gives a value: one map pull and one held pull ---');
    for (const amp of [0, 0.05, 0.10]) run(`1+1 pulls, held +${amp * 100}%`, { ...D, opts: OPTS, nBase: 1, nHeld: 1, base: flat, held: bump(amp) });
    console.log('--- H. narrow effect (gone 400 rpm away) ---');
    for (const amp of [0.05, 0.10]) run(`narrow bump w=250, held +${amp * 100}%`, { ...D, opts: OPTS, base: flat, held: bump(amp, 3100, 250) });
}

const wrong = results.filter(r => r.wrong > 0);
const farValue = results.filter(r => r.worstValuePt > 2);
const values = results.reduce((a, r) => a + r.value, 0), trials = results.reduce((a, r) => a + r.n, 0);
console.log(`\n${results.length} cases × ${N} trials. Ranges that did not contain the truth: ${results.reduce((a, r) => a + r.wrong, 0)}. Values: ${values} of ${trials} trials; worst |value − truth| ${Math.max(...results.map(r => r.worstValuePt)).toFixed(1)} pt.`);
const report = arg('--report');
if (report) writeFileSync(report, JSON.stringify({ at: new Date().toISOString(), trialsPerCase: N, results }, null, 2));
if (wrong.length || farValue.length) {
    for (const r of wrong) console.log(`FAIL a stated range did not contain the truth: ${r.name} (${r.timing})`);
    for (const r of farValue) console.log(`FAIL a value more than 2 points from the truth: ${r.name} (${r.timing}), ${r.worstValuePt.toFixed(1)} pt`);
    process.exit(1);
}
console.log('ALL PASS');
