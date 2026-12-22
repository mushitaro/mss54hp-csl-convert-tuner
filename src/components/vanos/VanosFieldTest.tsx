'use client';

import React, { useEffect, useState } from 'react';
import { ListPlus, Pause, Play, TriangleAlert } from 'lucide-react';
import { useDialogLang } from '@/hooks/useDialogLang';
import type { CamTest } from '@/hooks/useCamTest';
import type { VanosTabs } from '@/hooks/useVanosTabs';
import { STOP_LIMITS } from '@/lib/vanos/camCommand';
import { TEST_MATCH, type StepVerdict, type TestCell, type TestStep } from '@/lib/vanos/estimateV2';
import type { SessionEstimate } from '@/lib/vanos/notebookEstimate';
import VanosBaseline, { type VanosRunInput } from '@/components/VanosBaseline';
import VanosCamTest from '@/components/VanosCamTest';
import type { AdaptationSnapshot } from '@/lib/dme-link/adaptationBlocks';
import { expectedHz, LOG_PROFILES } from '@/lib/log-engine/logProfile';
import { BadEstimates, LABEL, NoBinNotice, SimSourceLine, useBoxSize } from './shared';

/**
 * FIELD TEST — the second VANOS tab (owner, 2026-12-19: "手順を描いて…もっとアニメティックで視覚的に").
 *
 * The drive that checks the simulation, drawn as it goes: which cell, which step, where to put the
 * car (rpm across, opening up — the box to hold it in and the band to move the cam in), and what the
 * λ integrator should do while it is held. PLAY runs the procedure as a picture; the step buttons
 * jump to one. The clock is an example of the timing, not the controller's: the steps are sent and
 * held by CAM TEST below, which arms only parked and moves on only when told (here or by voice).
 *
 * GRAPH carries the λ integrator's expected range for every test step, and what the car gave back
 * once a step has been held.
 *
 * Three layouts of the same procedure, by the screen it is read on (design canvas, nav and phone
 * boards): a desk gets the cam dials and five lanes; a short screen (a head unit, a phone held
 * sideways) the step strip; an upright phone three lanes.
 */

