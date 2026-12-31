'use client';

/**
 * The VANOS work's "what next, and start it" — one place the FIELD TEST screen and the assistant
 * both go through (Motion design §3.5, §3.9; owner, 2026-12-23).
 *
 * Until then a person armed every plan on the screen (D1). The owner changed that part:
 * 「音声で確認できるようにして。運転中にボタン押す回数増えるのは危ない。」 So a test is started in two
 * moves that the voice can make as well as the screen:
 *
 *   prepare   the app makes the plan — it, not whoever asks, chooses the angles: the simulation
 *             file's for a measurement, the car's own map for the driving test, 5° for the parked
 *             test — and the confirmation goes up, with the words the assistant reads out
 *   start     after the driver's yes (the screen's START, or the voice): the plan is set and its
 *             first command goes out. Only while parked; the controller refuses anything else
 *
 * What it does not do: write to the DME, or allow a cable. Those stay a press on the screen.
 *
 * The parked test is run here from end to end (start the record, move the intake cam 5°, let go,
 * time the return, keep the result), so nothing is ticked by hand. It does not touch the VANOS
 * adaptations. From 2026-12-23 to 2026-12-26 it cleared them once before the first try; the DME's
 * code says that helps nothing and harms a cold car (0401 slave 0x0245B8–0x02474A, 0x024BCA–0x024CB4):
 * the adaptation is the cam sensor's zero at the mechanical stop, learned only at a standstill at
 * idle with coolant and oil at 70 °C or more, never while driving, and a clear leaves the reading
 * uncorrected until the DME can learn again (the owner's first drive, −3 °C outside: cleared at
 * 73 °C, and the intake side was still without a value afterwards).
 *
 *   - slow the first way (more than 1.5 s after the keep-alive stopped): the next try ends the
 *     diagnostic mode at once and times that. Slow again: no road test on this car
 *     (owner, 2026-12-23: 「こうなった場合次はどうするのですか？」)
 *   - a car that lets go only by ending the diagnostic mode has the cable pulled once while the cam
 *     is held, and the app looks again after it is put back (useCamTest `needsUnplugCheck`)
 *
 * A simulation that is not this car's (lib/vanos/match.ts) stops both moves.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CamTest, IdleRecord, IdleTry, UndoneStretch } from '@/hooks/useCamTest';
import { idleStateOf } from '@/hooks/useCamTest';
import type { VanosTabs } from '@/hooks/useVanosTabs';
import type { LiveMeasurement } from '@/lib/dme-link/types';
import { CAM_CONTROLLER_DEFAULTS, type CamPlan } from '@/lib/vanos/camController';
import { isStorable, STOP_LIMITS, type Cam } from '@/lib/vanos/camCommand';
import { degKwToDisplay } from '@/lib/vanos/estimate';
import { DRIVEN_SEARCH } from '@/lib/vanos/drivenCells';
import { planFor, TEST_MATCH } from '@/lib/vanos/estimateV2';
import { cellAngle } from '@/lib/vanos/follow';
import { flowStep, type FlowFacts, type FlowStep } from '@/lib/vanos/flowStep';
import { mismatchWords, type SimMatch } from '@/lib/vanos/match';

export type FlowKind = 'idleTest' | 'unplugCheck' | 'followCheck' | 'measure';

/** A test made ready and not started: what the confirmation shows and the assistant reads out. */
export interface Prepared {
    kind: FlowKind;
    cam: Cam;
    /** The plan `start` will set. Null for the two parked kinds: their one step is 5° from where the
     *  cam is when they start, which is read then. */
    plan: CamPlan | null;
    /** Cells the plan covers (the two road kinds); 0 otherwise. */
    cells: number;
    /** A measurement's steps as changes from the car's map, in the angles the screen shows (for the
     *  exhaust cam the other sign of °KW): [0, 5, 10, 15, 0]. Else empty. */
    stages: number[];
    /** A full-load cell: the cam is fixed at each angle, not made to follow the map. */
    fullLoad?: boolean;
    /** A measurement over cells the app made from the driving, where the simulation has none (D8). */
    from?: 'driving';
    /** The parked test only: how this try lets go. */
    way: IdleTry['way'] | null;
    /** The confirmation's sentences, as the assistant reads them out. The question follows. */
    says: string;
    ask: string;
}

/**
 * What a move answered. `detail`: the page's own reason, for the assistant (the page says it in
 * English). `prepared`: what `prepare` made ready — carried here because the page's state has not
 * rendered yet when the caller reads the answer. `ran`: a parked test was carried out (whatever it
 * found); `ok` then says whether it passed.
 */
export interface FlowOutcome { ok: boolean; message: string; detail?: string; prepared?: Prepared; ran?: boolean }

/** The flow as the assistant's bridge reaches it (lib/bridge/vanosTools.ts): every reader asks the
 *  page as it is NOW, so an answer read after a wait is not a render behind. */
