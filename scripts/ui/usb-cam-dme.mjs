/**
 * The simulated DME with its cams (../sim/cam-dme.mjs) behind the fake cable, holding the data partition the
 * page is given in `window.simTune`, and a driver: `simCar.drive('park' | 'key' | 'road')`.
 *
 * The road is one place driven again and again: a steady foot while the engine turns up through 1,900 – 2,700
 * rpm, then off the pedal, 0.4 s from one to the other (../vanos-sim/people.mjs). Speeds are 4th gear's.
 *
 * `simCar.lineTime` gives every byte its time on the K-line at 9,600 baud, so a record samples as often as in
 * the car. Off for READ and WRITE, which would take minutes.
 */
import { CamDme } from '../sim/cam-dme.mjs';
import { healthyPair } from '../sim/sim-dme.mjs';
import { patchOnImage } from '../../src/lib/binary-engine/patcher.ts';
import { DS2_VMAX } from '../../src/config/constants.ts';
import { readVanosMap, vanosMapTarget } from '../../src/lib/vanos/vanosMaps.ts';
import { plugIn } from './fake-cable.mjs';

// The car's calibration with what the owner's has in it: PATCH, TANK VENT and K HOLD, and not WOT TH or DS2 VMAX.
const tune = new Uint8Array(patchOnImage(Uint8Array.from(atob(window.simTune), c => c.charCodeAt(0)).buffer,
    { applyPatch: true, applyTankVentDisable: true, applyRfKorrHold: true, applyWotDisable: false, applyDs2Vmax: false }));
const dme = new CamDme({ pair: healthyPair('TESTTAAAA0001'), tune });
let maps = null;
dme.map = ({ rpm, ro }) => {
    // Read again after a write; while the partition is erased the cams stay where they were.
    if (!maps || maps.of !== dme.flashes) maps = { of: dme.flashes, intake: readVanosMap(dme.tune, 'intake'), exhaust: readVanosMap(dme.tune, 'exhaust') };
    if (!maps.intake || !maps.exhaust) { maps = null; return dme.cam ?? { intake: 60, exhaust: 20 }; }
    return { intake: vanosMapTarget(maps.intake, rpm, ro), exhaust: vanosMapTarget(maps.exhaust, rpm, ro) };
};
const car = window.simCar = {
    dme, mode: 'park', at: performance.now(), lineTime: false,
    limits: () => DS2_VMAX.ADDRESSES.map(a => dme.tune[a]),
    drive(mode) { this.mode = mode; this.at = performance.now(); },
};
setInterval(() => {
    const e = dme.engine;
    if (car.mode === 'key') Object.assign(e, { rpm: 0, ro: 0, kmh: 0 });
    if (car.mode === 'park') Object.assign(e, { rpm: 850, ro: 0.8, kmh: 0 });
    if (car.mode === 'road') {
        const t = ((performance.now() - car.at) / 1000) % 7;
        const foot = t < 5 ? Math.min(1, t / 0.4) : Math.max(0, 1 - (t - 5) / 0.4);
        const rpm = t < 5 ? 1900 + 160 * t : 2700 - (t - 5) * 400;
        Object.assign(e, { rpm, ro: 1 + 4 * foot, kmh: rpm * 0.029 });
    }
    dme.turn();
}, 20);
const THINK_MS = 40;
const write = dme.write.bind(dme);
dme.write = async (bytes) => {
    const had = dme.rx.length;
    await write(bytes);
    if (!car.lineTime) return;
    const heard = dme.rx.splice(had);       // the echo and the answer
    setTimeout(() => dme.rx.push(...heard), heard.length * 11_000 / 9600 + THINK_MS);
};
plugIn(dme);