// The example timing (seconds): move the cam at low opening, open up and hold, lift.
const STEP = 22, MOVE = 4, RAMP = 1, HOLD_END = 20;
const C = { blue: '#26AEE4', blue5: '#0A9BDB', blue3: '#6CCBEF', violet: '#9B84E8', violet3: '#B9A6EE', red3: '#F87A7F', ink: '#F2F2F5', s3: '#C6C6CF', s4: '#9A9AA8', s5: '#70707E', s6: '#4C4C58', s7: '#2A2A33', s8: '#17171C' };
const TEST_FILL = ['rgba(10,155,219,.45)', 'rgba(155,132,232,.45)', 'rgba(248,122,127,.45)'];
const MONO = 'JetBrains Mono, ui-monospace, monospace';
const rpmS = (v: number) => Math.round(v).toLocaleString('en-US');
const sgi = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v)}`;

const TEXT = {
    en: {
        where: 'Cell', step: 'Step', play: 'PLAY', pause: 'PAUSE', playAria: 'Run the procedure', pauseAria: 'Stop the procedure',
        plan: 'PLAN', planAria: 'Put this cell\'s steps into CAM TEST below', planned: (w: string) => `${w} is in CAM TEST — arm it there, parked.`,
        full: 'full load', others: (n: number) => `OTHER CELLS (${n})`, fewer: 'TODAY\'S CELLS', orderNote: 'Cells are in driving order: part load first, full load last. A cell is offered when the simulation says the angle matters there and the car was driven there (BASELINE below).',
        proposed: (g: number) => `Drive this band at full load in gear ${g} on the usual road and record it: then it can be planned.`,
        notToday: {
            noBaseline: 'No plan yet: first drive the usual road and record it (BASELINE below).',
            notInResults: 'No plan: the simulation file has no effect listed for this cell.',
            notDriven: 'No plan today: the car was not driven in this cell.',
            notSteady: 'No plan today: the car passed through this cell, never with a pedal steady enough for the app to follow.',
            noUsable: 'No plan today: the car passed through this cell, and none of it was usable.',
            pullsTooFast: 'No plan today: every full-load pull crossed this band too fast.',
        } as Record<string, string>,
        leftOut: 'Not in this plan:',
        up: 'more air', down: 'less air',
        move: 'MOVE', hold: 'HOLD', lift: 'LIFT',
        moveW: 'move', holdW: 'measure', liftW: 'lift',
        stepName: (k: number, test: boolean, cam: string, a: number) => `Step ${k} · ${test ? 'test' : 'reference'} ${cam} ${a}°`,
        doMove: (cam: string, a: number, ro: number) => `Keep the opening at or below ${ro} %; command ${cam} ${a}° and wait until the actual angle is there.`,
        doHold: (r: string, ro: string, s: number) => `Hold ${r} rpm ±${TEST_MATCH.rpm} at RO ${ro} (${s} s left). The λ integrator is recorded.`,
        doLift: 'Lift. On to the next step.',
        expect: 'λ INT. EXPECTED', other: 'not moved', clock: 'example timing',
        cam: { intake: 'intake', exhaust: 'exhaust' }, CAM: { intake: 'INTAKE', exhaust: 'EXHAUST' },
        lane: { ro: 'RO', rpm: 'RPM', lambda: 'λ INT.' },
        box: 'measure', moveBand: (ro: number) => `move RO ≤ ${ro} %`,
        lean: (pct: number, lim: number) => `The top of a step's range (+${pct.toFixed(0)} %) goes past the app's lean stop (λ integrator ${lim.toFixed(2)}): if the air really rises that much, the app stops that step itself. A stop there is still a reading in the expected direction.`,
        note: 'The picture is the procedure with an example clock. The steps are sent from CAM TEST below: armed parked, moved on by the passenger or by voice.',
        none: 'No simulation with a field test in this session yet. When the PC adds one, the procedure is drawn here.',
        chart: 'λ INTEGRATOR — EXPECTED AND MEASURED', chartSub: 'air change when the cam moves',
        measured: 'measured (from the held steps)',
        verdict: { inside: 'inside the range', above: 'above the range', below: 'below the range', reversed: 'opposite direction', noExpectation: '—', noMeasurement: 'not held yet' } as Record<StepVerdict, string>,
        rule: 'Inside the band, the simulation\'s reading holds. Outside it, doubt the calculation first.',
        practice: 'PRACTICE: the samples are made up. Good for rehearsing the drive, meaningless about the cams.',
        hz: (hz: string) => `The VANOS record reads about ${hz} samples a second.`,
    },
    ja: {
        where: 'セル', step: 'ステップ', play: 'PLAY', pause: 'PAUSE', playAria: '手順を動かす', pauseAria: '手順を止める',
        plan: 'PLAN', planAria: 'このセルのステップを、下の CAM TEST に入れる', planned: (w: string) => `${w} のステップを CAM TEST に入れました。停車中に、CAM TEST で計画をセットしてください。`,
        full: '全開', others: (n: number) => `ほかのセル（${n}）`, fewer: '今回のセルだけ', orderNote: 'セルは走る順に並んでいます。部分負荷が先、全開が最後です。計画にできるのは、シミュレーションで、角度を変えると空気量が変わると出ていて、実際に走った記録もあるセルです（下の BASELINE）。',
        proposed: (g: number) => `いつもの道で、この回転数の範囲を、全開の ${g} 速で通って記録すると、計画にできるようになります。`,
        notToday: {
            noBaseline: 'まだ計画にできません。先に、いつもの道を走って記録します（下の BASELINE）。',
            notInResults: '計画にできません。シミュレーションのファイルに、このセルの空気量の変化がありません。',
            notDriven: '今回は計画にできません。このセルを走った記録がありません。',
            notSteady: '今回は計画にできません。このセルは通りましたが、アクセルが一定の間が無く、アプリがカムを追従させられませんでした。',
            noUsable: '今回は計画にできません。このセルは通りましたが、使えるサンプルがありませんでした。',
            pullsTooFast: '今回は計画にできません。全開の加速がどれも、この回転数の範囲を速く通りすぎました。',
        } as Record<string, string>,
        leftOut: 'この計画に入れていないステップ：',
        up: '増えるはず', down: '減るはず',
        move: 'MOVE', hold: 'HOLD', lift: 'LIFT',
        moveW: '動かす', holdW: '測る', liftW: '戻す',
        stepName: (k: number, test: boolean, cam: string, a: number) => `ステップ ${k} · ${test ? '試す' : '基準'} ${cam} ${a}°`,
        doMove: (cam: string, a: number, ro: number) => `開度 ${ro} % 以下のまま、${cam}を ${a}° に指令する。実際のカム角が届くまで待つ。`,
        doHold: (r: string, ro: string, s: number) => `RO ${ro} で ${r} rpm ±${TEST_MATCH.rpm} を保つ（あと ${s} 秒）。λ 積分器を記録する。`,
        doLift: '開度を戻す。次のステップへ。',
        expect: 'λ 積分器 見込み', other: '動かさない', clock: '時間は例',
        cam: { intake: '吸気', exhaust: '排気' }, CAM: { intake: 'INTAKE', exhaust: 'EXHAUST' },
        lane: { ro: 'RO', rpm: 'RPM', lambda: 'λ 積分' },
        box: '測る', moveBand: (ro: number) => `動かす RO ≤ ${ro} %`,
        lean: (pct: number, lim: number) => `見込みの上側（+${pct.toFixed(0)} %）は、アプリが止める薄さの条件（λ 積分器 ${lim.toFixed(2)}）を越えます。空気量が本当にそこまで増えると、そのステップはアプリが止めます。止まったこと自体が、見込みの向きに動いたことを示します。`,
        note: '図は手順の見本で、時間は例です。指令を送るのは下の CAM TEST です。停車中に計画をセットし、走り出したら、同乗者の操作か声の「次へ」でステップを進めます。',
        none: 'このセッションには、実証テストの付いたシミュレーションがまだありません。PC が足すと、ここに手順を描きます。',
        chart: 'λ 積分器の見込みと実測', chartSub: 'カムを動かしたときの空気量の変化',
        measured: '実測（比べ終えたステップから）',
        verdict: { inside: '見込みの範囲の中', above: '見込みより大きい', below: '見込みより小さい', reversed: '向きが逆', noExpectation: '—', noMeasurement: 'まだ測っていない' } as Record<StepVerdict, string>,
        rule: '実測がこの範囲に入れば、シミュレーションは合っている。外れたら、まずシミュレーションを見直す。',
        practice: 'PRACTICE：サンプルは作り物です。走り方の練習用で、カムについては何も分かりません。',
        hz: (hz: string) => `VANOS の記録は、1 秒に約 ${hz} 回読みます。`,
    },
} as const;
type T = (typeof TEXT)['en'] | (typeof TEXT)['ja'];

// ---------------------------------------------------------------------------------------------
// The procedure as a function of the example clock.
// ---------------------------------------------------------------------------------------------

/** Where the cell is measured: a full-load cell with the pedal down, a part-load cell held at its
 *  own RO, inside the same margin below and above it. */
const isFull = (c: TestCell) => c.ro >= TEST_MATCH.fullLoadRo;
const holdAt = (c: TestCell) => (isFull(c) ? 100 : c.ro);
const holdTop = (c: TestCell) => (isFull(c) ? 100 : c.ro + (c.ro - c.hold_ro_min));
/** The opening to hold, in the screen's words: "≥ 85 %" at full load, "28–32 %" at part load. */
const roBand = (c: TestCell) => (isFull(c) ? `≥ ${c.hold_ro_min} %` : `${c.hold_ro_min}–${holdTop(c)} %`);
const roAt = (t: number, moveRo: number, cell: TestCell) => {
    const l = t % STEP;
    const top = holdAt(cell), low = Math.min(moveRo * 0.75, top);
    return l < MOVE ? low : l < MOVE + RAMP ? low + (top - low) * (l - MOVE) / RAMP
        : l < HOLD_END ? top : top - (top - low) * (l - HOLD_END) / (STEP - HOLD_END);
};
/** The car's rpm in the picture: drifting while the cam moves, inside ±150 while it is measured. */
const rpmAt = (rpm: number, t: number) => {
    const l = t % STEP, hold = l >= MOVE + RAMP && l < HOLD_END;
    return rpm + (hold ? 60 : 210) * Math.sin(t * 0.9) + (hold ? 0 : 40);
};
/** The moved cam: the command steps at the step's start, the actual follows in under a second. */
const angleAt = (steps: readonly TestStep[], t: number) => {
    const k = Math.min(steps.length - 1, Math.floor(t / STEP)), l = t - k * STEP;
    const prev = k === 0 ? steps[0].angle_display : steps[k - 1].angle_display, cmd = steps[k].angle_display;
    return { cmd, now: prev + (cmd - prev) * (1 - Math.exp(-l / 0.8)) };
};
const bandOf = (st: TestStep) => (st.role === 'test' && st.expected ? { lo: st.expected.min_pct, hi: st.expected.max_pct } : { lo: -3, hi: 3 });
const testFill = (steps: readonly TestStep[], st: TestStep) => {
    const i = steps.filter(s => s.role === 'test').indexOf(st);
    return i < 0 ? 'rgba(112,112,126,.2)' : TEST_FILL[i % TEST_FILL.length];
};

interface Ctx { cell: TestCell; steps: readonly TestStep[]; t: number; k: number; total: number; moveRo: number; tx: T }

// ---------------------------------------------------------------------------------------------

interface Props {
    tabs: VanosTabs;
    estimates: readonly SessionEstimate[];
    hasBinary: boolean;
    onRead: (() => void) | null;
    /** The MAP pane is on screen: the picture only runs while someone can see it. */
    onScreen: boolean;
    camTest: CamTest;
    canCommandCams: boolean;
    recording: boolean;
    sessionId: string | null;
    loadRuns: (() => Promise<VanosRunInput[]>) | null;
    /** PRACTICE is on: the samples are made up, and the screen says so. */
    practice: boolean;
    /** Clear the VANOS adaptation and read it back; null while it cannot run. */
    onClearVanos: (() => Promise<AdaptationSnapshot | null>) | null;
}

export default function VanosFieldTest({ tabs, estimates, hasBinary, onRead, onScreen, camTest, canCommandCams, recording, sessionId, loadRuns, practice, onClearVanos }: Props) {
    const tx = TEXT[useDialogLang()];
    const est = tabs.sim?.estimate ?? null;
    const cells = est?.test.cells ?? [];
    const cell = cells[tabs.ftCell] ?? null;
    const offered = tabs.order.find(o => o.index === tabs.ftCell)?.today ?? null;
    const whereS = (rpm: number, ro: number) => `${rpmS(rpm)} rpm · ${ro >= TEST_MATCH.fullLoadRo ? tx.full : `RO ${ro}`}`;
    const steps = cell?.steps ?? [];
    const total = Math.max(1, steps.length) * STEP;
    const [t, setT] = useState(STEP + 8);
    const [playing, setPlaying] = useState(true);
    const [showAll, setShowAll] = useState(false);
    const [reduced, setReduced] = useState(false);

    useEffect(() => {
        const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
        const on = () => setReduced(mq.matches);
        on();
        mq.addEventListener('change', on);
        return () => mq.removeEventListener('change', on);
    }, []);
    const running = playing && !reduced && onScreen && !!cell;
    useEffect(() => {
        if (!running) return;
        const h = setInterval(() => setT(v => (v + 0.25) % total), 100);
        return () => clearInterval(h);
    }, [running, total]);

    if (!hasBinary) return <div className="h-full w-full overflow-y-auto"><NoBinNotice onRead={onRead} /></div>;

    const tt = t % total;
    const k = Math.min(steps.length - 1, Math.floor(tt / STEP));
    const moveRo = est?.test.move_max_ro ?? 20;
    const ctx: Ctx | null = cell ? { cell, steps, t: tt, k, total, moveRo, tx } : null;
    const leanPct = (STOP_LIMITS.lambdaMax - 1) * 100;
    const leanTop = cell ? Math.max(...cell.steps.map(s => s.expected?.max_pct ?? -Infinity)) : -Infinity;

    return (
        <div className="h-full w-full overflow-y-auto">
            <div className="space-y-1 border-b border-slate-800 bg-slate-900/50 px-3 py-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <div role="group" aria-label={tx.where} className="flex flex-wrap gap-1">
                        {(showAll ? tabs.order : tabs.listed).map(({ index: i, cell: c, today }) => {
                            const up = (c.steps.find(s => s.role === 'test')?.expected?.min_pct ?? 0) > 0;
                            const on = i === tabs.ftCell;
                            return (
                                <button key={`${c.rpm}-${c.ro}-${c.cam}`} type="button" aria-pressed={on}
                                    onClick={() => { tabs.setFtCell(i); setT(STEP + 8); }}
                                    className={`flex min-h-[28px] max-[899px]:min-h-[40px] items-center gap-1.5 rounded px-2 transition-colors ${on ? 'bg-blue-600 text-white' : today.offered ? 'bg-slate-800 text-slate-300 hover:text-white' : 'bg-slate-800/50 text-slate-600 hover:text-slate-400'}`}>
                                    <span className="font-mono text-[11px] font-bold">{rpmS(c.rpm)}</span>
                                    <span className="font-mono text-[10px]">{c.ro >= TEST_MATCH.fullLoadRo ? tx.full : `RO ${c.ro}`}</span>
                                    <span className="text-[10px]">{tx.CAM[c.cam]}</span>
                                    <span className={`text-[10px] ${up ? 'text-red-300' : 'text-blue-300'}`}>{up ? '▲' : '▼'}<span className="max-[899px]:hidden"> {up ? tx.up : tx.down}</span></span>
                                </button>
                            );
                        })}
                        {tabs.order.length > tabs.listed.length && (
                            <button type="button" aria-pressed={showAll} onClick={() => setShowAll(v => !v)}
                                className={`${LABEL} flex min-h-[28px] max-[899px]:min-h-[40px] items-center rounded bg-slate-800 px-2 text-blue-400 hover:text-blue-300`}>
                                {showAll ? tx.fewer : tx.others(tabs.order.length - tabs.listed.length)}
                            </button>
                        )}
                    </div>
                    {ctx && (
                        <div role="group" aria-label={tx.step} className="flex gap-1">
                            {steps.map((st, i) => (
                                <button key={i} type="button" aria-pressed={i === k} aria-label={`${tx.step} ${i + 1}`}
                                    onClick={() => setT(i * STEP + 8)}
                                    className={`min-h-[28px] min-w-[28px] max-[899px]:min-h-[40px] max-[899px]:min-w-[40px] rounded font-mono text-[11px] font-bold transition-colors ${i === k ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-400 hover:text-slate-200'}`}>
                                    {i + 1}
                                </button>
                            ))}
                        </div>
                    )}
                    {ctx && !reduced && (
                        <button type="button" onClick={() => setPlaying(p => !p)} aria-label={playing ? tx.pauseAria : tx.playAria}
                            className={`${LABEL} flex min-h-[28px] max-[899px]:min-h-[40px] max-[899px]:min-w-[40px] max-[899px]:justify-center items-center gap-1.5 rounded bg-slate-800 px-2 text-blue-400 hover:text-blue-300`}>
                            {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}<span className="max-[899px]:hidden">{playing ? tx.pause : tx.play}</span>
                        </button>
                    )}
                    {ctx && (
                        <button type="button" disabled={!offered?.offered} onClick={() => tabs.takePlan(tabs.ftCell)} aria-label={tx.planAria} title={tx.planAria}
                            className={`${LABEL} ml-auto flex min-h-[28px] max-[899px]:min-h-[40px] items-center gap-1.5 rounded bg-slate-800 px-2 text-slate-200 hover:text-white disabled:text-slate-600`}>
                            <ListPlus className="h-3 w-3" />{tx.plan}
                        </button>
                    )}
                </div>
                {offered && !offered.offered && <p className="text-[11px] leading-relaxed text-amber-300">{tx.notToday[offered.why]}</p>}
                {offered && !offered.offered && offered.proposedGear !== null && <p className="text-[11px] leading-relaxed text-amber-300">{tx.proposed(offered.proposedGear)}</p>}
                <div className="text-[10px] [@media(max-height:560px)]:hidden"><SimSourceLine sim={tabs.sim} matches={tabs.matches} elsewhere={tabs.elsewhere} earlier={tabs.earlier} /></div>
            </div>
            <BadEstimates list={estimates} />

            {!ctx && <p className="p-4 text-[11px] leading-relaxed text-slate-500">{tx.none}</p>}

            {ctx && (
                <div className="space-y-2 p-3">
                    <div className="flex flex-wrap gap-2 max-[899px]:flex-nowrap max-[899px]:flex-col [@media(max-width:899px)_and_(max-height:560px)]:flex-row">
                        <NowCard ctx={ctx} />
                        <div className="hidden shrink-0 min-[900px]:block"><Dials ctx={ctx} /></div>
                        <Aim ctx={ctx} />
                    </div>
                    <div className="hidden [@media(max-width:899px)_and_(max-height:560px)]:block"><Strip ctx={ctx} /></div>
                    <div className="hidden max-[899px]:block [@media(max-width:899px)_and_(max-height:560px)]:hidden"><Lanes ctx={ctx} lanes={['ro', 'cam', 'lambda']} height={220} /></div>
                    <div className="hidden min-[900px]:block"><Lanes ctx={ctx} lanes={['ro', 'rpm', 'cam', 'other', 'lambda']} height={430} /></div>
                    {leanTop > leanPct && (
                        <p className="flex gap-2 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] leading-relaxed text-amber-200">
                            <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />{tx.lean(leanTop, STOP_LIMITS.lambdaMax)}
                        </p>
                    )}
                    {est?.test.what && <p className="text-[11px] leading-relaxed text-slate-400">{est.test.what}</p>}
                    <p className="text-[11px] leading-relaxed text-slate-500">{tx.note}</p>
                    <p className="text-[11px] leading-relaxed text-slate-500">{tx.orderNote}</p>
                    {/* On a short screen the procedure gets the top of the pane; where the simulation
                        came from is said here, under it. */}
                    <div className="hidden text-[10px] [@media(max-height:560px)]:block"><SimSourceLine sim={tabs.sim} matches={tabs.matches} elsewhere={tabs.elsewhere} earlier={tabs.earlier} /></div>
                    {tabs.draft && <p className="text-[11px] leading-relaxed text-emerald-400">{tx.planned(whereS(tabs.draft.rpm, tabs.draft.ro))}</p>}
                    {tabs.draft && tabs.draft.leftOut.length > 0 && (
                        <div className="text-[11px] leading-relaxed text-amber-300">
                            <p>{tx.leftOut}</p>
                            {tabs.draft.leftOut.map(l => <p key={l}>{l}</p>)}
                        </div>
                    )}
                </div>
            )}

            <div className="space-y-5 p-3 text-slate-300">
                {practice && <p className="text-[11px] leading-relaxed text-amber-400">{tx.practice}</p>}
                <p className="text-[10px] text-slate-500">{tx.hz(expectedHz(LOG_PROFILES.VANOS.exchanges).toFixed(1))}</p>
                <VanosBaseline sessionId={sessionId} loadRuns={loadRuns} estimate={tabs.fill} onToday={tabs.setToday} maps={camTest.maps} />
                <VanosCamTest key={tabs.draft?.id ?? 0} cam={camTest} canCommand={canCommandCams} recording={recording} initialPlan={tabs.draft?.plan ?? null} onClearVanos={onClearVanos} />
            </div>
        </div>
    );
}