export interface FlowLive {
    step(): FlowStep;
    facts(): FlowFacts;
    prepared(): Prepared | null;
    running(): FlowKind | null;
    unplug(): UnplugPhase | null;
    /** What the last move, or a test that went on by itself (the pulled-cable check), ended with. */
    last(): FlowOutcome | null;
    /** `choice`: the cam whose part-load cells are tested, or `full` for the next full-load cell
     *  (the screen's intake / exhaust / full-load switch). */
    prepare(kind?: FlowKind, choice?: CamChoice): FlowOutcome;
    start(): Promise<FlowOutcome>;
    cancel(): FlowOutcome;
    idle(): IdleRecord | null;
    mismatch(): SimMatch | null;
    /** The patches the VANOS test needs: which the car carries, and the sentence that says so.
     *  Null when no BIN is read. */
    patches(): { inCar: string[]; missing: string[]; words: string } | null;
    undone(): UndoneStretch | null;
    undoLast(): UndoneStretch | null;
    restoreLast(): UndoneStretch | null;
}

/** What a road test is made for: one cam's part-load cells, or the next full-load cell. */
export type CamChoice = Cam | 'full';

/** Where the pulled-cable check is: waiting for the pull, waiting for the cable to be put back, or
 *  looking at what the car did. */
export type UnplugPhase = 'pull' | 'replug' | 'looking';

export interface FlowArgs {
    camTest: CamTest;
    tabs: VanosTabs;
    hasBin: boolean;
    connected: boolean;
    record: {
        running: boolean;
        /** Why a record cannot be started now without asking someone, or null. */
        refusal(): string | null;
        /** Starts the record (the page's START). */
        start(): void;
    };
    /** What the car's BIN carries of the patches the VANOS test needs; null when no BIN is read. */
    patches: { patch: boolean; tankVent: boolean; wotTh: boolean; ds2Vmax: boolean } | null;
}

interface View { prepared: Prepared | null; running: FlowKind | null; unplug: UnplugPhase | null; last: FlowOutcome | null }

const IDLE_STEP_DEG = 5;
const IDLE_HOLD_MS = 2000;
const SAMPLES_WAIT_MS = 10000;
const UNPLUG_WAIT_MS = 60000;
const UNPLUG_LOOK_MS = 8000;
/** How long a record still running after the pull is waited on for its samples: longer than the
 *  minute the record itself keeps trying to reconnect (liveSupervisor `budgetMs`). */
const UNPLUG_REPLUG_MS = 120000;
const CAM_JA: Record<Cam, string> = { intake: '吸気', exhaust: '排気' };
const sec = (s: number | null) => (s === null ? '—' : s.toFixed(1));
const signed = (d: number) => (d === 0 ? '現在値' : `${d > 0 ? '+' : '−'}${Math.abs(d)}°`);

/** The facts `flowStep` reads, from what the page's hooks already hold. */
export function flowFacts(a: Pick<FlowArgs, 'camTest' | 'tabs' | 'hasBin' | 'patches'>): FlowFacts {
    const cells = a.tabs.order.filter(o => o.today.offered && o.cell.ro < TEST_MATCH.fullLoadRo).length;
    return {
        hasBin: a.hasBin, hasSimulation: !!a.tabs.sim, matches: a.tabs.matches, hasDriving: a.tabs.today !== null,
        patchesMissing: patchesMissing(a.patches, roadNext(a.camTest)),
        idle: a.camTest.idleState, unplugOwed: a.camTest.needsUnplugCheck, unplugFailed: a.camTest.unplugFailed, followChecked: a.camTest.followChecked, cells,
    };
}

/** The checks made while parked are behind this car: what comes next is sent while it drives. */
const roadNext = (t: Pick<FlowArgs['camTest'], 'idleState' | 'needsUnplugCheck' | 'unplugFailed'>) => t.idleState === 'passed' && !t.needsUnplugCheck && !t.unplugFailed;

/**
 * The manifest's names of the patches the car does not carry (PATCH writes TANK VENT with it).
 *
 * DS2 VMAX is asked for when the road test is next: the DME refuses a cam command above 20 km/h
 * without it, and the parked test does not need it. It is named with the others when they have to be
 * written anyway, so that one WRITE covers both.
 */
export function patchesMissing(p: FlowArgs['patches'], road: boolean): string[] {
    if (!p) return [];
    const base = [...(p.patch ? [] : ['PATCH']), ...(p.tankVent ? [] : ['TANK VENT']), ...(p.wotTh ? [] : ['WOT TH'])];
    return p.ds2Vmax || (!base.length && !road) ? base : [...base, 'DS2 VMAX'];
}

