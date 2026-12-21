/**
 * The cam test (Motion design §3.5, §11.1 and §12 D1; review answers 07 and 08): a plan of angle
 * steps that a person arms on the screen while parked, which the app then sends — one numbered step
 * at a time, each only when the gate's conditions hold — and the one stop path every way out goes
 * through.
 *
 * What it guarantees, and the tests in `verify-vanos-cam.mjs` hold it to:
 *
 *   - **Nothing outside an armed plan is ever sent.** There is no "send this angle" method. A plan
 *     is armed only while nothing is commanded and the car is stationary, every angle in it inside
 *     what the map can store. `next(n)` moves to step n only when n is the step after the current
 *     one; any other number, or any call after a stop, does nothing and says why.
 *   - **A step is sent only when the gate holds** at that moment: engine warm, both cams read in a
 *     fresh sample, RO at or below the step's own ceiling (angles are moved before a pull, not
 *     during one). Absent values are refusals, not passes — except the two this record cannot carry
 *     (`GATE_UNCHECKED`), which the screen names.
 *   - **Arrival is judged on samples after the DME accepted the command** (`judgeArrival`), two in
 *     a row, both banks present, the commanded cam's DS2-override bit up. Not arriving in time is a
 *     stop.
 *   - **Every way out is `stop(reason)`**: a stop condition on a sample, a refusal from the DME, a
 *     thrown exception, a lost link, the operator, the voice. It stops the keep-alive first, always,
 *     and then CONFIRMS the cams went back (`judgeReturn`: override bits down, actual at the map's
 *     target), rather than assuming it.
 *
 * ## Going back to the map
 *
 * There is no "release" telegram. The slave drops the override on the background cycle after
 * `b_diag` falls — when the diagnostic session ends (disassembly, `FUN_0002c4a2`). Whether a
 * datalog that keeps polling keeps that session alive is not known yet: it is item ③ of the first
 * idle test. So the stop path is a ladder, and records which rung worked:
 *
 *     1. stop the keep-alive, wait `releaseWaitMs` for the cams to be back
 *     2. if the link can end the diagnostic mode (0x9F), do it, wait again
 *     3. still held: send the map's own angle at the current rpm and RO and keep sending it
 *        ("follow the map") — the cams are then where the DME would put them, and the screen says
 *        the override is still on and the only full stop is the ignition key
 *
 * Rung 3 is the design's fallback ("幅の外でも、車の BIN のマップから出した角度を送り続ける").
 */

import type { VanosAck, VanosPinValue } from '@/lib/dme-link/ds2';
import { VanosPin } from '@/lib/dme-link/ds2';
import {
    type AcceptedCommand, type Cam, type CamReading, type CamVerdict, type StopLimits, type StopReason,
    type StopSample, isStorable, judgeArrival, judgeReturn, planRamp, stopCondition,
} from './camCommand';

/** What the controller needs from the link. `endDiagnosticMode` is optional (rung 2). */
export interface CamLink {
    setVanosTarget(pin: VanosPinValue, angleDegKw: number): Promise<VanosAck>;
    keepAlive(): Promise<boolean>;
    endDiagnosticMode?(): Promise<void>;
}

/**
 * One numbered step. null leaves that cam to the map — only until it is first commanded: there is
 * no telegram that hands ONE cam back, so a plan that commands a cam must keep giving it an angle
 * in every later step (`arm` refuses one that does not).
 */
export interface CamStep {
    n: number;
    intake: number | null;
    exhaust: number | null;
    /** The RO (%) at or below which the cams may be moved for this step. */
    moveMaxRo: number;
    /** What the step is for, in the screen's words. */
    label?: string;
    /**
     * The operating point the step is measured at — the test cell — when the plan comes from the
     * simulation. Step 1's ratio then takes only the samples there (stepResult.ts): the cams are
     * moved at RO ≤ moveMaxRo and the cell is usually above it, so the time between is not the step.
     */
    at?: { rpm: number; ro: number };
}

export interface CamPlan {
    /** 'idle' is the first test (§3.5 ① – ④); a 'drive' plan needs it passed. */
    kind: 'idle' | 'drive';
    steps: CamStep[];
}

export interface GateSample extends Omit<StopSample, 'atMs'> {
    rpm?: number;
    rawLoad?: number;
    coolantTemp?: number;
    vehicleSpeed?: number;
}