// ---------------------------------------------------------------------------------------------

function phaseOf(ctx: Ctx) {
    const l = ctx.t - ctx.k * STEP;
    return { l, moving: l < MOVE, hold: l >= MOVE + RAMP && l < HOLD_END };
}

function NowCard({ ctx }: { ctx: Ctx }) {
    const { cell, steps, k, tx, moveRo } = ctx;
    const s = steps[k];
    const { l, moving, hold } = phaseOf(ctx);
    const ang = angleAt(steps, ctx.t);
    const test = s.role === 'test';
    const camW = tx.cam[cell.cam];
    const color = moving ? C.blue : hold ? C.violet3 : C.s4;
    const reached = Math.abs(ang.now - ang.cmd) < 1;
    const band = bandOf(s);
    return (
        <section aria-label="NOW" className="flex w-[372px] max-w-full shrink-0 flex-col gap-1.5 rounded bg-slate-900 p-3 max-[899px]:w-full [@media(max-width:899px)_and_(max-height:560px)]:w-[288px] [@media(max-height:560px)]:h-[150px] [@media(max-height:560px)]:gap-1 [@media(max-height:560px)]:p-2.5">
            <div className="flex items-center gap-2">
                <span aria-hidden="true" className={`h-2 w-2 rounded-full ${hold ? 'motion-safe:animate-pulse' : ''}`} style={{ background: color }} />
                <span className={LABEL} style={{ color }}>{moving ? `${tx.move} · ${tx.moveW}` : hold ? `${tx.hold} · ${tx.holdW}` : `${tx.lift} · ${tx.liftW}`}</span>
                <span className="ml-auto font-mono text-[10px] text-slate-500">{Math.floor(ctx.t)} / {ctx.total} s · {tx.clock}</span>
            </div>
            <div className="text-[14px] font-bold leading-snug text-slate-100">{tx.stepName(k + 1, test, camW, s.angle_display)}</div>
            <div className="min-h-[34px] text-[11px] leading-relaxed text-slate-400 [@media(max-height:560px)]:min-h-0 [@media(max-height:560px)]:leading-snug">
                {moving ? tx.doMove(camW, s.angle_display, moveRo)
                    : hold ? tx.doHold(rpmS(cell.rpm), roBand(cell), Math.max(0, Math.ceil(HOLD_END - l))) : tx.doLift}
            </div>
            <div className="mt-auto grid grid-cols-3 gap-2">
                <Readout k={tx.CAM[cell.cam]} v={reached ? `${ang.cmd}°` : `${Math.round(ang.now)}° → ${ang.cmd}°`} color={reached ? '#DFDFE6' : C.blue} />
                <Readout k="RO" v={moving ? `≤ ${moveRo} %` : hold ? roBand(cell) : '—'} color={moving ? C.blue3 : hold ? C.violet3 : C.s4} />
                <Readout k={tx.expect} v={`${sgi(band.lo)}〜${sgi(band.hi)} %`} color={test ? (band.lo > 0 ? C.red3 : C.blue3) : C.s4} />
            </div>
        </section>
    );
}

