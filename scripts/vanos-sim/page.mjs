/**
 * The TUNER page, as far as the VANOS work goes: the page's own hooks (useCamTest, useVanosChange,
 * useVanosTabs, useVanosFlow) run in hook hosts, wired the way `src/app/page.tsx` wires them, around
 * one simulated car. When one hook's state changes, all four render again with what the page holds
 * then, as a React page does. What page.tsx does in its own body (the live loop, the record, the run loader, the bridge
 * facade, the write handler) is mirrored here line for line from page.tsx and says where from.
 */
import { createHash } from 'node:crypto';
import { HookHost } from './react-shim.mjs';
import { useCamTest } from '../../src/hooks/useCamTest.ts';
import { useVanosChange } from '../../src/hooks/useVanosChange.ts';
import { useVanosTabs } from '../../src/hooks/useVanosTabs.ts';
import { useVanosFlow } from '../../src/hooks/useVanosFlow.ts';
import { chainVin } from '../../src/lib/vanos/match.ts';
import { sessionEstimates, carriedEstimates } from '../../src/lib/vanos/notebookEstimate.ts';
import { bridgeHandlers } from '../../src/lib/bridge/tools.ts';
import { buildImageReport } from '../../src/lib/binary-engine/buildImage.ts';
import { readLogicPatches } from '../../src/lib/binary-engine/patcher.ts';
import { checkBuild } from '../../src/lib/vanos/change.ts';
import { checkSamples, withBefore } from '../../src/lib/vanos/checkAt.ts';
import { readExcluded } from '../../src/lib/vanos/excluded.ts';
import { buildBaseline, tierRun } from '../../src/lib/vanos/baseline.ts';
import { NO_FILL, todaysChecks } from '../../src/lib/vanos/checks.ts';
import { APP_CONFIG } from '../../src/config/constants.ts';
import { writeClaimsTune } from '../../src/hooks/useBinaryFile.ts';
import { interpolateFactor, processLogData } from '../../src/lib/log-engine/filter.ts';
import { DEFAULT_FILTER_CONFIG } from '../../src/lib/log-engine/filterDefaults.ts';
import { BinaryParser } from '../../src/lib/binary-engine/parser.ts';
import { readEgtTables } from '../../src/lib/ve-calculator/egtTables.ts';
import { readRfPtKorrCurves } from '../../src/lib/ve-calculator/chargeTemp.ts';
import { VECalculator } from '../../src/lib/ve-calculator/calculator.ts';
import { proposalAxes } from '../../src/lib/vanos/estimateV2.ts';
import { LIVE_RECONNECT_POLICY } from '../../src/lib/dme-link/liveSupervisor.ts';

/** The record's own reconnect, with the app's numbers. */
const LINK_RETRY_MS = LIVE_RECONNECT_POLICY.delaysMs, LINK_BUDGET_MS = LIVE_RECONNECT_POLICY.budgetMs;

const ab = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
export const sha = (u8) => createHash('sha256').update(u8).digest('hex');