export interface CamControllerOptions {
    minCoolantC: number;
    /** A sample older than this does not count as "the cams were read". */
    freshMs: number;
    rampStepDeg: number;
    rampIntervalMs: number;
    keepAliveMs: number;
    arrivalTimeoutMs: number;
    releaseWaitMs: number;
    /** While following the map after a failed release: how often to re-send. */
    mapFollowMs: number;
    /** Stationary for arming, km/h. */
    parkedMaxKmh: number;
    limits: Partial<StopLimits>;
}

export const CAM_CONTROLLER_DEFAULTS: CamControllerOptions = {
    minCoolantC: 75,
    freshMs: 1000,
    rampStepDeg: 2,
    rampIntervalMs: 150,
    keepAliveMs: 2000,
    arrivalTimeoutMs: 6000,
    releaseWaitMs: 3000,
    mapFollowMs: 400,
    parkedMaxKmh: 2,
    limits: {},
};

/** Two conditions the D1 gate names that the VANOS record cannot read; the screen says so. */
export const GATE_UNCHECKED = ['oilTemp', 'voltage'] as const;

export type CamPhase =
    | 'idle'          // no plan
    | 'armed'         // a plan, nothing commanded yet (or between steps, at the last arrival)
    | 'moving'        // ramping / waiting for arrival
    | 'holding'       // arrived at step n
    | 'stopping'      // the stop ladder is running
    | 'stopped'       // the cams are confirmed back on the map
    | 'mapFollow';    // the override would not drop; the map's angle is being sent

export type ReleaseRung = 'keepAliveStopped' | 'diagnosticEnded' | 'none';

export interface CamState {
    phase: CamPhase;
    plan: CamPlan | null;
    /** The step the cams are at or moving to; 0 before the first. */
    step: number;
    /** What was last sent per cam (null = never / left to the map). */
    sent: { intake: number | null; exhaust: number | null };
    command: AcceptedCommand | null;
    keepAliveOn: boolean;
    stopReason: StopReason | null;
    releasedBy: ReleaseRung | null;
    /** From the stop to the confirmed return, ms (the idle test's item ②). */
    releasedAfterMs: number | null;
    /** Plain words for the screen, Japanese. Always says what is happening and what to do. */
    message: string;
}

export interface CamDeps {
    link: CamLink;
    now(): number;
    sleep(ms: number): Promise<void>;
    setInterval(fn: () => void, ms: number): unknown;
    clearInterval(handle: unknown): void;
    /** The map's own target at the sample's rpm and RO, for rung 3. Null when the BIN cannot say. */
    mapTarget?(s: GateSample): { intake: number; exhaust: number } | null;
    /** Reference ignition for the sample's cell, or null (then that stop condition is not checked). */
    ignitionRef?(s: GateSample): number | null;
    onChange?(state: CamState): void;
}

export type Refusal =
    | 'notIdle' | 'emptyPlan' | 'badNumbering' | 'notStorable' | 'cantHandBack' | 'notParked' | 'idleTestFirst'
    | 'noPlan' | 'stopped' | 'busy' | 'wrongStep' | 'planEnd'
    | 'cold' | 'noCams' | 'staleCams' | 'loadTooHigh';

export interface Outcome { ok: boolean; refusal?: Refusal; message: string }

const CAMS: readonly Cam[] = ['intake', 'exhaust'];
const pinOf = (cam: Cam): VanosPinValue => (cam === 'intake' ? VanosPin.INTAKE : VanosPin.EXHAUST);
const has = (x: number | undefined): x is number => typeof x === 'number' && Number.isFinite(x);

const STOP_WORDS: Record<StopReason, string> = {
    egt: '排気温度が上限を超えました',
    lean: 'λ 積分器が 1.15 を超えました（薄い側）',
    ignition: '点火時期が基準より 4 度以上遅れました',
    camGap: '実角と目標の差が 10 度に近づきました',
    linkLost: 'リンクが落ちました',
    recordEnded: '記録が終わりました',
    arrivalTimeout: '時間内に指令の角度へ届きませんでした',
    refused: 'DME が指令を受けませんでした',
    exception: '指令の途中で例外が起きました',
    operator: '止めるが押されました',
};

export class CamTestController {
    private readonly o: CamControllerOptions;
    private readonly readings: (CamReading & GateSample)[] = [];
    private latest: (GateSample & { atMs: number }) | null = null;
    private keepAliveHandle: unknown = null;
    private followHandle: unknown = null;
    /** Bumped by every stop, so an in-flight ramp sees it and gives up. */
    private epoch = 0;
    private seq = 0;
    private idlePassed: boolean;
    private s: CamState;