function Readout({ k, v, color }: { k: string; v: string; color: string }) {
    return (
        <div className="flex min-w-0 flex-col gap-0.5">
            <span className={`${LABEL} truncate text-slate-500`}>{k}</span>
            <span className="truncate font-mono text-[13px]" style={{ color }}>{v}</span>
        </div>
    );
}

/** Desk only: the moved cam as a dial (needle = actual, dashed = command) and the other, locked. */
function Dials({ ctx }: { ctx: Ctx }) {
    const { cell, steps, tx } = ctx;
    const ang = angleAt(steps, ctx.t);
    const other = cell.cam === 'intake' ? 'exhaust' : 'intake';
    const lo = Math.min(...steps.map(s => s.angle_display)) - 10, hi = Math.max(...steps.map(s => s.angle_display)) + 10;
    const rot = (a: number) => -120 + 240 * (a - lo) / (hi - lo);
    const arc = (a: number) => {
        const r = 34, a0 = -120 * Math.PI / 180, a1 = rot(a) * Math.PI / 180;
        const p = (q: number) => `${(44 + r * Math.sin(q)).toFixed(1)} ${(44 - r * Math.cos(q)).toFixed(1)}`;
        return `M${p(a0)} A${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${p(a1)}`;
    };
    const otherA = cell.car_angles[other];
    return (
        <section aria-label="CAMS" className="flex h-full w-[168px] flex-col items-center justify-around rounded bg-slate-900 px-2 py-2">
            <svg role="img" aria-label={`${tx.CAM[cell.cam]} ${Math.round(ang.now)}°`} width="150" height="88" viewBox="0 0 150 88">
                <circle cx="44" cy="44" r="34" fill="none" stroke={C.s7} strokeWidth="6" />
                <path d={arc(ang.now)} fill="none" stroke={C.blue5} strokeWidth="6" strokeLinecap="round" />
                <line x1="44" y1="44" x2="44" y2="14" stroke={C.ink} strokeWidth="2" strokeLinecap="round" transform={`rotate(${rot(ang.now).toFixed(1)} 44 44)`} />
                <line x1="44" y1="44" x2="44" y2="12" stroke={C.blue} strokeWidth="1.5" strokeDasharray="2 2" transform={`rotate(${rot(ang.cmd).toFixed(1)} 44 44)`} />
                <circle cx="44" cy="44" r="3" fill={C.ink} />
                <text x="88" y="30" fill={C.s5} fontSize="10" fontWeight="700" letterSpacing="1">{tx.CAM[cell.cam]}</text>
                <text x="88" y="52" fill={C.ink} fontSize="18" fontFamily={MONO}>{Math.round(ang.now)}°</text>
                <text x="88" y="70" fill={C.blue} fontSize="10" fontFamily={MONO}>→ {ang.cmd}°</text>
            </svg>
            <svg role="img" aria-label={`${tx.CAM[other]} ${otherA}° ${tx.other}`} width="150" height="88" viewBox="0 0 150 88">
                <circle cx="44" cy="44" r="34" fill="none" stroke={C.s7} strokeWidth="6" />
                <line x1="44" y1="44" x2="44" y2="14" stroke={C.s4} strokeWidth="2" strokeLinecap="round" transform={`rotate(${Math.max(-120, Math.min(120, rot(otherA))).toFixed(1)} 44 44)`} />
                <circle cx="44" cy="44" r="3" fill={C.s4} />
                <rect x="38" y="56" width="12" height="9" rx="1.5" fill="none" stroke={C.s5} strokeWidth="1.5" />
                <path d="M40.5 56 v-3 a3.5 3.5 0 0 1 7 0 v3" fill="none" stroke={C.s5} strokeWidth="1.5" />
                <text x="88" y="30" fill={C.s5} fontSize="10" fontWeight="700" letterSpacing="1">{tx.CAM[other]}</text>
                <text x="88" y="52" fill={C.s3} fontSize="18" fontFamily={MONO}>{otherA}°</text>
                <text x="88" y="70" fill={C.s5} fontSize="10">{tx.other}</text>
            </svg>
        </section>
    );
}