/** The ones it does carry, in the same names. */
const patchesIn = (p: NonNullable<FlowArgs['patches']>): string[] =>
    [...(p.patch ? ['PATCH'] : []), ...(p.tankVent ? ['TANK VENT'] : []), ...(p.wotTh ? ['WOT TH'] : []), ...(p.ds2Vmax ? ['DS2 VMAX'] : [])];

/** The patch step in the words to say: which are in the car and which are not. */
export function patchWords(p: FlowArgs['patches'], road: boolean): string {
    if (!p) return '';
    const missing = patchesMissing(p, road), inCar = patchesIn(p);
    if (!missing.length) return `${inCar.join('、')} は、車に入っています。`;
    if (missing.join() === 'DS2 VMAX') return 'DS2 VMAX が車に入っていません。このままでは、20 km/h を超えると DME がカム角の指令を断ります。走行中のテストの前に、オンにして書き込みます。書き込むのは、画面の WRITE を押す人です。';
    return `${missing.join('、')} が車に入っていません${inCar.length ? `（${inCar.join('、')} は入っています）` : ''}。VANOS のテストの前に、オンにして書き込みます。書き込むのは、画面の WRITE を押す人です。`;
}

/** Why nothing can be prepared at a step that is not a test, in the screen's words. */
const NOT_A_TEST: Partial<Record<FlowStep, string>> = {
    bin: '車の BIN をまだ読んでいません。接続して、BIN を読んでください。',
    record: '走行データがまだありません。いつもの道を走って記録してから、測定するセルを決めます。',
    releaseSlow: '停車中の動作テストで、指令を解除してからカムが元の角度に戻るまでが 2 回とも 1.5 秒より長かったので、走行中の測定には進めません。原因を調べたあと、動作テストをやり直せます。',
    unplugFailed: 'ケーブルを抜いても DME が指令を解除しなかったので、この車では走行中の測定に進めません。原因を調べたあと、ケーブルを抜いたときの確認をやり直せます。',
    nothingToday: 'いまの走行データの範囲には、測定できるセルがありません。走る範囲を広げて記録してください。',
};

/** A measurement's steps, each as its change from the car's map: the change most cells make. */
/** A follow plan's steps as changes from the car's map, in the angles the screen shows: the largest
 *  change any cell makes at that stage (a cell whose file has fewer steps stays at its last one). */
function stageChanges(plan: CamPlan): number[] {
    const f = plan.follow;
    return plan.steps.map(st => {
        const stage = st.stage ?? 0;
        if (stage === 0 || !f?.cells.length) return 0;
        const all = f.cells.map(c => Math.round(degKwToDisplay(f.cam, cellAngle(c, stage)) - degKwToDisplay(f.cam, c.car)));
        return all.reduce((far, d) => (Math.abs(d) > Math.abs(far) ? d : far), 0);
    });
}
/** Some cell stops short of the plan's largest change. */
function someStopShort(plan: CamPlan): boolean {
    const f = plan.follow;
    if (!f) return false;
    const last = Math.max(...plan.steps.map(s => s.stage ?? 0));
    const far = f.cells.map(c => Math.abs(cellAngle(c, last) - c.car));
    return far.some(d => d < Math.max(...far) - 0.5);
}

/**
 * Everything the two moves read, in a plain object made once per page (like useCamTest's host): the
 * sequences below run across awaits and must read what the page holds NOW, not what a render saw.
 */
class FlowHost {
    private a: FlowArgs | null = null;
    private view: View = { prepared: null, running: null, unplug: null, last: null };
    private listeners = new Set<(v: View) => void>();
    private unplugSince = 0;
    private replugWait = false;
    private seq = 0;
    /** The page's reason for the refusal being returned, when it has one. */
    private detail: string | undefined;

    set(a: FlowArgs) { this.a = a; }
    get args(): FlowArgs | null { return this.a; }
    facts(): FlowFacts {
        return this.a ? flowFacts(this.a)
            : { hasBin: false, hasSimulation: false, matches: null, patchesMissing: [], hasDriving: false, idle: 'todo', unplugOwed: false, unplugFailed: false, followChecked: false, cells: 0 };
    }
    get state(): View { return this.view; }
    subscribe(f: (v: View) => void): () => void { this.listeners.add(f); return () => { this.listeners.delete(f); }; }
    private put(patch: Partial<View>) { this.view = { ...this.view, ...patch }; this.listeners.forEach(f => f(this.view)); }
    private done(o: FlowOutcome, patch: Partial<View> = {}): FlowOutcome {
        const out = !o.ok && this.detail ? { ...o, detail: this.detail } : o;
        this.detail = undefined;
        this.put({ last: out, ...patch });
        return out;
    }
    private no(message: string, patch: Partial<View> = {}): FlowOutcome { return this.done({ ok: false, message }, patch); }
    private sleep(ms: number) { return new Promise<void>(r => setTimeout(r, ms)); }

