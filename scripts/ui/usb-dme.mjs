/**
 * The simulated DME of ../sim/sim-dme.mjs behind a fake FTDI cable, for driving the app's own screens.
 *
 * Runs inside the page, before the app. It stands in for `navigator.usb` only: the WebUSB transport, the
 * link, the hook, the store and every screen are the app's. The DME's flash outlives a reload through
 * sessionStorage, as a car's outlives the tab.
 */
import { SimDme, healthyPair } from '../sim/sim-dme.mjs';
import { plugIn } from './fake-cable.mjs';

const KEPT = 'sim-dme:pair';
const VIN = 'TESTTAAAA0001';
const kept = sessionStorage.getItem(KEPT);
const pair = kept ? Uint8Array.from(atob(kept), c => c.charCodeAt(0)) : healthyPair(VIN);

const dme = new SimDme(pair);
const sim = window.simDme = {
    dme,
    /** Cable out just before the first byte of the slave's half goes back: the VIN is home, the rest is not. */
    cutInRestore: false,
    b64: () => btoa(String.fromCharCode(...dme.pair())),
    healthy: () => btoa(String.fromCharCode(...healthyPair(VIN))),
};
dme.hooks.onRequest = ({ kind, address, erased }) => {
    if (sim.cutInRestore && erased && kind === 'program' && address >= 0x800000) dme.cut = true;
};

plugIn(dme, () => sessionStorage.setItem(KEPT, sim.b64()));