export class SimPage {
    constructor({ car, base, clock, sessionId = 'sim-session-0001' }) {
        this.car = car;
        this.clock = clock;
        this.binaryBuffer = ab(base);          // the session's BASE
        this.carImage = null;                  // what the car holds when this session wrote (setCarImage)
        // The session's BASE was read from this car's DME, which said its VIN (session-db `baseOrigin`).
        this.session = { id: sessionId, seq: 1001, status: 'draft', process: 'VANOS', baseOrigin: { kind: 'dme', vin: car.vin } };
        this.sessions = [this.session];
        this.notebook = [];                    // entries of the open session
        this.estimates = [];
        this.runs = [];                        // stored runs of the open session (LogDataPoint[])
        this.recording = null;                 // the run being recorded
        this.marks = [];
        this.activeTab = 'vanostest';
        // The link as the page holds it (useDmeLink `state`): connected or not. The car's own
        // `linkUp` is the cable; `cableAllowed` is whether this page was ever allowed on it (WebUSB).
        this.connected = true;
        this.cableAllowed = true;
        /** The manifest's PATCH switch (page.tsx applyPatch, which arms TANK VENT and K HOLD with
         *  it); null = as the session's BASE has it. */
        this.wantPatch = null;
        /** The manifest's WOT TH switch (page.tsx applyWotDisable); null = as the car image has it. */
        this.wantWotDisable = null;
        /** The manifest's DS2 VMAX switch (page.tsx applyDs2Vmax); null = as the car image has it. */
        this.wantDs2Vmax = null;
        this.shown = [];

        this.onMark = (text) => { this.marks.push({ t: clock.now, text }); };
        this.camLink = car.camLink;
        // page.tsx: useCamTest(dmeLink.camLink, carImage ?? binaryBuffer, mark, vanosCarKey)
        this.camHost = new HookHost((link, bin, mark, key) => useCamTest(link, bin, mark, key));
        // page.tsx: useVanosChange(carImage ?? binaryBuffer, vanosCarKey)
        this.changeHost = new HookHost((src, key) => useVanosChange(src, key));
        this.tabsHost = new HookHost((args) => useVanosTabs(args));
        // page.tsx: useVanosFlow({ camTest, tabs, hasBin, connected, record, patches })
        this.flowHost = new HookHost((args) => useVanosFlow(args));
        // One page: a state change in any hook renders them all again (React renders the component).
        for (const h of [this.camHost, this.changeHost, this.tabsHost, this.flowHost]) h.schedule = () => this.schedule();
        this.renderAll();

        // The live loop: the engine ticks every 50 ms; the record hands over a sample every 0.43 s.
        this.loops = [
            setInterval(() => car.tick(50), 50),
            setInterval(() => this.poll(), car.o.samplePeriodMs),
        ];
        // The bridge facade (page.tsx 4867-4881) and the tab's handlers (lib/bridge/tools.ts).
        this.handlers = bridgeHandlers(this.facade());
    }

    /** page.tsx vanosCarKey: the first session of the open session's chain. What is kept about a
     *  CAR (the tables to go back to, the idle check) is kept under it. */
    get carKey() {
        let node = this.session;
        for (let hops = 0; node?.parentSessionId && hops < 500; hops++) {
            const parent = this.sessions.find(x => x.id === node.parentSessionId);
            if (!parent) break;
            node = parent;
        }
        return node?.id ?? null;
    }
    get cam() { return this.camHost.value; }
    get flow() { return this.flowHost.value; }
    /** page.tsx vanosSessionVin / vanosVin: the DME's VIN while connected, and the chain's. One
     *  object while neither changes, as the page's useMemo keeps it. */
    get vin() {
        const carVin = this.connected ? this.car.vin : null, session = chainVin(this.sessions, this.session.id);
        if (!this._vin || this._vin.car !== carVin || this._vin.session !== session) this._vin = { car: carVin, session };
        return this._vin;
    }
    /** What START TUNE would ask for first (page.tsx `missingPatches(LOG_PROFILES.VANOS, …)`): read
     *  from the car's bytes. Until 2026-12-26 this page said "the mock BASE has them", which it does
     *  not, and the missing patch step went unseen. */
    get missingPatches() {
        const p = this.patchesInCar();
        return p ? [...(p.patch ? [] : ['PATCH']), ...(p.tankVent ? [] : ['TANK_VENT'])] : [];
    }
    /** page.tsx startRefusal, the lines a VANOS record can meet. */
    startRefusal() {
        if (this.recording) return 'A log is already recording.';
        if (!this.connected) return 'The cable link is not connected. Connecting is done by a person on the screen (CONNECTION).';
        if (this.missingPatches.length) return `START TUNE would ask first, because ${this.missingPatches.join(', ')} is not in the car. Write it, or start from the screen.`;
        return null;
    }
    /** page.tsx connectRefusal / connect (the cable by voice: only one this page was allowed on). */
    async connectRefusal() {
        if (this.connected) return 'Already connected.';
        if (!this.cableAllowed) return 'No cable this page was allowed on is on the USB bus. Choosing a cable is done once on the screen, with CONNECTION, parked.';
        return null;
    }
    async connect() {
        if (!this.car.linkUp || this.car.awaitsKeyCycle) return 'The cable did not answer.';
        this.connected = true;
        await this.rerender();
        return null;
    }
    /** VanosDifference.tsx: what CHANGE is given to ask the write rule with. */
    gateSim() { return this.tabs.testFill ? { fill: this.tabs.testFill, steps: this.tabs.stepsVsSim() } : null; }
    /** VanosChange.tsx: the results CHANGE lists, each with what the write rule says. */
    offers() { const all = this.cam.stepResults(); const sim = this.gateSim(); return this.change.usable(all).map(step => ({ step, gate: this.change.gateOf(step, all, sim) })); }
    /** DIFFERENCE: the one list of what the next write takes (useVanosChange `writeCells`). */
    writeCells() { return this.change.writeCells(this.cam.stepResults(), this.gateSim()); }
    /** VanosChange.tsx: the Add button of one listed result. */
    add(step) { return this.change.addFromStep(step, this.cam.stepResults(), this.gateSim()); }
    /**
     * The cable is gone. page.tsx link event 'lost': the controller is told. A running record does
     * NOT end: liveSupervisor reconnects in place (waits 0.5, 1, 2, 3, 3… s between tries) for up
     * to a minute, and the page stays connected ('tuning') all that time. Only when that minute is
     * spent does the record end with the failure and the link get torn down (finishLog).
     */
    linkLost() {
        this.car.linkUp = false;
        this.cam.onLinkLost();
        this.flow.linkLost();
        if (this.recording) this.gap = { since: this.clock.now, tries: 0, next: this.clock.now + LINK_RETRY_MS[0] };
        else this.connected = false;
        this.schedule();
    }
    /** The cable is back in, and a person pressed CONNECTION (the voice way is `tuner_connect`). */
    async reconnect() { this.car.linkUp = true; return this.connect(); }
    get change() { return this.changeHost.value; }
    get tabs() { return this.tabsHost.value; }
    get carSha() { return sha(new Uint8Array(this.carImage ?? this.binaryBuffer)); }