    /** A sample no older than the gate's own freshness; null when the record is not giving any. */
    private fresh(): LiveMeasurement | null {
        const s = this.a?.camTest.latest() ?? null;
        const at = this.sampleAt;
        return s && at !== null && performance.now() - at <= CAM_CONTROLLER_DEFAULTS.freshMs * 2 ? s : null;
    }
    private lastSample: LiveMeasurement | null = null;
    private sampleAt: number | null = null;
    /** Called with every render's sample reader: notes when the latest sample changed. */
    tick() {
        const s = this.a?.camTest.latest() ?? null;
        if (s && s !== this.lastSample) { this.lastSample = s; this.sampleAt = performance.now(); }
    }

    // ── prepare ──────────────────────────────────────────────────────────────────────────────

    prepare(kind?: FlowKind, choice?: CamChoice): FlowOutcome {
        const a = this.a;
        const cam: Cam | undefined = choice === 'full' ? undefined : choice;
        if (!a) return this.no('まだ準備ができていません。');
        if (this.view.running) return this.no('テストの途中です。終わってから、もう一度言ってください。');
        const st = a.camTest.controller.state;
        if (st.command || !['idle', 'armed', 'stopped'].includes(st.phase)) return this.no('カム角の指令が出ている間は、次のテストを準備できません。先に止めてください。');
        const facts = flowFacts(a);
        const step = flowStep(facts);
        const want: FlowKind | null = kind ?? (step === 'idleTest' || step === 'idleRetry' ? 'idleTest'
            : step === 'unplugCheck' ? 'unplugCheck' : step === 'followCheck' ? 'followCheck' : step === 'measure' ? 'measure' : null);
        if (!want) return this.no(step === 'mismatch' && a.tabs.match ? mismatchWords(a.tabs.match) : step === 'patch' ? patchWords(a.patches, roadNext(a.camTest)) : NOT_A_TEST[step] ?? '次に行うテストがありません。');
        if (!a.hasBin) return this.no(NOT_A_TEST.bin!);
        if (!a.camTest.hasCar) return this.no('セッションを開いてから始めてください。動作テストの結果は、車ごとに保存します。');
        this.tick();
        const v = this.fresh()?.vehicleSpeed;
        if (typeof v === 'number' && v > CAM_CONTROLLER_DEFAULTS.parkedMaxKmh) return this.no('テストは停車中に始めます。停車してから、もう一度言ってください。');

        if (want === 'idleTest') {
            // The first try of a series stops the keep-alive; after one slow try, the next ends the
            // diagnostic mode at once.
            const way: IdleTry['way'] = facts.idle === 'slowOnce' ? 'diagnosticEnded' : 'keepAliveStopped';
            const says = way === 'diagnosticEnded'
                ? `指令の解除方法を変えて、もう一度テストします。停車したまま、吸気カムを ${IDLE_STEP_DEG}° 動かし、診断モードを終えて指令を解除します。1.5 秒以内に元の角度に戻れば合格です。`
                : `カム角の動作テストを行います。停車したまま、吸気カムを ${IDLE_STEP_DEG}° 動かして、元に戻します。`;
            return this.ready({ kind: 'idleTest', cam: 'intake', plan: null, cells: 0, stages: [], way, says, ask: 'いいですか' });
        }
        if (want === 'unplugCheck') {
            if (a.camTest.idleState !== 'passed') return this.no('先に、停車中の動作テストを行います。');
            return this.ready({
                kind: 'unplugCheck', cam: 'intake', plan: null, cells: 0, stages: [], way: null,
                says: `ケーブルが抜けたときに、カムが元の角度に戻るかを確かめます。停車したまま、吸気カムを ${IDLE_STEP_DEG}° 動かしたら知らせます。ケーブルを抜き、5 秒待って、挿し直してください。`,
                ask: 'いいですか',
            });
        }
        // The two road kinds: one plan per cam over the cells today's driving reaches.
        // A car that failed the pulled-cable check hears that first: nothing else it lacks matters.
        if (a.camTest.unplugFailed) return this.no(NOT_A_TEST.unplugFailed!);
        if (a.tabs.match && !a.tabs.match.matches) return this.no(mismatchWords(a.tabs.match));
        if (facts.patchesMissing.length) return this.no(patchWords(a.patches, roadNext(a.camTest)));
        if (a.tabs.today === null) return this.no(NOT_A_TEST.record!);
        if (!a.camTest.idlePassed) return this.no(a.camTest.unplugFailed ? NOT_A_TEST.unplugFailed! : a.camTest.needsUnplugCheck ? '先に、ケーブルを抜いたときの確認を行います。' : '先に、停車中の動作テストを行います。');
        if (want === 'measure' && !a.camTest.followChecked) return this.no('先に、走行中の動作テスト（カム角は変更しません）を行います。');
        // The same list the screen's PLAN hands over (useVanosTabs `takePlan`): the plan keeps the part-load cells of its cam.
        const offered = a.tabs.order.filter(o => o.today.offered).map(o => o.cell);
        if (choice === 'full') {
            // Full load: one cell, the cam fixed at each angle in turn while the engine is run through
            // its range of speed (design §3.5). The first the list offers; it is offered only once
            // the part load around it has been measured.
            if (want !== 'measure') return this.no('走行中の動作テストは、全開ではなく、ふだんの走行で行います。');
            const cell = offered.find(c => c.ro >= TEST_MATCH.fullLoadRo);
            if (!cell) return this.no('全開で測定できるセルが、まだありません。先に、同じ回転数の範囲を、ふだんの走行で測定します。');
            if (!a.tabs.sim) return this.no('全開の測定は、シミュレーションのあるセルで行います。');
            const plan = planFor(a.tabs.sim.estimate, cell);
            const kw = plan.steps.map(s => s[cell.cam]);
            const stages = kw.map(v => (v === null || kw[0] === null ? 0 : Math.round(degKwToDisplay(cell.cam, v) - degKwToDisplay(cell.cam, kw[0]!))));
            return this.ready({
                kind: 'measure', cam: cell.cam, fullLoad: true, plan, cells: 1, stages, way: null,
                says: `全開加速のときの空気量を測定します。${cell.rpm.toLocaleString('en-US')} rpm 付近で、${CAM_JA[cell.cam]}カムの角度を、${stages.map(signed).join('、')}の順に固定します。`
                    + `異常があれば、自動で中止し、カム角を元に戻します。排気温度が ${STOP_LIMITS.egtMaxC} ℃ を超えたときも中止します。`,
                ask: '始めていいですか',
            });
        }
        const part = offered.filter(c => c.ro < TEST_MATCH.fullLoadRo);
        const which: Cam | null = cam ?? (part.some(c => c.cam === 'intake') ? 'intake' : part.some(c => c.cam === 'exhaust') ? 'exhaust' : null);
        if (!which) return this.no(NOT_A_TEST.nothingToday!);
        // One plan: the simulation's cells of the cam first, then the driven ones (useVanosTabs `planOf`).
        const made = a.tabs.planOf(which, want === 'followCheck');
        const plan = made?.plan ?? null;
        const n = plan?.follow?.cells.length ?? 0;
        if (!plan || !made) return this.no(`${CAM_JA[which]}カムには、いまの走行データの範囲で測定できるセルがありません。`);
        if (!n) return this.no(`${CAM_JA[which]}カムには、いまの走行データの範囲で測定できるセルがありません。`);
        if (want === 'followCheck') {
            return this.ready({
                kind: 'followCheck', cam: which, plan, cells: n, stages: [], way: null,
                says: '走行中の動作テストを行います。カム角は変更しません。カムが指令に追従するかをテストします。異常があれば、自動で中止します。',
                ask: '始めていいですか',
            });
        }
        const stages = stageChanges(plan);
        if (made.from === 'driving') {
            // Cells the simulation has none for (design D8): 5 degrees a step from the car's own
            // angle, each cell in the direction its search is at (drivenCells.ts).
            const last = Math.max(...plan.steps.map(s => s.stage ?? 0));
            const dirs = (plan.follow?.cells ?? []).map(c => Math.sign(degKwToDisplay(which, cellAngle(c, last)) - degKwToDisplay(which, c.car)));
            const mixed = dirs.some(d => d > 0) && dirs.some(d => d < 0);
            const list = stages.map(d => (d === 0 ? '現在値' : mixed ? `±${Math.abs(d)}°` : signed(d)));
            return this.ready({
                kind: 'measure', cam: which, plan, cells: n, stages, way: null, from: 'driving',
                says: `シミュレーションの無い ${n} セルを測定します。走行データのあるセルです。${CAM_JA[which]}カムの角度を、${list.join('、')}の順に変えます。`
                    + `${mixed ? 'セルによって、変える向きが違います。' : ''}空気量が増えたセルは、次の測定でさらに ${DRIVEN_SEARCH.stepDeg}° 進めます。`
                    + `異常があれば、自動で中止し、カム角を元に戻します。排気温度が ${STOP_LIMITS.egtMaxC} ℃ を超えたときも中止します。`,
                ask: '始めていいですか',
            });
        }
        return this.ready({
            kind: 'measure', cam: which, plan, cells: n, stages, way: null,
            says: `${CAM_JA[which]}カムの角度を、${stages.map(signed).join('、')}の順に変えて、${n} セルを測定します。${someStopShort(plan) ? 'セルによっては、途中の角度までです。' : ''}`
                + `異常があれば、自動で中止し、カム角を元に戻します。排気温度が ${STOP_LIMITS.egtMaxC} ℃ を超えたときも中止します。`,
            ask: '始めていいですか',
        });
    }
    private ready(p: Prepared): FlowOutcome { return this.done({ ok: true, message: `${p.says}${p.ask}`, prepared: p }, { prepared: p }); }