    private readonly d: CamDeps;

    constructor(deps: CamDeps, opts: Partial<CamControllerOptions> = {}, idleTestPassed = false) {
        this.d = deps;
        this.o = { ...CAM_CONTROLLER_DEFAULTS, ...opts };
        this.idlePassed = idleTestPassed;
        this.s = {
            phase: 'idle', plan: null, step: 0, sent: { intake: null, exhaust: null }, command: null,
            keepAliveOn: false, stopReason: null, releasedBy: null, releasedAfterMs: null,
            message: '計画がありません。停車中に計画を構えてください。',
        };
    }

    get state(): CamState { return { ...this.s, sent: { ...this.s.sent } }; }
    get idleTestPassed(): boolean { return this.idlePassed; }

    private set(patch: Partial<CamState>) {
        this.s = { ...this.s, ...patch };
        this.d.onChange?.(this.state);
    }

    /** Record that the first idle test passed (a person confirms ① – ④ on the screen). */
    markIdleTestPassed(): void { this.idlePassed = true; }

    // ── Samples ──────────────────────────────────────────────────────────────────────────────────

    /** Every live sample goes through here. Checks the stop conditions while anything is commanded. */
    onSample(sample: GateSample): void {
        const atMs = this.d.now();
        const r = { ...sample, atMs };
        this.latest = r;
        if (has(r.evan1Ist) || has(r.avan1Ist) || has(r.evan1St)) {
            this.readings.push(r);
            if (this.readings.length > 400) this.readings.splice(0, this.readings.length - 400);
        }
        if (this.s.phase === 'moving' || this.s.phase === 'holding') {
            const ref = this.d.ignitionRef?.(sample) ?? null;
            const why = stopCondition(r, this.s.sent, ref, this.o.limits);
            if (why) void this.stop(why);
        }
    }

    /** The link went away. Same path as everything else. */
    onLinkLost(): void { this.endWithoutSamples('linkLost'); }

    /** The record stopped: no more samples will come, so nothing after this can be confirmed. */
    onRecordEnded(): void { this.endWithoutSamples('recordEnded'); }

    private endWithoutSamples(reason: 'linkLost' | 'recordEnded') {
        if (this.s.keepAliveOn || this.s.phase === 'moving' || this.s.phase === 'holding' || this.s.phase === 'mapFollow') {
            void this.stop(reason);
        }
    }

    // ── Arming ───────────────────────────────────────────────────────────────────────────────────

    arm(plan: CamPlan): Outcome {
        if (!['idle', 'armed', 'stopped'].includes(this.s.phase) || this.s.command) {
            return this.refuse('notIdle', '指令が出ている間は計画を構えられません。先に止めてください。');
        }
        if (plan.steps.length === 0) return this.refuse('emptyPlan', '段の無い計画です。');
        if (plan.steps.some((st, i) => st.n !== i + 1)) return this.refuse('badNumbering', '段の番号は 1 から順に振ってください。');
        for (const st of plan.steps) {
            for (const cam of CAMS) {
                const a = st[cam];
                if (a !== null && !isStorable(cam, a)) {
                    return this.refuse('notStorable', `段 ${st.n} の${cam === 'intake' ? '吸気' : '排気'} ${a}° は、マップに書き戻せる範囲の外です（吸気 0〜60、排気 0〜45 °KW）。`);
                }
            }
        }
        for (const cam of CAMS) {
            const first = plan.steps.findIndex(st => st[cam] !== null);
            const back = first < 0 ? undefined : plan.steps.slice(first).find(st => st[cam] === null);
            if (back) {
                return this.refuse('cantHandBack', `段 ${back.n} で${cam === 'intake' ? '吸気' : '排気'}をマップに戻す形になっています。`
                    + '片方のカムだけをマップに戻す電文は無いので、一度動かしたカムには後の段でも角度を入れてください。');
            }
        }
        if (plan.kind === 'drive' && !this.idlePassed) {
            return this.refuse('idleTestFirst', '走行の計画の前に、アイドルでの最初の確認（受理・戻り・ログ中の解除・抜いたとき）を済ませてください。');
        }
        const v = this.latest?.vehicleSpeed;
        if (!has(v) || v > this.o.parkedMaxKmh) {
            return this.refuse('notParked', has(v) ? '計画は停車中に構えてください。' : '車速が読めていません。接続して記録を始めてから、停車中に構えてください。');
        }
        this.set({
            phase: 'armed', plan, step: 0, command: null, stopReason: null, releasedBy: null, releasedAfterMs: null,
            sent: { intake: null, exhaust: null },
            message: `計画を構えました（${plan.steps.length} 段）。「次へ」で段 1 へ進みます。`,
        });
        return { ok: true, message: this.s.message };
    }