    /** page.tsx vanosEarlierTables: "before the test" and "previous", one array while they stay. */
    get earlierTables() {
        const c = this.change;
        if (!this._et || this._et.b !== c.beforeTest || this._et.h !== c.history) {
            this._et = { b: c.beforeTest, h: c.history, list: [...(c.beforeTest ? [c.beforeTest] : []), ...c.history] };
        }
        return this._et.list;
    }
    renderTabs() {
        this.tabsHost.render({
            binary: this.carImage ?? this.binaryBuffer, estimates: this.estimates, carSha256: this.carSha, camTest: this.cam,
            active: ['vanosmap', 'vanostest', 'vanosdiff'].includes(this.activeTab), earlierTables: this.earlierTables,
            sessionBase: this.binaryBuffer, vin: this.vin,
        });
    }
    /** page.tsx: what the car's bytes carry of the patches the VANOS test needs (`patchStatus`). */
    patchesInCar() {
        const image = this.carImage ?? this.binaryBuffer;
        if (!image) return null;
        const p = readLogicPatches(image);
        return { patch: p.applyPatch, tankVent: p.applyTankVentDisable, wotTh: p.applyWotDisable, ds2Vmax: !!p.applyDs2Vmax };
    }
    renderFlow() {
        this.flowHost.render({
            camTest: this.cam, tabs: this.tabs, hasBin: !!(this.carImage ?? this.binaryBuffer), connected: this.connected,
            record: { running: !!this.recording, refusal: () => this.startRefusal(), start: () => { this.startRecord(); }, stop: async () => { this.stopRecord(); } },
            patches: this.patchesInCar(),
        });
    }
    /** One render of the page: every hook, in the page's order, with what the page holds now. */
    renderAll() {
        if (this.dead) return;
        this.camHost.render(this.camLink, this.carImage ?? this.binaryBuffer, this.onMark, this.carKey);
        this.changeHost.render(this.carImage ?? this.binaryBuffer, this.carKey);
        this.renderTabs();
        this.renderFlow();
        // page.tsx: the breakpoints the simulation puts the maps on are offered to CHANGE, which
        // writes them with the values (on by default). Not from a simulation that is not this car's.
        const est = this.tabs.matches === false ? null : this.tabs.sim?.estimate ?? null;
        this.change.offerAxes(est ? proposalAxes(est) : null);
    }
    schedule() {
        if (this.dirty || this.dead) return;
        this.dirty = true;
        queueMicrotask(() => { this.dirty = false; this.renderAll(); });
    }
    async rerender() {
        this.renderAll();
        await this.clock.flush();
    }

    async addNotebookEntry(entry) {
        this.notebook.push(entry);
        this.estimates = await sessionEstimates(this.notebook);
        await this.rerender();
    }