    cancel(): FlowOutcome {
        if (this.view.unplug === 'pull') void this.a?.camTest.controller.stop('operator');
        if (this.view.unplug) this.a?.camTest.beginIdle(null);
        this.seq++;
        return this.done({ ok: true, message: 'キャンセルしました。' }, { prepared: null, unplug: null, running: this.view.unplug ? null : this.view.running });
    }

    // ── start ────────────────────────────────────────────────────────────────────────────────

    async start(): Promise<FlowOutcome> {
        const p = this.view.prepared;
        if (!p) return this.no('準備したテストがありません。先に、確認の画面を出してください。');
        if (this.view.running) return this.no('テストの途中です。');
        const a = this.a!;
        if (!a.connected) return this.no('車と接続していません。接続してから、もう一度言ってください。');
        // Parked, as far as a running record can say; with none, the controller's own gate refuses
        // the first command of a moving car.
        this.tick();
        const v = this.fresh()?.vehicleSpeed;
        if (typeof v === 'number' && v > CAM_CONTROLLER_DEFAULTS.parkedMaxKmh) return this.no('テストは停車中に始めます。停車してから、もう一度言ってください。', { prepared: null });
        // Asked again at the moment of starting: the car, the BIN or the simulation may have changed
        // since the confirmation went up.
        if (p.plan && a.tabs.match && !a.tabs.match.matches) return this.no(mismatchWords(a.tabs.match), { prepared: null });
        this.put({ running: p.kind, prepared: null });
        try {
            const out = p.kind === 'idleTest' ? await this.runIdle(p) : p.kind === 'unplugCheck' ? await this.runUnplug() : await this.runRoad(p);
            return this.done(out, { running: this.view.unplug ? p.kind : null });
        } catch (e) {
            this.a?.camTest.beginIdle(null);
            return this.no(`テストを始められませんでした（${e instanceof Error ? e.message : String(e)}）。`, { running: null, unplug: null });
        }
    }