/** Where to put the car: rpm across, opening up; the box to hold it in, the band to move the cam in. */
function Aim({ ctx }: { ctx: Ctx }) {
    const [ref, { w, h }] = useBoxSize<HTMLDivElement>();
    const { cell, tx, moveRo } = ctx;
    // The box states its height (216, or 150 on a short screen) and the picture is drawn to it.
    const H = Math.max(0, Math.floor(h) - 8);
    const W = Math.max(0, Math.floor(w) - 16);
    const L = 34, R = W - 10, Tp = 18, B = H - 22, rLo = cell.rpm - 500, rHi = cell.rpm + 500;
    const ax = (r: number) => L + (R - L) * (Math.max(rLo, Math.min(rHi, r)) - rLo) / (rHi - rLo);
    const ay = (ro: number) => B - (B - Tp) * ro / 100;
    const { l, moving, hold } = phaseOf(ctx);
    const rpm = rpmAt(cell.rpm, ctx.t), ro = roAt(ctx.t, moveRo, cell);
    const inside = hold && Math.abs(rpm - cell.rpm) <= TEST_MATCH.rpm && ro >= cell.hold_ro_min && ro <= holdTop(cell);
    const trail = [1, 2, 3, 4, 5, 6, 7, 8].map(n => {
        const q = (ctx.t - n * 0.25 + ctx.total) % ctx.total;
        return { x: ax(rpmAt(cell.rpm, q)), y: ay(roAt(q, moveRo, cell)), o: 0.5 - n * 0.055 };
    });
    return (
        <section ref={ref} aria-label="AIM" className="h-[216px] min-w-[220px] flex-1 rounded bg-slate-900 px-2 py-1 [@media(max-height:560px)]:h-[150px]">
            {W > 120 && H > 80 && (
                <svg role="img" aria-label={`${rpmS(cell.rpm)} rpm ±${TEST_MATCH.rpm}, RO ${roBand(cell)}`} width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
                    {[0, moveRo, cell.hold_ro_min, 100].map(v => <line key={v} x1={L} y1={ay(v)} x2={R} y2={ay(v)} stroke={C.s8} />)}
                    <rect x={L} y={ay(moveRo)} width={R - L} height={ay(0) - ay(moveRo)} fill={moving ? 'rgba(10,155,219,.26)' : 'rgba(10,155,219,.10)'} />
                    <text x={L + 6} y={ay(moveRo) + 13} fill={C.blue3} fontSize="10">{tx.moveBand(moveRo)}</text>
                    <rect x={ax(cell.rpm - TEST_MATCH.rpm)} y={ay(holdTop(cell))} width={ax(cell.rpm + TEST_MATCH.rpm) - ax(cell.rpm - TEST_MATCH.rpm)} height={ay(cell.hold_ro_min) - ay(holdTop(cell))}
                        fill={inside ? 'rgba(155,132,232,.30)' : 'rgba(155,132,232,.12)'} stroke={inside ? C.ink : C.violet} strokeWidth={inside ? 2 : 1} />
                    <text x={ax(cell.rpm + TEST_MATCH.rpm) + 6} y={ay(100) + 12} fill={C.violet3} fontSize="10">
                        <tspan x={ax(cell.rpm + TEST_MATCH.rpm) + 6}>{tx.box}</tspan>
                        <tspan x={ax(cell.rpm + TEST_MATCH.rpm) + 6} dy="13">RO {roBand(cell)}</tspan>
                        <tspan x={ax(cell.rpm + TEST_MATCH.rpm) + 6} dy="13">±{TEST_MATCH.rpm} rpm</tspan>
                    </text>
                    {inside && <text x={ax(cell.rpm)} y={isFull(cell) ? ay(80) + 8 : ay(holdTop(cell)) - 6} fill={C.ink} fontSize="16" fontFamily={MONO} textAnchor="middle">{Math.max(0, Math.ceil(HOLD_END - l))} s</text>}
                    {trail.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="3" fill={C.ink} opacity={p.o} />)}
                    <circle cx={ax(rpm)} cy={ay(ro)} r="6" fill={C.ink} />
                    {[-400, 0, 400].map(d => <text key={d} x={ax(cell.rpm + d)} y={H - 6} fill={d === 0 ? C.s3 : C.s5} fontSize="10" fontFamily={MONO} textAnchor="middle">{rpmS(cell.rpm + d)}</text>)}
                    {[0, moveRo, cell.hold_ro_min, 100].map(v => <text key={v} x={L - 6} y={ay(v) + 4} fill={C.s5} fontSize="9" fontFamily={MONO} textAnchor="end">{v}</text>)}
                </svg>
            )}
        </section>
    );
}

