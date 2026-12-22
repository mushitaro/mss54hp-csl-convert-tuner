/**
 * The TUNER page, as far as the VANOS work goes: the page's own hooks (useCamTest, useVanosChange,
 * useVanosTabs) run in hook hosts, wired the way `src/app/page.tsx` wires them, around one simulated
 * car. What page.tsx does in its own body (the live loop, the record, the run loader, the bridge
 * facade, the write handler) is mirrored here line for line from page.tsx and says where from.
 */
import { createHash } from 'node:crypto';
import { HookHost } from './react-shim.mjs';
import { useCamTest } from '../../src/hooks/useCamTest.ts';
import { useVanosChange } from '../../src/hooks/useVanosChange.ts';
import { useVanosTabs } from '../../src/hooks/useVanosTabs.ts';
import { sessionEstimates, carriedEstimates } from '../../src/lib/vanos/notebookEstimate.ts';
import { bridgeHandlers } from '../../src/lib/bridge/tools.ts';
import { buildImageReport } from '../../src/lib/binary-engine/buildImage.ts';
import { readLogicPatches } from '../../src/lib/binary-engine/patcher.ts';
import { checkBuild } from '../../src/lib/vanos/change.ts';
import { checkSamples, withBefore } from '../../src/lib/vanos/checkAt.ts';
import { readExcluded } from '../../src/lib/vanos/excluded.ts';
import { buildBaseline, tierRun } from '../../src/lib/vanos/baseline.ts';
import { todaysChecks } from '../../src/lib/vanos/checks.ts';
import { APP_CONFIG } from '../../src/config/constants.ts';
import { writeClaimsTune } from '../../src/hooks/useBinaryFile.ts';
import { processLogData } from '../../src/lib/log-engine/filter.ts';
import { DEFAULT_FILTER_CONFIG } from '../../src/lib/log-engine/filterDefaults.ts';
import { BinaryParser } from '../../src/lib/binary-engine/parser.ts';
import { readEgtTables } from '../../src/lib/ve-calculator/egtTables.ts';
import { readRfPtKorrCurves } from '../../src/lib/ve-calculator/chargeTemp.ts';
import { VECalculator } from '../../src/lib/ve-calculator/calculator.ts';

const ab = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
export const sha = (u8) => createHash('sha256').update(u8).digest('hex');