    /** A record giving samples: started when none runs, then waited for. Null when it is, else why not. */
    private async samples(): Promise<string | null> {
        const a = this.a!;
        // A record started here has given nothing yet: the page's last sample is the previous
        // record's, and for a second it still looks fresh. The plan is taken on a sample of THIS
        // record (found by the screens, 2026-12-23: 「カム角の読みが古くなっています」 right after a record).
        this.tick();
        let old: LiveMeasurement | null = null;
        if (!a.record.running) {
            const why = a.record.refusal();
            if (why) { this.detail = why; return '記録を始められません。画面で、接続と PATCH の状態を確かめてください。'; }
            old = this.lastSample;
            a.record.start();
        }
        const until = performance.now() + SAMPLES_WAIT_MS;
        while (performance.now() < until) {
            this.tick();
            if (this.a!.record.running && this.lastSample !== old && this.fresh() && this.a!.camTest.controller.mapHere()) return null;
            await this.sleep(200);
        }
        return '記録を始めましたが、車からの値が届きません。接続を確かめてください。';
    }

    /** The parked plan: the intake cam 5° from where the map has it now (the other way when that
     *  would leave what the map can store). */
    private parkedPlan(): CamPlan | null {
        const here = this.a!.camTest.controller.mapHere();
        if (!here) return null;
        const from = Math.round(here.intake);
        const to = isStorable('intake', from + IDLE_STEP_DEG) ? from + IDLE_STEP_DEG : from - IDLE_STEP_DEG;
        return { kind: 'idle', steps: [{ n: 1, intake: to, exhaust: null, moveMaxRo: 100, label: `停車中の動作テスト（吸気 ${from}° → ${to}°）` }] };
    }