/** Short screens: the steps as one strip — move (blue), measure (violet), lift (grey); done is brighter. */
function Strip({ ctx }: { ctx: Ctx }) {
    const [ref, { w }] = useBoxSize<HTMLDivElement>();
    const W = Math.floor(w);
    const { steps, k, tx } = ctx;
    const xs = (q: number) => W * q / ctx.total;
    const parts: { x: number; w: number; fill: string }[] = [];
    steps.forEach((_, i) => {
        const s0 = i * STEP;
        ([[0, MOVE, '10,155,219'], [MOVE, HOLD_END, '155,132,232'], [HOLD_END, STEP, '112,112,126']] as const).forEach(([a, b, rgb]) => {
            const done = Math.max(0, Math.min(b, ctx.t - s0) - a);
            const xa = xs(s0 + a) + (a === 0 ? 2 : 0), xb = xs(s0 + b) - (b === STEP ? 2 : 0);
            parts.push({ x: xa, w: Math.max(0, xb - xa), fill: `rgba(${rgb},.22)` });
            if (done > 0) parts.push({ x: xa, w: Math.max(0, Math.min(xb, xs(s0 + a + done)) - xa), fill: `rgba(${rgb},.75)` });
        });
    });
    return (
        <div ref={ref} className="w-full">
            {W > 100 && (
                <svg role="img" aria-label={tx.stepName(k + 1, steps[k].role === 'test', tx.cam[ctx.cell.cam], steps[k].angle_display)} width={W} height="36" viewBox={`0 0 ${W} 36`}>
                    {steps.map((st, i) => <text key={i} x={xs(i * STEP) + 4} y="11" fill={i === k ? C.blue : C.s4} fontSize="10" fontFamily={MONO}>{i + 1} · {st.angle_display}°</text>)}
                    {parts.map((p, i) => <rect key={i} x={p.x} y="17" width={p.w} height="12" rx="2" fill={p.fill} />)}
                    <line x1={xs(ctx.t)} y1="14" x2={xs(ctx.t)} y2="33" stroke={C.ink} strokeWidth="1.5" />
                </svg>
            )}
        </div>
    );
}

type LaneId = 'ro' | 'rpm' | 'cam' | 'other' | 'lambda';