    // ── Stepping ─────────────────────────────────────────────────────────────────────────────────

    /** The gate at this moment, for step `st`. */
    gate(st: CamStep): Outcome {
        const s = this.latest;
        const now = this.d.now();
        if (!s) return this.refuse('noCams', 'サンプルがまだありません。', false);
        if (!has(s.coolantTemp) || s.coolantTemp < this.o.minCoolantC) {
            return this.refuse('cold', `水温が ${this.o.minCoolantC} °C に届いていません。`, false);
        }
        const cam = [...this.readings].reverse().find(r => has(r.evan1Ist) && has(r.avan1Ist) && has(r.evan1St) && has(r.avan1St));
        if (!cam) return this.refuse('noCams', '両方のカムの実角が読めていません。VANOS の記録で始めてください。', false);
        if (now - cam.atMs > this.o.freshMs) return this.refuse('staleCams', 'カムの実角が古くなっています。', false);
        if (!has(s.rawLoad) || s.rawLoad > st.moveMaxRo) {
            return this.refuse('loadTooHigh', `角度を動かすのは RO ${st.moveMaxRo} % 以下のときだけです。アクセルを戻してください。`, false);
        }
        return { ok: true, message: '条件が揃っています。' };
    }

    /**
     * Go to step `n`. Only the step after the current one; the voice and the screen both come here.
     * Resolves when the cams arrived, or the step was refused, or a stop happened on the way.
     */
    async next(n: number): Promise<Outcome> {
        const plan = this.s.plan;
        if (this.s.phase === 'stopped' || this.s.phase === 'stopping' || this.s.phase === 'mapFollow') {
            return this.refuse('stopped', '止めたあとです。続けるには計画を構え直してください。', false);
        }
        if (!plan || this.s.phase === 'idle') return this.refuse('noPlan', '構えた計画がありません。', false);
        if (this.s.phase === 'moving') return this.refuse('busy', `段 ${this.s.step} へ動いている途中です。`, false);
        if (n !== this.s.step + 1) {
            return this.refuse('wrongStep', `いまは段 ${this.s.step} です。次は段 ${this.s.step + 1} で、段 ${n} ではありません。`, false);
        }
        const st = plan.steps[n - 1];
        if (!st) return this.refuse('planEnd', '計画の最後の段まで来ています。', false);
        const g = this.gate(st);
        if (!g.ok) return g;

        const epoch = this.epoch;
        this.set({ phase: 'moving', step: n, command: null, message: `段 ${n} へ動かしています…` });
        try {
            this.startKeepAlive();          // hold the session before anything is commanded
            const ramps = CAMS.map(cam => {
                const want = st[cam];
                if (want === null) return [] as number[];
                const from = this.s.sent[cam] ?? this.actual(cam) ?? want;
                return planRamp(from, want, this.o.rampStepDeg);
            });
            const len = Math.max(ramps[0].length, ramps[1].length, 1);
            for (let i = 0; i < len; i++) {
                for (const [k, cam] of CAMS.entries()) {
                    const want = st[cam];
                    if (want === null) continue;
                    const angle = ramps[k][i] ?? (i === 0 && ramps[k].length === 0 ? want : undefined);
                    if (angle === undefined) continue;
                    if (epoch !== this.epoch) return { ok: false, message: this.s.message };
                    const ack = await this.d.link.setVanosTarget(pinOf(cam), angle);
                    if (epoch !== this.epoch) return { ok: false, message: this.s.message };
                    if (!ack.accepted) {
                        await this.stop('refused', ack.message);
                        return { ok: false, message: this.s.message };
                    }
                    this.set({ sent: { ...this.s.sent, [cam]: angle } });
                }
                if (i < len - 1) await this.d.sleep(this.o.rampIntervalMs);
            }
            const command: AcceptedCommand = {
                seq: ++this.seq, intake: st.intake, exhaust: st.exhaust, acceptedAtMs: this.d.now(),
            };
            this.set({ command, message: `段 ${n} の角度を送りました。届くのを待っています…` });
            const deadline = command.acceptedAtMs + this.o.arrivalTimeoutMs;
            while (this.d.now() < deadline) {
                if (epoch !== this.epoch) return { ok: false, message: this.s.message };
                const v = judgeArrival(command, this.readings);
                if (v.ok) {
                    this.set({ phase: 'holding', message: this.arrivedWords(st) });
                    return { ok: true, message: this.s.message };
                }
                await this.d.sleep(100);
            }
            if (epoch === this.epoch) await this.stop('arrivalTimeout', this.arrivalWhy(judgeArrival(command, this.readings)));
            return { ok: false, message: this.s.message };
        } catch (e) {
            if (epoch === this.epoch) await this.stop('exception', e instanceof Error ? e.message : String(e));
            return { ok: false, message: this.s.message };
        }
    }