    private async runIdle(p: Prepared): Promise<FlowOutcome> {
        const a = this.a!;
        const cam = a.camTest;
        const why = await this.samples();
        if (why) return { ok: false, message: why };
        const plan = this.parkedPlan();
        if (!plan) return { ok: false, message: 'いまのカム角が読めません。テストは始めていません。' };
        const before = this.a!.camTest.idle;
        cam.beginIdle(p.way ?? 'keepAliveStopped');
        const armed = cam.controller.arm(plan);
        if (!armed.ok) { cam.beginIdle(null); return armed; }
        const moved = await cam.controller.next(1);
        if (!moved.ok) { cam.beginIdle(null); return { ok: false, message: `${moved.message} 動作テストは完了していません。` }; }
        await this.sleep(IDLE_HOLD_MS);
        const end = await cam.controller.stop('testEnd');
        const t = cam.lastIdleTry();
        if (!t) return { ok: false, message: end.message };
        // The record the try was just kept in, worked out here: the kept one re-renders a moment later.
        const series = idleStateOf(before) === 'slowOnce' ? [...(before?.tries ?? []), t] : [t];
        const state = idleStateOf({ tries: series, unplug: null });
        const parts = t.rungS !== null && t.dmeReleaseS !== null && t.camMoveS !== null
            ? `（DME が指令を解除するまで ${sec(t.dmeReleaseS)} 秒、カムが元の角度に動くまで ${sec(t.camMoveS)} 秒）` : '';
        if (state === 'passed') return { ok: true, ran: true, message: `合格です。カムは ${sec(t.rungS)} 秒で元の角度に戻りました${parts}。` };
        if (t.releasedBy === null) return { ok: false, ran: true, message: end.message };
        if (state === 'slowOnce') {
            return { ok: false, ran: true, message: `元の角度に戻るまで ${sec(t.rungS)} 秒かかりました${parts}。走行中の測定には、1.5 秒以内に戻る必要があります。指令の解除方法を変えて、もう一度テストします。` };
        }
        return { ok: false, ran: true, message: `2 回目も ${sec(t.rungS)} 秒かかりました${parts}。この車では走行中の測定に進めません。カムは元の角度に戻っています。結果は保存しました。` };
    }

    private async runUnplug(): Promise<FlowOutcome> {
        const cam = this.a!.camTest;
        const why = await this.samples();
        if (why) return { ok: false, message: why };
        const plan = this.parkedPlan();
        if (!plan) return { ok: false, message: 'いまのカム角が読めません。確認は始めていません。' };
        cam.beginIdle('unplug');
        const armed = cam.controller.arm(plan);
        if (!armed.ok) { cam.beginIdle(null); return armed; }
        const moved = await cam.controller.next(1);
        if (!moved.ok) { cam.beginIdle(null); return { ok: false, message: `${moved.message} 確認は完了していません。` }; }
        const seq = ++this.seq;
        this.unplugSince = performance.now();
        this.put({ unplug: 'pull' });
        // Nobody pulled it: the cam is not left held.
        void this.sleep(UNPLUG_WAIT_MS).then(async () => {
            if (seq !== this.seq || this.view.unplug !== 'pull') return;
            await cam.controller.stop('testEnd');
            cam.beginIdle(null);
            this.no('ケーブルが抜かれなかったので、確認をやめました。カムは元の角度に戻しました。', { unplug: null, running: null });
        });
        return { ok: true, message: `吸気カムを ${IDLE_STEP_DEG}° 動かしました。ケーブルを抜き、5 秒待って、挿し直したら教えてください。` };
    }

    /** The page says the link dropped while the cam was held for the pull. */
    linkLost() {
        if (this.view.unplug !== 'pull') return;
        this.unplugSince = performance.now();
        this.put({ unplug: 'replug' });
    }

    /**
     * The link is there after the pull: look at what the car did with the held cam.
     *
     * "There" is not "back". While a record runs, a lost link is reconnected in place for up to a
     * minute (liveSupervisor) and the page stays connected all that time, so this is called the
     * moment the cable is pulled (found by the screens, 2026-12-23: ten seconds of waiting ended the
     * check before anyone had put the cable back). It waits for the samples the running record
     * gives again, for as long as the record lives. A record that gave up has also dropped the
     * link: the wait ends, and the next connect (the driver's 「挿した」, tuner_connect) calls this
     * again, which then starts a record itself.
     */
    async reconnected(): Promise<FlowOutcome | null> {
        if (this.view.unplug !== 'replug' || this.replugWait) return null;
        const seq = ++this.seq;
        const cam = this.a!.camTest;
        let why: string | null = null;
        this.replugWait = true;
        try {
            const until = performance.now() + UNPLUG_REPLUG_MS;
            this.tick();
            const old = this.lastSample;                             // the last one before the pull still looks fresh for a moment
            for (;;) {
                this.tick();
                const a = this.a!;
                if (seq !== this.seq) return null;
                if (!a.connected) return null;                       // the record gave up: wait for the connect
                if (!a.record.running) { why = await this.samples(); break; }
                if (this.lastSample !== old && this.fresh() && a.camTest.controller.mapHere()) break;
                if (performance.now() > until) { why = '車からの値が届きません。接続を確かめてください。'; break; }
                await this.sleep(200);
            }
        } finally { this.replugWait = false; }
        if (seq !== this.seq) return null;
        this.put({ unplug: 'looking' });
        if (why) return this.no(`${why} ケーブルを抜いたときの確認は、完了していません。`, { unplug: null, running: null });
        // The controller looks at the samples that come after a stop it could not confirm (two in a
        // row, like every return) and, when the DME still holds the cam, ends the diagnostic mode.
        const since = performance.now();
        let seen = cam.controller.state.seenLater;
        while (seen === null && performance.now() - since < UNPLUG_LOOK_MS) {
            await this.sleep(200);
            seen = this.a!.camTest.controller.state.seenLater;
        }
        if (seq !== this.seq) return null;
        cam.beginIdle(null);
        const seconds = (performance.now() - this.unplugSince) / 1000;
        if (seen === 'back') {
            cam.keepIdle(rec => ({ ...rec, unplug: { at: new Date().toISOString(), released: true, seconds } }));
            return this.done({ ok: true, message: 'ケーブルを抜いたあと、DME は指令を解除し、カムは元の角度に戻っていました。確認は合格です。' }, { unplug: null, running: null });
        }
        if (seen === null) {
            // Not read is not "held": the check is still owed, and can be done again.
            return this.no('ケーブルを挿し直したあと、カム角を読めませんでした。ケーブルを抜いたときの確認は、完了していません。もう一度行ってください。', { unplug: null, running: null });
        }
        cam.keepIdle(rec => ({ ...rec, unplug: { at: new Date().toISOString(), released: false, seconds } }));
        return this.no('ケーブルを抜いても、DME は指令を解除していませんでした。この車では走行中の測定に進めません。診断モードを終えて、指令を解除しました。', { unplug: null, running: null });
    }