    // ── The record ───────────────────────────────────────────────────────────────────────────────
    startRecord() {
        if (!this.connected) throw new Error('START with the link not connected: the page offers CONNECTION then, not a record');
        this.recording = []; this.car.polling = true; this.recordFailure = null; this.schedule();
    }
    /** page: the poll loop ended. `failure` null when someone stopped it. */
    stopRecord(failure = null) {
        this.car.polling = false; this.gap = null;
        if (this.recording) { this.runs.push(this.recording); this.recording = null; }
        this.cam.onRecordEnd(failure);
        this.schedule();
    }
    poll() {
        if (!this.car.polling) return;
        if (this.gap) {
            const g = this.gap, now = this.clock.now;
            if (now < g.next) return;
            if (this.car.linkUp && !this.car.awaitsKeyCycle) { this.gap = null; this.linkResumes = (this.linkResumes ?? 0) + 1; }
            else {
                g.tries++;
                const wait = LINK_RETRY_MS[Math.min(g.tries, LINK_RETRY_MS.length - 1)];
                if (now - g.since + wait > LINK_BUDGET_MS) { this.gap = null; this.stopRecord('link lost'); this.connected = false; return; }
                g.next = now + wait;
                return;
            }
        }
        const s = this.car.measure();
        if (!s) return;
        this.recording?.push(s);
        this.cam.onSample(s);
    }

    /**
     * VanosBaseline.tsx (BASELINE, on the FIELD TEST tab): read the session's runs, leave out the
     * ones marked, count the driven region, cross it with the simulation's cells (tabs.fill) and
     * hand the list of today's checks up to the tabs (`onToday`), which make the cam test's plans
     * from it. The screen does this when the tab opens and each time a run is added or left out.
     */
    async readBaseline() {
        const axes = { rpm: APP_CONFIG.MSS54HP.AXIS_RPM, ro: APP_CONFIG.MSS54HP.AXIS_LOAD };
        const marks = readExcluded(this.session.id);
        const runs = (await this.loadRuns()).map(r => ({
            run: r.run, samples: tierRun(r.raw, r.usable, r.loadOf),
            ...(marks[r.run] !== undefined ? { excluded: marks[r.run] } : {}),
        }));
        const baseline = buildBaseline(runs, axes);
        // useVanosDriving.ts, as written there: a car with no simulation has its driving read too.
        const today = runs.length ? todaysChecks(this.tabs.fill ?? NO_FILL, baseline, axes, { maps: this.cam.maps }) : null;
        this.tabs.setToday(today);
        await this.rerender();
        return { baseline, today, axes };
    }

    // ── page.tsx 3497-3528: the open session's runs for step 0 ──────────────────────────────────
    async loadRuns() {
        const parser = new BinaryParser(this.binaryBuffer);
        const egt = readEgtTables(this.binaryBuffer);
        const curves = readRfPtKorrCurves(this.binaryBuffer);
        const currentMap = parser.getVETable();
        return this.runs.map((raw, i) => {
            const processed = processLogData(raw, `vanos-run-${i + 1}`, DEFAULT_FILTER_CONFIG, undefined, parser.readLambdaLimits());
            const usable = new VECalculator().annotateRfKorr(currentMap, processed.data, egt, { curves }, processed.rawData);
            // page.tsx `vanosRunInput`, as written there: the session's interpolation table (the
            // default one here) turns a raw sample's opening into kf_rf_soll's. Until 2026-12-27
            // this page passed the raw opening on, which made the simulated car one whose two
            // openings are the same number.
            const table = APP_CONFIG.MSS54HP.INTERPOLATION_TABLE;
            const loadOf = (p) => {
                if (p.correctedLoad !== undefined) return p.correctedLoad;
                const f = interpolateFactor(p.rpm, table);
                return p.rawLoad / (f === 0 ? 1 : f);
            };
            return { run: i + 1, raw, usable, loadOf };
        });
    }