    // ── The one way out ──────────────────────────────────────────────────────────────────────────

    /**
     * Stop. From anyone, at any time, as often as called. The keep-alive stops first; then the
     * ladder confirms the cams are back on the map (see the header).
     */
    async stop(reason: StopReason = 'operator', detail?: string): Promise<CamState> {
        if (this.s.phase === 'stopping') return this.state;
        // Already stopped: keep the account of THAT stop. A second stop (the voice after a lost link,
        // the button after an automatic stop) used to find nothing commanded and replace it with
        // "nothing was commanded, the cams are on the map" — said of a stop that had not confirmed
        // anything (workflow simulation, verify:vanos-workflow 2.8).
        if (this.s.phase === 'stopped') return this.state;
        this.epoch++;
        this.stopKeepAlive();
        this.stopFollow();
        const commanded = this.s.sent.intake !== null || this.s.sent.exhaust !== null || this.s.command !== null;
        const why = `${STOP_WORDS[reason]}${detail ? `（${detail}）` : ''}`;
        if (!commanded) {
            this.set({
                phase: this.s.plan ? 'stopped' : 'idle', stopReason: reason, releasedBy: 'none', command: null,
                message: `${why}。指令は出ていませんでした。カムは DME のマップのままです。`,
            });
            return this.state;
        }
        if (reason === 'recordEnded') {
            // The link is still up and the app's own idle keep-alive may hold the session open, so
            // the override would outlive the record. End the diagnostic mode now; with no samples
            // coming, that is all this side can do, and the words say so.
            let ended = false;
            if (this.d.link.endDiagnosticMode) {
                try { await this.d.link.endDiagnosticMode(); ended = true; } catch { /* said below */ }
            }
            this.set({
                phase: 'stopped', stopReason: reason, command: null, releasedBy: null,
                sent: { intake: null, exhaust: null },
                message: `${why}。${ended ? '診断モードを終えて保持を外しました' : '診断モードを終えられませんでした'}。`
                    + '記録が無いので、戻ったことは確かめていません。VANOS の記録をもう一度始めて、カムが DME のマップの角度にあることを見てください。',
            });
            return this.state;
        }
        if (reason === 'linkLost') {
            // Nothing can be sent or read. The DME drops the override itself once the session is
            // gone (b_diag falls); this side cannot confirm it, and says so instead of pretending.
            this.set({
                phase: 'stopped', stopReason: reason, command: null, releasedBy: null,
                sent: { intake: null, exhaust: null },
                message: `${why}。通信が途絶えると DME は保持をやめますが、ここからは戻ったことを確かめられません。`
                    + 'つなぎ直して、カムが DME のマップの角度にあることを見てください。',
            });
            return this.state;
        }
        this.set({ phase: 'stopping', stopReason: reason, command: null, message: `${why}。指令をやめ、マップに戻るのを確かめています…` });

        const stoppedAt = this.d.now();
        if ((await this.waitReturn(stoppedAt)).ok) return this.released('keepAliveStopped', why, stoppedAt);

        if (this.d.link.endDiagnosticMode) {
            try { await this.d.link.endDiagnosticMode(); } catch { /* the next rung still runs */ }
            if ((await this.waitReturn(this.d.now())).ok) return this.released('diagnosticEnded', why, stoppedAt);
        }

        this.startFollow();
        this.set({
            phase: 'mapFollow', releasedBy: null,
            message: `${why}。保持が外れませんでした。カムが DME のマップと同じ角度になるよう、マップの角度を送り続けています。`
                + '完全に止めるには、停車してキーを OFF にしてください。',
        });
        return this.state;
    }