/** The steps on one clock, one lane per quantity: opening, rpm, the moved cam, the other, λ integrator. */
function Lanes({ ctx, lanes, height }: { ctx: Ctx; lanes: readonly LaneId[]; height: number }) {
    const [ref, { w }] = useBoxSize<HTMLDivElement>();
    const { cell, steps, k, tx, moveRo } = ctx;
    const W = Math.floor(w) - 16;
    const X0 = 64, X1 = W - 4, xs = (q: number) => X0 + (X1 - X0) * q / ctx.total;
    const weight: Record<LaneId, number> = { ro: 62, rpm: 40, cam: 66, other: 30, lambda: 110 };
    const GAP = 14, TOP = 34;
    const sum = lanes.reduce((s, id) => s + weight[id], 0);
    const scale = (height - TOP - GAP * (lanes.length - 1) - 6) / sum;
    const tops: number[] = [];
    lanes.reduce((y, id) => { tops.push(y); return y + weight[id] * scale + GAP; }, TOP);
    const lh = (i: number) => weight[lanes[i]] * scale;
    const ly = (i: number, f: number) => tops[i] + lh(i) * (1 - f);
    const other = cell.cam === 'intake' ? 'exhaust' : 'intake';
    const angles = steps.map(s => s.angle_display);
    const aLo = Math.min(...angles, cell.car_angles[other]) - 10, aHi = Math.max(...angles, cell.car_angles[other]) + 10;
    const aF = (v: number) => (v - aLo) / (aHi - aLo);
    const tests = steps.filter(s => s.role === 'test').map(bandOf);
    const lLo = Math.min(-6, ...tests.map(b => b.lo)) - 4, lHi = Math.max(6, ...tests.map(b => b.hi)) + 4;
    const lF = (v: number) => (v - lLo) / (lHi - lLo);
    const rLo = cell.rpm - 400, rHi = cell.rpm + 400, rF = (v: number) => (v - rLo) / (rHi - rLo);
    const N = 160, ts = Array.from({ length: N + 1 }, (_, i) => ctx.total * i / N);
    const path = (f: (q: number) => number) => 'M' + ts.map(q => `${xs(q).toFixed(1)} ${f(q).toFixed(1)}`).join(' L');
    const idx = (id: LaneId) => lanes.indexOf(id);
    const ang = angleAt(steps, ctx.t);
    const name: Record<LaneId, [string, string]> = {
        ro: [tx.lane.ro, '%'], rpm: [tx.lane.rpm, 'rpm'], cam: [tx.CAM[cell.cam], '°'], other: [tx.CAM[other], '°'], lambda: [tx.lane.lambda, '%'],
    };
    return (
        <div ref={ref} className="w-full rounded bg-slate-900 px-2 pt-1">
            {W > 200 && (
                <svg role="img" aria-label={lanes.map(id => name[id][0]).join(', ')} width={W} height={height} viewBox={`0 0 ${W} ${height}`}>
                    {steps.map((st, i) => (
                        <g key={i}>
                            <rect x={xs(i * STEP)} y="0" width={xs(STEP) - xs(0)} height={height} fill={i === k ? 'rgba(10,155,219,.06)' : 'transparent'} />
                            <line x1={xs(i * STEP)} y1="0" x2={xs(i * STEP)} y2={height} stroke={C.s7} />
                            <text x={xs(i * STEP) + 6} y="13" fill={i === k ? C.blue : C.s4} fontSize="10" fontWeight="700">
                                {i + 1} · {st.role === 'test' ? '▲' : '○'} {st.angle_display}°
                            </text>
                            {st.role === 'test' && st.expected && xs(STEP) - xs(0) > 96 && <text x={xs(i * STEP) + 6} y="26" fill={C.s5} fontSize="10" fontFamily={MONO}>{sgi(st.expected.min_pct)}〜{sgi(st.expected.max_pct)} %</text>}
                        </g>
                    ))}
                    {lanes.map((id, i) => (
                        <g key={id}>
                            <text x="0" y={tops[i] + 11} fill={C.s3} fontSize="10" fontWeight="700" letterSpacing="1">{name[id][0]}</text>
                            <text x="0" y={tops[i] + 24} fill={C.s5} fontSize="10">{name[id][1]}</text>
                            <line x1={X0} y1={ly(i, 0)} x2={X1} y2={ly(i, 0)} stroke={C.s8} />
                        </g>
                    ))}
                    {idx('ro') >= 0 && (
                        <>
                            <rect x={X0} y={ly(idx('ro'), holdTop(cell) / 100)} width={X1 - X0} height={ly(idx('ro'), cell.hold_ro_min / 100) - ly(idx('ro'), holdTop(cell) / 100)} fill="rgba(155,132,232,.10)" />
                            <rect x={X0} y={ly(idx('ro'), moveRo / 100)} width={X1 - X0} height={ly(idx('ro'), 0) - ly(idx('ro'), moveRo / 100)} fill="rgba(10,155,219,.10)" />
                            <path d={path(q => ly(idx('ro'), roAt(q, moveRo, cell) / 100))} fill="none" stroke={C.s3} strokeWidth="1.5" />
                        </>
                    )}
                    {idx('rpm') >= 0 && (
                        <>
                            <rect x={X0} y={ly(idx('rpm'), rF(cell.rpm + TEST_MATCH.rpm))} width={X1 - X0} height={ly(idx('rpm'), rF(cell.rpm - TEST_MATCH.rpm)) - ly(idx('rpm'), rF(cell.rpm + TEST_MATCH.rpm))} fill="rgba(155,132,232,.12)" />
                            <path d={path(q => ly(idx('rpm'), rF(rpmAt(cell.rpm, q))))} fill="none" stroke={C.s3} strokeWidth="1.5" />
                        </>
                    )}
                    {idx('cam') >= 0 && (
                        <>
                            <path d={path(q => ly(idx('cam'), aF(steps[Math.min(steps.length - 1, Math.floor(q / STEP))].angle_display)))} fill="none" stroke={C.blue} strokeWidth="1.5" />
                            <path d={path(q => ly(idx('cam'), aF(angleAt(steps, q).now)))} fill="none" stroke={C.violet3} strokeWidth="1.5" strokeDasharray="4 3" />
                        </>
                    )}
                    {idx('other') >= 0 && <line x1={X0} y1={ly(idx('other'), aF(cell.car_angles[other]))} x2={X1} y2={ly(idx('other'), aF(cell.car_angles[other]))} stroke={C.s4} strokeWidth="1.5" />}
                    {idx('lambda') >= 0 && (
                        <>
                            <line x1={X0} y1={ly(idx('lambda'), lF(0))} x2={X1} y2={ly(idx('lambda'), lF(0))} stroke={C.s6} strokeDasharray="2 3" />
                            {steps.map((st, i) => {
                                const b = bandOf(st), x = xs(i * STEP + MOVE + RAMP), x2 = xs(i * STEP + HOLD_END);
                                const y = ly(idx('lambda'), lF(b.hi)), h = ly(idx('lambda'), lF(b.lo)) - y;
                                return (
                                    <g key={i}>
                                        <rect x={x} y={y} width={x2 - x} height={h} fill={testFill(steps, st)} />
                                        <text x={x + 4} y={b.hi > 0 ? y - 3 : y + h + 11} fill={st.role === 'test' ? '#DFDFE6' : C.s5} fontSize="10" fontFamily={MONO}>{sgi(b.lo)}〜{sgi(b.hi)} %</text>
                                    </g>
                                );
                            })}
                        </>
                    )}
                    <text x={X0 - 6} y={idx('ro') >= 0 ? ly(idx('ro'), cell.hold_ro_min / 100) + 4 : -10} fill={C.violet3} fontSize="9" fontFamily={MONO} textAnchor="end">{cell.hold_ro_min}</text>
                    <text x={X0 - 6} y={idx('ro') >= 0 ? ly(idx('ro'), moveRo / 100) + 4 : -10} fill={C.blue3} fontSize="9" fontFamily={MONO} textAnchor="end">{moveRo}</text>
                    <line x1={xs(ctx.t)} y1="30" x2={xs(ctx.t)} y2={height} stroke={C.ink} strokeWidth="1.5" />
                    {idx('ro') >= 0 && <circle cx={xs(ctx.t)} cy={ly(idx('ro'), roAt(ctx.t, moveRo, cell) / 100)} r="3.5" fill={C.ink} />}
                    {idx('cam') >= 0 && <circle cx={xs(ctx.t)} cy={ly(idx('cam'), aF(ang.now))} r="3.5" fill={C.violet3} />}
                </svg>
            )}
        </div>
    );
}