export class SimPage {
    constructor({ car, base, clock, sessionId = 'sim-session-0001' }) {
        this.car = car;
        this.clock = clock;
        this.binaryBuffer = ab(base);          // the session's BASE
        this.carImage = null;                  // what the car holds when this session wrote (setCarImage)
        this.session = { id: sessionId, seq: 1001, status: 'draft', process: 'VANOS' };
        this.sessions = [this.session];
        this.notebook = [];                    // entries of the open session
        this.estimates = [];
        this.runs = [];                        // stored runs of the open session (LogDataPoint[])
        this.recording = null;                 // the run being recorded
        this.marks = [];
        this.activeTab = 'vanostest';

        const onMark = (text) => { this.marks.push({ t: clock.now, text }); };
        // page.tsx: useCamTest(dmeLink.camLink, carImage ?? binaryBuffer, mark, vanosCarKey)
        this.camHost = new HookHost((link, bin, mark, key) => useCamTest(link, bin, mark, key));
        this.camHost.render(car.camLink, this.carImage ?? this.binaryBuffer, onMark, this.carKey);
        // page.tsx: useVanosChange(carImage ?? binaryBuffer, vanosCarKey)
        this.changeHost = new HookHost((src, key) => useVanosChange(src, key));
        this.changeHost.render(this.carImage ?? this.binaryBuffer, this.carKey);
        this.tabsHost = new HookHost((args) => useVanosTabs(args));
        this.renderTabs();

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
    /** VanosDifference.tsx: what CHANGE is given to ask the write rule with. */
    gateSim() { return this.tabs.testFill ? { fill: this.tabs.testFill, steps: this.tabs.stepsVsSim() } : null; }
    /** VanosChange.tsx: the results CHANGE lists, each with what the write rule says. */
    offers() { const all = this.cam.stepResults(); const sim = this.gateSim(); return this.change.usable(all).map(step => ({ step, gate: this.change.gateOf(step, all, sim) })); }
    /** VanosChange.tsx: the Add button of one listed result. */
    add(step) { return this.change.addFromStep(step, this.cam.stepResults(), this.gateSim()); }
    /** VanosCamTest.tsx: the button that clears the VANOS adaptations. It cannot run while not
     *  connected or while a record is running (the button is off then). */
    async clearVanos() { if (!this.car.linkUp || this.recording) return null; return this.car.clearVanosAdaptations(); }
    /** page.tsx link event 'lost': the controller is told, then the record ends with the failure. */
    linkLost() { this.car.linkUp = false; this.cam.onLinkLost(); this.stopRecord('link lost'); }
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
        });
    }
    async rerender() {
        this.camHost.render(this.car.camLink, this.carImage ?? this.binaryBuffer, this.camHost.args[2], this.carKey);
        this.changeHost.render(this.carImage ?? this.binaryBuffer, this.carKey);
        this.renderTabs();
        await this.clock.flush();
    }

    async addNotebookEntry(entry) {
        this.notebook.push(entry);
        this.estimates = await sessionEstimates(this.notebook);
        await this.rerender();
    }

    // ── The record ───────────────────────────────────────────────────────────────────────────────
    startRecord() { this.recording = []; this.car.polling = true; this.recordFailure = null; }
    /** page: the poll loop ended. `failure` null when someone stopped it. */
    stopRecord(failure = null) {
        this.car.polling = false;
        if (this.recording) { this.runs.push(this.recording); this.recording = null; }
        this.cam.onRecordEnd(failure);
    }
    poll() {
        if (!this.car.polling) return;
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
        const today = this.tabs.fill ? todaysChecks(this.tabs.fill, baseline, axes, { maps: this.cam.maps }) : null;   // VanosBaseline.tsx, as written there
        this.tabs.setToday(today);
        await this.rerender();
        return { baseline, today };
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
            return { run: i + 1, raw, usable, loadOf: (p) => p.correctedLoad ?? p.rawLoad };
        });
    }

    facade() {
        // eslint-disable-next-line @typescript-eslint/no-this-alias -- the facade's methods are called detached, as the bridge calls them
        const page = this;
        return {
            status: () => ({ connected: page.car.linkUp, recording: !!page.recording, session: page.session.seq }),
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
            applyPatch: p.applyPatch, applyWotDisable: p.applyWotDisable, applyTankVentDisable: p.applyTankVentDisable,
            applyRfKorrHold: !!p.applyRfKorrHold, writeWarmup: false, restoreWotFuel: false, restoreVe: false, restoreWarmup: false, writeVe: false,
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
        await this.rerender();
        return { written: true, readbackSame: same, claimsTune, check, bytes: new Uint8Array(built.buffer), carBefore: new Uint8Array(carBefore) };
    }

    /** NEXT: a child session whose BASE is the bytes now in the car; the parent's estimates on that
     *  image, and on the parent's BASE (the table before a write, D11), are carried
     *  (notebookEstimate.carriedEstimates), none other. */
    async next() {
        const parent = this.session;
        const base = new Uint8Array(this.carImage ?? this.binaryBuffer);
        const child = { id: `${parent.id.replace(/-n\d+$/, '')}-n${parent.seq + 1}`, seq: parent.seq + 1, status: 'draft', process: 'VANOS', parentSessionId: parent.id };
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
        this.camHost.unmount();
        this.changeHost.unmount();
        this.tabsHost.unmount();
        for (const h of this.loops.splice(1)) clearInterval(h);   // the engine keeps running
        this.car.polling = false;
    }
}
SimPage.prototype.dispose = function () { for (const h of this.loops) clearInterval(h); this.car.polling = false; };