    private async runRoad(p: Prepared): Promise<FlowOutcome> {
        const cam = this.a!.camTest;
        const why = await this.samples();
        if (why) return { ok: false, message: why };
        const armed = cam.controller.arm(p.plan!);
        if (!armed.ok) return armed;
        const first = await cam.controller.next(1);
        if (!first.ok) return first;
        return {
            ok: true,
            message: p.kind === 'followCheck'
                ? '走行中の動作テストを始めました。いつもどおりに走ってください。'
                : 'カム角の測定を始めました。はじめに、現在値のまま測定します。いつもどおりに走ってください。',
        };
    }
}

export function useVanosFlow(args: FlowArgs) {
    const [host] = useState(() => new FlowHost());
    const [view, setView] = useState<View>(() => host.state);
    useEffect(() => host.subscribe(setView), [host]);
    // After every render: the sequences read what the page holds now.
    useEffect(() => { host.set(args); host.tick(); });

    const { camTest, tabs, hasBin, connected, patches } = args;
    const patchKey = patches ? `${patches.patch}${patches.tankVent}${patches.wotTh}${patches.ds2Vmax}` : '';
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `patches` is a new object each render; its flags are the key
    const facts = useMemo(() => flowFacts({ camTest, tabs, hasBin, patches }), [camTest, tabs, hasBin, patchKey]);
    const step = flowStep(facts);

    // The pulled-cable check goes on by what the link does, not by a press.
    const lost = camTest.state.stopReason === 'linkLost' && camTest.state.phase === 'stopped';
    useEffect(() => { if (lost) host.linkLost(); }, [host, lost]);
    useEffect(() => { if (connected && view.unplug === 'replug') void host.reconnected(); }, [host, connected, view.unplug]);

    const prepare = useCallback((kind?: FlowKind, choice?: CamChoice) => host.prepare(kind, choice), [host]);
    const start = useCallback(() => host.start(), [host]);
    const cancel = useCallback(() => host.cancel(), [host]);
    const live = useMemo<FlowLive>(() => ({
        step: () => flowStep(host.facts()), facts: () => host.facts(),
        prepared: () => host.state.prepared, running: () => host.state.running, unplug: () => host.state.unplug,
        last: () => host.state.last,
        prepare: (kind, cam) => host.prepare(kind, cam), start: () => host.start(), cancel: () => host.cancel(),
        idle: () => host.args?.camTest.idle ?? null, mismatch: () => host.args?.tabs.match ?? null,
        patches: () => {
            const p = host.args?.patches ?? null;
            if (!p) return null;
            const road = roadNext(host.args!.camTest);
            return { inCar: patchesIn(p), missing: patchesMissing(p, road), words: patchWords(p, road) };
        },
        undone: () => host.args?.camTest.undone ?? null,
        undoLast: () => host.args?.camTest.undoLast() ?? null, restoreLast: () => host.args?.camTest.restoreLast() ?? null,
    }), [host]);

    return {
        step, facts,
        /** The confirmation on screen, or null. */
        prepared: view.prepared,
        /** The test that is starting or (the pulled-cable check) waiting on the driver. */
        running: view.running,
        unplug: view.unplug,
        /** What the last prepare / start / cancel said. */
        last: view.last,
        prepare, start, cancel,
        /** The same, for the assistant's bridge: read as the page is now. */
        live,
        idleTries: camTest.idle?.tries ?? NO_TRIES,
        /** What differs between the simulation and the car; null when there is no simulation or BIN. */
        mismatch: tabs.match,
        undone: camTest.undone,
    };
}

const NO_TRIES: readonly IdleTry[] = [];

export type VanosFlow = ReturnType<typeof useVanosFlow>;