// ---------------------------------------------------------------------------------------------

/** GRAPH for FIELD TEST: each test step's expected λ-integrator range, and what the car gave back. */
export function VanosFieldTestGraph({ tabs }: { tabs: VanosTabs }) {
    const tx = TEXT[useDialogLang()];
    const [ref, { w, h }] = useBoxSize<HTMLDivElement>();
    const est = tabs.sim?.estimate ?? null;
    // The cells the screen lists (the ones offered today), a dozen at most: a file with generated
    // cells has too many to draw side by side.
    const all = est?.test.cells ?? [];
    const cells = tabs.listed.slice(0, 12).map(o => o.cell);
    if (!est || !cells.length) return <div ref={ref} className="h-full w-full" />;
    const sel = all[tabs.ftCell];
    const W = Math.floor(w) - 24, H = Math.max(140, Math.floor(h) - 120);
    const bands = cells.flatMap(c => c.steps.filter(s => s.role === 'test' && s.expected).map(s => ({ c, s })));
    const meas = tabs.compared.filter(x => x.meanPct !== null).map(x => x.meanPct!);
    const yLo = Math.min(-10, ...bands.map(b => b.s.expected!.min_pct), ...meas) - 5;
    const yHi = Math.max(10, ...bands.map(b => b.s.expected!.max_pct), ...meas) + 5;
    const L = 46, R = W - 8, Tp = 10, B = H - 22;
    const cy = (v: number) => Tp + (B - Tp) * (yHi - v) / (yHi - yLo);
    const slot = (R - L) / cells.length;
    const step = yHi - yLo > 40 ? 10 : 5;
    const ticks: number[] = [];
    for (let v = Math.ceil(yLo / step) * step; v <= yHi; v += step) ticks.push(v);
    return (
        <div ref={ref} className="flex h-full w-full flex-col gap-1 px-3 pb-2 pt-2">
            <div className="flex items-baseline justify-between gap-2">
                <span className={`${LABEL} text-slate-300`}>{tx.chart}</span>
                <span className="text-[10px] text-slate-500">{tx.chartSub}</span>
            </div>
            {W > 160 && (
                <svg role="img" aria-label={tx.chart} width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
                    {ticks.map(v => (
                        <g key={v}>
                            <line x1={L} y1={cy(v)} x2={R} y2={cy(v)} stroke={v === 0 ? C.s7 : C.s8} />
                            <text x={L - 6} y={cy(v) + 4} fill={C.s4} fontSize="10" fontFamily={MONO} textAnchor="end">{sgi(v)} %</text>
                        </g>
                    ))}
                    {cells.map((c, i) => {
                        const tests = c.steps.filter(s => s.role === 'test' && s.expected);
                        const bw = Math.min(22, (slot - 16) / Math.max(1, tests.length) - 4);
                        const x0 = L + slot * i + slot / 2 - (tests.length * (bw + 4)) / 2;
                        return (
                            <g key={i}>
                                {tests.map((s, j) => {
                                    const x = x0 + j * (bw + 4), y = cy(s.expected!.max_pct), hh = cy(s.expected!.min_pct) - y;
                                    const m = tabs.compared.find(q => q.rpm === c.rpm && q.ro === c.ro && q.cam === c.cam && q.angle_display === s.angle_display);
                                    return (
                                        <g key={j}>
                                            <rect x={x} y={y} width={bw} height={hh} rx="2" fill={TEST_FILL[j % TEST_FILL.length]} stroke={c === sel ? C.ink : 'none'} strokeWidth={c === sel ? 1.5 : 0} />
                                            {m?.meanPct !== null && m?.meanPct !== undefined
                                                ? <circle cx={x + bw / 2} cy={cy(m.meanPct)} r="5" fill={C.ink} />
                                                : <circle cx={x + bw / 2} cy={y + hh / 2} r="5" fill="none" stroke={C.s5} strokeWidth="1.5" strokeDasharray="2 2" />}
                                        </g>
                                    );
                                })}
                                <text x={L + slot * i + slot / 2} y={H - 6} fill={c === sel ? C.blue : C.s4} fontSize="11" fontFamily={MONO} textAnchor="middle">{rpmS(c.rpm)}{slot > 70 ? ` · ${c.ro >= TEST_MATCH.fullLoadRo ? tx.full : `RO ${c.ro}`}` : ''}</text>
                            </g>
                        );
                    })}
                </svg>
            )}
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-slate-400">
                {sel && sel.steps.filter(s => s.role === 'test' && s.expected).map((s, j) => {
                    const m = tabs.compared.find(q => q.rpm === sel.rpm && q.ro === sel.ro && q.cam === sel.cam && q.angle_display === s.angle_display);
                    return (
                        <span key={j} className="flex items-center gap-1.5">
                            <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm" style={{ background: TEST_FILL[j % TEST_FILL.length] }} />
                            <span className="font-mono text-slate-300">{s.angle_display}°</span>
                            <span>{sgi(s.expected!.min_pct)}〜{sgi(s.expected!.max_pct)} %</span>
                            <span className={m?.verdict === 'inside' ? 'text-emerald-400' : m?.verdict === 'reversed' ? 'text-red-300' : 'text-slate-500'}>
                                {m?.meanPct !== null && m?.meanPct !== undefined ? `${sgi(m.meanPct)} % · ` : ''}{tx.verdict[m?.verdict ?? 'noMeasurement']}
                            </span>
                        </span>
                    );
                })}
            </div>
            <p className="text-[10px] leading-relaxed text-slate-500">{tx.rule}</p>
        </div>
    );
}