    facade() {
        // eslint-disable-next-line @typescript-eslint/no-this-alias -- the facade's methods are called detached, as the bridge calls them
        const page = this;
        return {
            status: () => ({ connected: page.connected, recording: !!page.recording, session: page.session.seq }),
            connectRefusal: () => page.connectRefusal(),
            connect: () => page.connect(),
            // page.tsx 4885-4888: START TUNE and STOP by voice, behind the screen's own refusal.
            startRefusal: () => page.startRefusal(),
            startLog: () => { page.startRecord(); },
            running: () => !!page.recording,
            stopLog: () => { page.stopRecord(); },
            // page.tsx writePrep, as written there (the ALPHA-N correction is not derived here: this
            // page builds with newMap null, so there is never one to switch on).
            writePrep: () => ({
                patches: () => {
                    const p = readLogicPatches(page.carImage ?? page.binaryBuffer);
                    const patchIn = p.applyPatch && p.applyTankVentDisable;
                    if (patchIn && page.flow.facts.patchesMissing.includes('DS2 VMAX')) return [
                        { id: 'patch', name: 'DS2 VMAX', on: !!page.toggles(new Uint8Array(page.binaryBuffer)).applyDs2Vmax, inCar: false, needed: true },
                        { id: 'wot_th', on: page.toggles(new Uint8Array(page.binaryBuffer)).applyWotDisable, inCar: p.applyWotDisable, needed: !p.applyWotDisable },
                    ];
                    return [
                        { id: 'patch', on: page.toggles(new Uint8Array(page.binaryBuffer)).applyPatch, inCar: p.applyPatch && p.applyTankVentDisable, needed: page.missingPatches.length > 0 },
                        { id: 'wot_th', on: page.toggles(new Uint8Array(page.binaryBuffer)).applyWotDisable, inCar: p.applyWotDisable, needed: !p.applyWotDisable },
                    ];
                },
                setPatchOn: (id) => { 
                    if (id === 'wot_th') { page.wantWotDisable = true; return; }
                    const p = readLogicPatches(page.carImage ?? page.binaryBuffer);
                    page.wantDs2Vmax = true;
                    if (!(p.applyPatch && p.applyTankVentDisable)) page.wantPatch = true;
                },
                alphaN: () => null,
                setAlphaNOn: () => {},
                showWrite: () => { page.shown.push('dash'); },
                resetRefusal: () => (page.recording ? 'A log is recording. The adaptations are reset with the record stopped.'
                    : !page.connected ? 'Not connected. After a write: key off, 10 s, key on, then tuner_connect.' : null),
                resetAdaptations: () => page.car.clearTuneAdaptations().catch(() => null),
            }),
            // page.tsx 4870-4886, as written there
            vanos: () => (page.session.process === 'VANOS' ? {
                simulation: () => {
                    const id = page.tabs.v1?.estimate.identity ?? page.tabs.sim?.estimate.identity;
                    return id ? { version: id.version, made: id.made } : null;
                },
                checkCells: () => page.tabs.fill,
                gradeCells: () => page.tabs.testFill,
                maps: () => page.cam.maps,
                sessionId: () => page.session.id,
                loadRuns: () => page.loadRuns(),
                checkAfterWrite: () => page.change.checkAfterWrite,
                setToday: (today) => { page.tabs.setToday(today); },
                change: () => ({
                    list: () => page.writeCells(),
                    take: (cam) => page.change.takeWriteCells(page.writeCells(), cam),
                    plan: () => page.change.plan,
                    armable: () => page.change.armable,
                    armed: () => page.change.armed,
                    setArmed: (on) => { page.change.setArmed(on); },
                }),
                flow: () => page.flow.live,
                cam: () => ({
                    state: () => page.cam.controller.state,
                    stepResults: () => page.tabs.stepsVsSim(),
                    followProgress: () => page.cam.followProgress(),
                    next: (n) => page.cam.controller.next(n),
                    stop: () => page.cam.controller.stop('operator'),
                }),
            } : null),
        };
    }