    /** Drop everything, e.g. on unmount. Stops timers without waiting. */
    dispose(): void {
        this.epoch++;
        this.stopKeepAlive();
        this.stopFollow();
    }

    // ── Internals ────────────────────────────────────────────────────────────────────────────────

    private released(rung: ReleaseRung, why: string, stoppedAt: number): CamState {
        // The return is judged on two samples in a row; the first of them is when it happened.
        const back = this.readings.filter(r => r.atMs > stoppedAt).slice(-2)[0]?.atMs ?? this.d.now();
        const after = Math.max(0, back - stoppedAt);
        this.set({
            phase: 'stopped', releasedBy: rung, releasedAfterMs: after, sent: { intake: null, exhaust: null },
            message: `${why}。カムは DME のマップに戻りました（${rung === 'keepAliveStopped' ? 'キープアライブを止めて' : '診断モードを終えて'}、`
                + `${(after / 1000).toFixed(1)} 秒で確かめました）。`,
        });
        return this.state;
    }

    private async waitReturn(since: number): Promise<CamVerdict> {
        const deadline = since + this.o.releaseWaitMs;
        let v = judgeReturn(since, this.readings);
        while (!v.ok && this.d.now() < deadline) {
            await this.d.sleep(100);
            v = judgeReturn(since, this.readings);
        }
        return v;
    }

    private startKeepAlive() {
        if (this.keepAliveHandle !== null) return;
        // Best effort by contract: never awaited, nothing branches on it — a heartbeat.
        this.keepAliveHandle = this.d.setInterval(() => { void this.d.link.keepAlive().catch(() => false); }, this.o.keepAliveMs);
        this.set({ keepAliveOn: true });
    }

    private stopKeepAlive() {
        if (this.keepAliveHandle !== null) this.d.clearInterval(this.keepAliveHandle);
        this.keepAliveHandle = null;
        if (this.s.keepAliveOn) this.set({ keepAliveOn: false });
    }

    private startFollow() {
        if (this.followHandle !== null) return;
        const send = async () => {
            const s = this.latest;
            const t = s ? this.d.mapTarget?.(s) : null;
            if (!t) return;
            for (const cam of CAMS) {
                const want = Math.round(t[cam]);
                if (!isStorable(cam, want)) continue;
                const from = this.s.sent[cam] ?? this.actual(cam) ?? want;
                const step = planRamp(from, want, this.o.rampStepDeg)[0];
                if (step === undefined) continue;
                try {
                    const ack = await this.d.link.setVanosTarget(pinOf(cam), step);
                    if (ack.accepted) this.set({ sent: { ...this.s.sent, [cam]: step } });
                } catch { /* keep trying; the key is the stop */ }
            }
        };
        this.followHandle = this.d.setInterval(() => { void send(); }, this.o.mapFollowMs);
        // The session has to stay open for the followed angle to be held at all.
        this.startKeepAlive();
    }

    private stopFollow() {
        if (this.followHandle !== null) this.d.clearInterval(this.followHandle);
        this.followHandle = null;
    }

    private actual(cam: Cam): number | null {
        const r = [...this.readings].reverse().find(x => has(cam === 'intake' ? x.evan1Ist : x.avan1Ist));
        if (!r) return null;
        return Math.round((cam === 'intake' ? r.evan1Ist : r.avan1Ist) as number);
    }

    private arrivedWords(st: CamStep): string {
        const part = (cam: Cam) => (st[cam] === null ? `${cam === 'intake' ? '吸気' : '排気'}はマップのまま` : `${cam === 'intake' ? '吸気' : '排気'} ${st[cam]}°`);
        return `段 ${st.n} に届きました（${part('intake')}、${part('exhaust')}）。${st.label ?? ''}`.trim();
    }

    private arrivalWhy(v: CamVerdict): string {
        switch (v.problem) {
            case 'missing': return '片方のカムが読めていませんでした';
            case 'notLatched': return 'VANOS の準備（EVAN1_ST bit 3）が立っていませんでした';
            case 'notOverridden': return 'DME が指令に切り替えていませんでした（状態の bit 2 が立たない）';
            case 'notTracking': return '実角が指令の角度に来ませんでした';
            case 'otherMoving': return 'マップのままのカムが目標から離れていました';
            default: return '指令のあとのサンプルが来ませんでした';
        }
    }

    private refuse(refusal: Refusal, message: string, show = true): Outcome {
        if (show) this.set({ message });
        return { ok: false, refusal, message };
    }
}