    // ── page.tsx 2295-2311 and 3935-4135: the write, with the VANOS row ─────────────────────────
    toggles(image) {
        const p = readLogicPatches(ab(image));
        return {
            applyPatch: this.wantPatch ?? p.applyPatch, applyWotDisable: this.wantWotDisable ?? p.applyWotDisable, applyTankVentDisable: this.wantPatch ?? p.applyTankVentDisable,
            applyRfKorrHold: this.wantPatch ?? !!p.applyRfKorrHold, applyDs2Vmax: this.wantDs2Vmax ?? !!p.applyDs2Vmax, writeWarmup: false, restoreWotFuel: false, restoreVe: false, restoreWarmup: false, writeVe: false,
        };
    }
    writeExtras({ vanosArmed, ownEdits = [], conflictSpans = [] }) {
        const plan = this.change.plan;
        const vanos = vanosArmed ? plan?.edits ?? [] : [];
        return {
            calibrationEdits: ownEdits.length || vanos.length ? { edits: [...ownEdits, ...vanos], conflictSpans } : null,
            vanosRfSeed: vanosArmed ? plan?.rfSeed ?? null : null,
        };
    }
    buildPatchedReport(extras, source) {
        return buildImageReport({ source, base: this.binaryBuffer, newMap: null, toggles: this.toggles(new Uint8Array(this.binaryBuffer)), extras });
    }
    /**
     * WRITE. Returns what the page would have shown: refused before the device (and why), or the
     * flash. `confirm` is the person on the confirmation dialog; `flash` is the device.
     */
    async write({ ownEdits = [], conflictSpans = [], confirm = true, carSays = null } = {}) {
        const vanosArmed = this.change.armed;
        const extras = this.writeExtras({ vanosArmed, ownEdits, conflictSpans });
        const carBefore = this.carImage ?? this.binaryBuffer;
        const built = this.buildPatchedReport(extras, carBefore);
        const vanosPlan = vanosArmed ? this.change.plan : null;
        let check = null;
        if (vanosArmed) {
            check = vanosPlan ? checkBuild(vanosPlan, new Uint8Array(carSays ?? carBefore), new Uint8Array(built.buffer), built.report) : null;
            if (!check || !check.ok) return { written: false, refusedBeforeDevice: true, check };
        }
        if (!confirm) return { written: false, cancelled: true, check };
        const claimsTune = writeClaimsTune(null, false, extras, false);
        // The device: flash, then read back.
        this.car.flash(new Uint8Array(built.buffer));
        const back = this.car.readback();
        const same = Buffer.compare(Buffer.from(back), Buffer.from(new Uint8Array(built.buffer))) === 0;
        this.carImage = built.buffer;
        if (claimsTune && this.session.status === 'draft') this.session.status = 'archived';
        if (vanosPlan && carBefore) {
            const before = vanosPlan.checkAt.length ? withBefore(vanosPlan.checkAt, checkSamples(await this.loadRuns(), readExcluded(this.session.id))) : undefined;
            this.change.recordWrite(carBefore, built.buffer, before);
        }
        // page.tsx: the post-write notice (key OFF, 10 s, ON), then `dmeLink.disconnect()`.
        if (this.recording) this.stopRecord();
        this.connected = false;
        await this.rerender();
        return { written: true, readbackSame: same, claimsTune, check, bytes: new Uint8Array(built.buffer), carBefore: new Uint8Array(carBefore) };
    }

    /** NEXT: a child session whose BASE is the bytes now in the car; the parent's estimates on that
     *  image, and on the parent's BASE (the table before a write, D11), are carried
     *  (notebookEstimate.carriedEstimates), none other. */
    async next() {
        const parent = this.session;
        const base = new Uint8Array(this.carImage ?? this.binaryBuffer);
        // NEXT's BASE is the session's own car image, not a read from the DME: `baseOrigin` names
        // the session it came from, and the VIN is found up the chain (match.ts chainVin).
        const child = { id: `${parent.id.replace(/-n\d+$/, '')}-n${parent.seq + 1}`, seq: parent.seq + 1, status: 'draft', process: 'VANOS', parentSessionId: parent.id, baseOrigin: { kind: 'session' } };
        const carried = carriedEstimates(this.notebook, child.id, sha(base), Date.now(), sha(new Uint8Array(this.binaryBuffer)));
        this.sessions.push(child);
        this.session = child;
        this.binaryBuffer = ab(base);
        this.carImage = null;
        this.notebook = carried;
        this.estimates = await sessionEstimates(this.notebook);
        this.runs = [];
        this.handlers = bridgeHandlers(this.facade());
        await this.rerender();
        return { carried: carried.length };
    }

    /** The tab closed / the app went away: the page unmounts, its timers stop, polling stops. */
    kill() {
        this.dead = true;
        this.camHost.unmount();
        this.changeHost.unmount();
        this.tabsHost.unmount();
        this.flowHost.unmount();
        for (const h of this.loops.splice(1)) clearInterval(h);   // the engine keeps running
        this.car.polling = false;
    }
}
SimPage.prototype.dispose = function () { for (const h of this.loops) clearInterval(h); this.car.polling = false; };
