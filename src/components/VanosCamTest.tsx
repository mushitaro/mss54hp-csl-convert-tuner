'use client';

import React, { useEffect, useState } from 'react';
import { Octagon, Play, ShieldCheck } from 'lucide-react';
import { useDialogLang } from '@/hooks/useDialogLang';
import type { CamTest, IdleTestRecord } from '@/hooks/useCamTest';
import { CAM_CONTROLLER_DEFAULTS, GATE_UNCHECKED, type CamPlan, type CamStep } from '@/lib/vanos/camController';
import type { AdaptationSnapshot } from '@/lib/dme-link/adaptationBlocks';
import { VANOS_ST_DS2_OVERRIDE } from '@/lib/vanos/camCommand';
import { vanosMapTarget } from '@/lib/vanos/vanosMaps';
import type { LiveMeasurement } from '@/lib/dme-link/types';

/**
 * CAM TEST — step 1 of the VANOS work (Motion design §3.5; M5).
 *
 * The screen half of `CamTestController`: a plan of numbered angle steps a person arms while
 * parked, "next" (here, or the driver's voice through the AI), STOP, and the first idle test. The
 * controller decides everything that matters — this component never sends an angle itself, so
 * nothing on this screen can reach the DME outside the armed plan.
 *
 * The plan the editor opens with is the car's own map at idle, five degrees off (an idle plan): the
 * controller refuses a step further than that without a simulation, and the example used to be a
 * fixed 30 / 15 °KW, a 16 degree move on this car (independent review, 2026-12-21).
 */

const LABEL = 'text-[10px] font-bold tracking-widest uppercase';

const TEXT = {
    en: {
        title: 'CAM TEST',
        what: 'Command the cams to the plan\'s angles, one numbered step at a time, and compare the air at each. The maps are not changed.',
        needRecord: 'Start a record in the VANOS mode; the cam test reads every sample of it.',
        noLink: 'This link cannot command the cams (connect the car or PRACTICE).',
        unchecked: 'Not in the record, so not checked before a step is sent: oil temperature and battery voltage. Check them on the dash.',
        limits: (l: { egtMaxC: number; lambdaMax: number; ignitionRetardDeg: number; camGapDeg: number }) => `A held angle is let go by itself at: exhaust temperature ${l.egtMaxC} °C, λ integrator ${l.lambdaMax.toFixed(2)}, ignition ${l.ignitionRetardDeg}° later than on the map's angles, actual angle ${l.camGapDeg}° from the command, the engine speed leaving the step's range, the DME dropping the hold, the link lost. The limits are fixed in the app.`,
        notNow: 'Not being checked right now:',
        rules: (w: number, d: number, p: number, tot: number) => `A plan is armed only when every angle is within ${w}° of the car's own map at the step's place, a step moves the simulated air by no more than ${p} % (no more than +${tot} % in all), or, without a simulation, a cam by no more than ${d}° a step. Part load first, full load last: a full-load step needs the same cam compared at part load near that engine speed (within 300 rpm) first.`,
        atRpm: 'At rpm', atRo: 'At RO %',
        clearTitle: 'VANOS adaptation',
        clearWhat: 'Clear the learned offsets of the two cams once before the first idle check, parked, with the record stopped. Nothing else is cleared.',
        clear: 'Clear the VANOS adaptation',
        clearing: 'Clearing…',
        cleared: (i: string, e: string) => `Read back after the clear: intake ${i}, exhaust ${e} °KW.`,
        clearFailed: 'The clear did not go through (see the link message). The offsets were not changed.',
        clearNeeds: 'Connect the car and stop the record to clear it.',
        noCar: 'Open a session first: the idle check is kept per car.',
        plan: 'PLAN',
        kindIdle: 'Idle test',
        kindDrive: 'Driving',
        step: 'Step', intake: 'Intake °KW', exhaust: 'Exhaust °KW', ro: 'RO ≤ %', note: 'What for',
        mapHint: 'blank = the map',
        add: 'Add step', remove: 'Remove',
        arm: 'Arm (parked)',
        next: 'Next: step',
        stop: 'STOP',
        cams: 'CAMS NOW',
        actual: 'actual', target: 'map target', held: 'held by DS2', free: 'on the map',
        followHead: (cells: number, lo: number, hi: number) => `Part load: the app follows a copy of the map through ${lo.toLocaleString('en-US')} – ${hi.toLocaleString('en-US')} rpm (${cells} cell${cells === 1 ? '' : 's'}), while the pedal is steady. Nothing has to be held.`,
        followCell: (rpm: number, ro: number, angles: string) => `${rpm.toLocaleString('en-US')} rpm · RO ${ro}: ${angles} °KW`,
        followCheckDone: (n: number, worst: string, share: string) => `First road run passed: ${n} stretches followed, slowest return ${worst} s, within 2° of the copy on ${share} % of the samples.`,
        followCheckNot: (why: string) => `First road run not passed yet: ${why}`,
        followCheckNeeded: 'Before any stage that changes an angle: one road run that only follows the car\'s own map.',
        releaseSlow: 'This car\'s idle test has not shown the hold let go within 1.5 s, so driving plans cannot be armed.',
        idleTitle: 'FIRST IDLE TEST',
        idleWhy: 'Before any driving plan, once per car: clear the VANOS adaptation with the button above, start a record, and check at idle.',
        i1: '① The command was accepted and the cam moved to it',
        i2: '② Seconds from STOP to the confirmed return',
        i3: '③ What brought it back while the record kept running',
        i4: '④ Pulling the cable / closing the tab let go of the cams (watched from another device)',
        rungKa: 'stopping the keep-alive', rungDiag: 'ending the diagnostic mode', rungNone: 'not yet seen',
        save: 'Save the idle test',
        passed: 'Idle test passed — driving plans can be armed.',
    },
    ja: {
        title: 'CAM TEST',
        what: '計画の角度へ、番号の付いたステップを一つずつ指令し、ステップごとの空気量を比べます。マップは変えません。',
        needRecord: 'VANOS モードで記録を始めてください。カムのテストは、その記録のサンプルを全部読みます。',
        noLink: 'この接続ではカムを指令できません（実車か PRACTICE につないでください）。',
        unchecked: '記録に無いので、指令を送る前に確かめていないもの：油温とバッテリーの電圧。メーターで見てください。',
        limits: (l: { egtMaxC: number; lambdaMax: number; ignitionRetardDeg: number; camGapDeg: number }) => `指令を自動で止める条件：排気温度 ${l.egtMaxC} ℃、λ 積分器 ${l.lambdaMax.toFixed(2)}、点火時期がマップの角度のときより ${l.ignitionRetardDeg} 度遅れた、実際のカム角が指令から ${l.camGapDeg} 度離れた、回転数がそのステップの範囲を超えた、DME 側で指令が解除された、通信が切れた。限度はアプリの中で決めてあり、画面では変えられません。`,
        notNow: 'いま確かめられていないもの：',
        rules: (w: number, d: number, p: number, tot: number) => `セットできる計画は、どのステップの角度も、試す所の車のマップの角度から ${w} 度以内で、シミュレーションで空気量が変わる量が 1 ステップで ${p} % 以内（合わせて +${tot} % 以内）のものです。シミュレーションの無いステップは、カムを 1 ステップで ${d} 度までしか動かせません。順番は部分負荷が先、全開が最後です。全開のステップは、近い回転数（前後 300 rpm）の部分負荷で、同じカムを先に比べ終えた所だけです。`,
        atRpm: '試す回転数', atRo: '試す RO %',
        clearTitle: 'VANOS の学習値',
        clearWhat: 'アイドルでの最初の確認の前に一度、停車して記録を止めた状態で、二つのカムの学習値（ずれの補正）だけを消します。ほかの学習値は消しません。',
        clear: 'VANOS の学習値を消す',
        clearing: '消しています…',
        cleared: (i: string, e: string) => `消したあとに読み出して確かめた値：吸気 ${i}、排気 ${e} °KW。`,
        clearFailed: '消せませんでした（接続のメッセージを見てください）。学習値は変わっていません。',
        clearNeeds: '消すには、車につなぎ、記録を止めてください。',
        noCar: '先にセッションを開いてください。アイドルでの確認は、車ごとに残します。',
        plan: '計画',
        kindIdle: 'アイドルでの確認',
        kindDrive: '走行',
        step: 'ステップ', intake: '吸気 °KW', exhaust: '排気 °KW', ro: 'RO ≤ %', note: '何のため',
        mapHint: '空欄 = マップのまま',
        add: 'ステップを足す', remove: '消す',
        arm: '計画をセットする（停車中）',
        next: '次へ：ステップ',
        stop: '止める',
        cams: 'いまのカム',
        actual: '実際のカム角', target: 'マップの目標', held: 'DS2 で指令中', free: 'マップのまま',
        followHead: (cells: number, lo: number, hi: number) => `部分負荷：${lo.toLocaleString('en-US')}〜${hi.toLocaleString('en-US')} rpm の範囲（${cells} か所）を、アクセルが一定の間だけ、アプリがカムを試験用マップの角度に追従させます。回転数や RO を一点に保つ必要はありません。`,
        followCell: (rpm: number, ro: number, angles: string) => `${rpm.toLocaleString('en-US')} rpm・RO ${ro}：${angles} °KW`,
        followCheckDone: (n: number, worst: string, share: string) => `カム追従の確認は済んでいます：${n} 回追従させ、戻るまでがいちばん長くて ${worst} 秒、指令する角度から 2 度以内だったサンプルは ${share} %。`,
        followCheckNot: (why: string) => `カム追従の確認はまだ通っていません：${why}`,
        followCheckNeeded: '角度を変えるステップの前に、角度を変えずに、カムが指令に追従するかだけを確かめる走行（カム追従の確認）を一度します。',
        releaseSlow: 'この車は、アイドルの確認で「指令を解除してから 1.5 秒以内に戻る」ことをまだ確かめられていないので、走行の計画はセットできません。',
        idleTitle: 'アイドルでの最初の確認',
        idleWhy: '走行の計画の前に、車ごとに一度だけ。上のボタンで VANOS の学習値を消し、記録を始めて、アイドルで確かめます。',
        i1: '① 指令が受理され、実際のカム角がその角度へ動いた',
        i2: '② 止めてから、マップの角度へ戻ったと確かめるまでの秒数',
        i3: '③ 記録を続けたまま、どの方法で指令が解除されたか',
        i4: '④ ケーブルを抜く・タブを閉じたとき、指令が解除された（別の端末で記録して見た）',
        rungKa: 'キープアライブを止めて', rungDiag: '診断モードを終えて', rungNone: 'まだ見ていません',
        save: 'この確認を残す',
        passed: '最初の確認は済んでいます。走行の計画をセットできます。',
    },
} as const;

const blankStep = (n: number): CamStep => ({ n, intake: null, exhaust: null, moveMaxRo: 5 });

function num(v: string): number | null {
    if (v.trim() === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n) : null;
}

interface Props {
    cam: CamTest;
    canCommand: boolean;
    /** A VANOS-mode record is running (the cam test needs its samples). */
    recording: boolean;
    /** The plan the editor starts from (an estimate's test); null = the car's map at idle, 5° off. */
    initialPlan?: CamPlan | null;
    /** Clear the VANOS adaptation and read it back (useDmeLink.resetVanosAdaptations); null while
     *  it cannot run (not connected, or a record is running). */
    onClearVanos?: (() => Promise<AdaptationSnapshot | null>) | null;
}

/** The plan the editor opens with: the map's own angles at idle, intake 5° off, then exhaust 4° off
 *  as well. The map's angles are the controller's `mapHere` (a mean over the last seconds: at idle
 *  one sample's lookup wanders by degrees), so the plan it opens with is one it will arm. Blank
 *  (the map) when no BIN is read. */
function examplePlan(cam: CamTest): CamStep[] {
    const m = cam.maps;
    if (!m) return [blankStep(1)];
    const here = cam.controller.mapHere() ?? { intake: vanosMapTarget(m.intake, 900, 0), exhaust: vanosMapTarget(m.exhaust, 900, 0) };
    const toward = (v: number, by: number, lo: number, hi: number) => {
        const a = Math.round(v) - by;
        return a >= lo ? a : Math.min(hi, Math.round(v) + by);
    };
    const intake = toward(here.intake, 5, 0, 60);
    const exhaust = toward(here.exhaust, 4, 0, 45);
    return [
        { n: 1, intake, exhaust: null, moveMaxRo: 5, label: '' },
        { n: 2, intake, exhaust, moveMaxRo: 5, label: '' },
    ];
}

export default function VanosCamTest({ cam, canCommand, recording, initialPlan, onClearVanos }: Props) {
    const lang = useDialogLang();
    const t = TEXT[lang];
    const st = cam.state;
    // A simulation's test (FIELD TEST's PLAN) arrives as `initialPlan`; the tab remounts this section with it,
    // so it is the editor's starting point and stays editable like any typed plan.
    const [kind, setKind] = useState<'idle' | 'drive'>(initialPlan?.kind === 'drive' ? 'drive' : 'idle');
    const [steps, setSteps] = useState<CamStep[]>(() => initialPlan?.steps.map(s => ({ ...s })) ?? examplePlan(cam));
    const [clearState, setClearState] = useState<'idle' | 'busy' | 'failed' | { intake: string; exhaust: string }>('idle');
    const [notNow, setNotNow] = useState<string[]>([]);
    const [outcome, setOutcome] = useState<string | null>(null);
    const [latest, setLatest] = useState<LiveMeasurement | null>(null);
    const [unplug, setUnplug] = useState(false);

    // The last sample, on this tab's own clock — the page does not re-render per sample.
    useEffect(() => {
        const h = setInterval(() => { setLatest(cam.latest()); setNotNow(cam.controller.uncheckedNow()); }, 500);
        return () => clearInterval(h);
    }, [cam]);

    const moved = cam.idleMoved;
    const held = st.keepAliveOn || ['moving', 'holding', 'following', 'releasing', 'mapFollow', 'stopping'].includes(st.phase);
    /** A part-load plan follows a copy (follow.ts): its cells and angles are the file's and are not typed here. */
    const follow = initialPlan?.kind === 'follow' && initialPlan.follow ? initialPlan : null;
    const nextStep = st.plan && st.step < st.plan.steps.length ? st.step + 1 : null;
    const editable = !held;

    const setCell = (i: number, key: 'intake' | 'exhaust' | 'moveMaxRo' | 'label', v: string) => {
        // A typed angle is no longer the angle the simulation computed: its expected air goes with it.
        setSteps(prev => prev.map((s, j) => (j !== i ? s : key === 'label' ? { ...s, label: v } : key === 'moveMaxRo' ? { ...s, moveMaxRo: num(v) ?? 0 } : { ...s, [key]: num(v), expectedPct: null })));
    };
    /** The place a driving step is for (rpm and RO): what `arm` checks the angle against. */
    const setAt = (i: number, key: 'rpm' | 'ro', v: string) => {
        setSteps(prev => prev.map((s, j) => {
            if (j !== i) return s;
            const at = { rpm: s.at?.rpm ?? 0, ro: s.at?.ro ?? 0, [key]: num(v) ?? 0 };
            return { ...s, at: at.rpm > 0 ? at : undefined, expectedPct: null };
        }));
    };
    const clearVanos = async () => {
        if (!onClearVanos) return;
        setClearState('busy');
        const snap = await onClearVanos();
        const read = (sym: string) => {
            const v = snap?.readings.find(r => r.symbol === sym)?.value;
            return typeof v === 'number' ? v.toFixed(1) : '—';
        };
        setClearState(snap ? { intake: read('evan1_adap'), exhaust: read('avan1_adap') } : 'failed');
    };

    const arm = () => {
        const r = cam.controller.arm(follow ?? { kind, steps: steps.map((s, i) => ({ ...s, n: i + 1 })) });
        setOutcome(r.ok ? null : r.message);
    };
    const next = async () => {
        if (nextStep === null) return;
        const r = await cam.controller.next(nextStep);
        setOutcome(r.ok ? null : r.message);
    };

    const live = (which: 'intake' | 'exhaust') => {
        const ist = which === 'intake' ? latest?.evan1Ist : latest?.avan1Ist;
        const bits = which === 'intake' ? latest?.evan1St : latest?.avan1St;
        const m = cam.maps?.[which];
        const tgt = m && typeof latest?.rpm === 'number' && typeof latest?.rawLoad === 'number' ? vanosMapTarget(m, latest.rpm, latest.rawLoad) : null;
        const ds2 = typeof bits === 'number' && (Math.round(bits) & VANOS_ST_DS2_OVERRIDE) !== 0;
        return (
            <div className="flex items-baseline gap-3 text-[11px]">
                <span className="w-14 text-slate-500">{which === 'intake' ? t.intake.split(' ')[0] : t.exhaust.split(' ')[0]}</span>
                <span className="font-mono text-slate-200">{typeof ist === 'number' ? ist.toFixed(1) : '—'}°</span>
                <span className="text-slate-500">{t.target} <span className="font-mono text-slate-300">{tgt === null ? '—' : tgt.toFixed(1)}°</span></span>
                <span className={ds2 ? 'text-amber-400' : 'text-slate-500'}>{typeof bits === 'number' ? (ds2 ? t.held : t.free) : '—'}</span>
            </div>
        );
    };

    const rung = (r: IdleTestRecord['releasedBy']) => (r === 'keepAliveStopped' ? t.rungKa : r === 'diagnosticEnded' ? t.rungDiag : t.rungNone);
    // ② ③ from the last confirmed return of an idle plan, not from the last stop: ④ is a stop too.
    const ret = cam.idleReturn;
    const idleReady = moved && !!ret && unplug;

    return (
        <section className="space-y-3 rounded bg-slate-900 p-3">
            <div className="flex items-center justify-between">
                <div className={`${LABEL} text-slate-500`}>1. {t.title}</div>
                <button
                    type="button"
                    onClick={() => { void cam.controller.stop('operator'); }}
                    className={`${LABEL} flex items-center gap-1.5 rounded px-3 py-1.5 transition ${held ? 'bg-red-600 text-white hover:bg-red-500' : 'bg-slate-800 text-slate-500'} max-[899px]:min-h-[40px]`}
                >
                    <Octagon className="w-3 h-3" />{t.stop}
                </button>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-400">{t.what}</p>
            {!canCommand && <p className="text-[11px] text-amber-400">{t.noLink}</p>}
            {canCommand && !recording && <p className="text-[11px] text-amber-400">{t.needRecord}</p>}
            <p className="text-[11px] text-slate-500" title={GATE_UNCHECKED.join(', ')}>{t.unchecked}</p>
            <p className="text-[11px] leading-relaxed text-slate-500">{t.limits(cam.controller.limits)}</p>
            {recording && notNow.length > 0 && <p className="text-[11px] leading-relaxed text-amber-400">{t.notNow}{notNow.join('、')}</p>}

            <p className={`text-[11px] leading-relaxed ${st.phase === 'mapFollow' || st.stopReason && st.stopReason !== 'operator' ? 'text-amber-400' : 'text-slate-200'}`}>{st.message}</p>
            {outcome && outcome !== st.message && <p className="text-[11px] text-amber-400">{outcome}</p>}

            <div className="space-y-1">
                <div className={`${LABEL} text-slate-500`}>{t.cams}</div>
                {live('intake')}
                {live('exhaust')}
            </div>

            {follow?.follow && (
                <div className="space-y-2">
                    <div className={`${LABEL} text-slate-500`}>{t.plan}</div>
                    <p className="text-[11px] leading-relaxed text-slate-300">{t.followHead(follow.follow.cells.length, Math.round(follow.follow.box.rpmMin), Math.round(follow.follow.box.rpmMax))}</p>
                    <ol className="space-y-0.5 text-[11px]">
                        {follow.steps.map(s => (
                            <li key={s.n} className={st.plan === follow && st.step === s.n ? 'text-amber-300' : 'text-slate-300'}><span className="font-mono">{s.n}</span>　{s.label}</li>
                        ))}
                    </ol>
                    <ul className="space-y-0.5 text-[11px] text-slate-400">
                        {follow.follow.cells.map(c => <li key={`${c.rpm}:${c.ro}`} className="font-mono">{t.followCell(c.rpm, c.ro, c.angles.join(' → '))}</li>)}
                    </ul>
                    {!cam.quickRelease && <p className="text-[11px] text-amber-400">{t.releaseSlow}</p>}
                    {cam.followCheck?.passed
                        ? <p className="text-[11px] text-emerald-400">{t.followCheckDone(cam.followCheck.engagements, (cam.followCheck.worstReturnSeconds ?? 0).toFixed(1), ((cam.followCheck.trackedShare ?? 0) * 100).toFixed(0))}</p>
                        : <p className="text-[11px] text-slate-400">{cam.followCheck?.why ? t.followCheckNot(cam.followCheck.why) : t.followCheckNeeded}</p>}
                    <div className="flex flex-wrap items-center gap-3">
                        <button type="button" disabled={!editable || !canCommand || !recording} onClick={arm}
                            className={`${LABEL} flex items-center gap-1.5 rounded bg-slate-800 px-3 py-1.5 text-blue-400 hover:text-blue-300 disabled:opacity-30 max-[899px]:min-h-[40px]`}>
                            <ShieldCheck className="w-3 h-3" />{t.arm}
                        </button>
                        <button type="button" disabled={nextStep === null || st.phase === 'releasing' || !canCommand || !recording} onClick={() => { void next(); }}
                            className={`${LABEL} flex items-center gap-1.5 rounded bg-slate-800 px-3 py-1.5 text-emerald-400 hover:text-emerald-300 disabled:opacity-30 max-[899px]:min-h-[40px]`}>
                            <Play className="w-3 h-3" />{t.next} {nextStep ?? '—'}
                        </button>
                    </div>
                </div>
            )}

            {!follow && <div className="space-y-2">
                <div className="flex items-center gap-3">
                    <div className={`${LABEL} text-slate-500`}>{t.plan}</div>
                    {(['idle', 'drive'] as const).map(k => (
                        <label key={k} className="flex items-center gap-1 text-[11px] text-slate-400">
                            <input type="radio" disabled={!editable} checked={kind === k} onChange={() => setKind(k)} />
                            {k === 'idle' ? t.kindIdle : t.kindDrive}
                        </label>
                    ))}
                    <span className="text-[10px] text-slate-600">{t.mapHint}</span>
                </div>
                <table className="w-full text-[11px]">
                    <thead>
                        <tr className="text-left text-slate-500">
                            <th className="font-normal">{t.step}</th><th className="font-normal">{t.intake}</th><th className="font-normal">{t.exhaust}</th>
                            <th className="font-normal">{t.ro}</th>
                            {kind === 'drive' && <><th className="font-normal">{t.atRpm}</th><th className="font-normal">{t.atRo}</th></>}
                            <th className="font-normal">{t.note}</th><th />
                        </tr>
                    </thead>
                    <tbody>
                        {steps.map((s, i) => (
                            <tr key={i} className={st.plan && st.step === i + 1 ? 'text-amber-300' : 'text-slate-300'}>
                                <td className="font-mono">{i + 1}</td>
                                {(['intake', 'exhaust', 'moveMaxRo'] as const).map(k => (
                                    <td key={k}>
                                        <input
                                            className="w-16 rounded bg-slate-800 px-1 font-mono disabled:opacity-50"
                                            disabled={!editable}
                                            value={s[k] === null ? '' : String(s[k])}
                                            onChange={e => setCell(i, k, e.target.value)}
                                        />
                                    </td>
                                ))}
                                {kind === 'drive' && (['rpm', 'ro'] as const).map(k => (
                                    <td key={k}>
                                        <input
                                            className="w-16 rounded bg-slate-800 px-1 font-mono disabled:opacity-50"
                                            disabled={!editable}
                                            value={s.at ? String(s.at[k]) : ''}
                                            onChange={e => setAt(i, k, e.target.value)}
                                        />
                                    </td>
                                ))}
                                <td>
                                    <input className="w-full rounded bg-slate-800 px-1 disabled:opacity-50" disabled={!editable} value={s.label ?? ''} onChange={e => setCell(i, 'label', e.target.value)} />
                                </td>
                                <td>
                                    <button type="button" disabled={!editable || steps.length < 2} className="text-[10px] text-slate-500 hover:text-red-400 disabled:opacity-30 max-[899px]:min-h-[40px] max-[899px]:min-w-[40px]"
                                        onClick={() => setSteps(prev => prev.filter((_, j) => j !== i))}>{t.remove}</button>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                <p className="text-[11px] leading-relaxed text-slate-500">{t.rules(CAM_CONTROLLER_DEFAULTS.windowDeg, CAM_CONTROLLER_DEFAULTS.maxStepDegNoSim, CAM_CONTROLLER_DEFAULTS.maxStepPct, CAM_CONTROLLER_DEFAULTS.maxTotalPct)}</p>
                <div className="flex flex-wrap items-center gap-3">
                    <button type="button" disabled={!editable} className={`${LABEL} text-slate-400 hover:text-slate-200 disabled:opacity-30 max-[899px]:min-h-[40px]`}
                        onClick={() => setSteps(prev => [...prev, { ...blankStep(prev.length + 1), intake: prev.at(-1)?.intake ?? null, exhaust: prev.at(-1)?.exhaust ?? null, at: prev.at(-1)?.at }])}>{t.add}</button>
                    <button type="button" disabled={!editable || !canCommand || !recording} onClick={arm}
                        className={`${LABEL} flex items-center gap-1.5 rounded bg-slate-800 px-3 py-1.5 text-blue-400 hover:text-blue-300 disabled:opacity-30 max-[899px]:min-h-[40px]`}>
                        <ShieldCheck className="w-3 h-3" />{t.arm}
                    </button>
                    <button type="button" disabled={nextStep === null || st.phase === 'moving' || !canCommand || !recording} onClick={() => { void next(); }}
                        className={`${LABEL} flex items-center gap-1.5 rounded bg-slate-800 px-3 py-1.5 text-emerald-400 hover:text-emerald-300 disabled:opacity-30 max-[899px]:min-h-[40px]`}>
                        <Play className="w-3 h-3" />{t.next} {nextStep ?? '—'}
                    </button>
                </div>
            </div>}

            <div className="space-y-1 border-t border-slate-800 pt-2">
                <div className={`${LABEL} text-slate-500`}>{t.clearTitle}</div>
                <p className="text-[11px] leading-relaxed text-slate-500">{t.clearWhat}</p>
                <button type="button" disabled={!onClearVanos || recording || held || clearState === 'busy'} onClick={() => { void clearVanos(); }}
                    className={`${LABEL} text-blue-400 hover:text-blue-300 disabled:opacity-30 max-[899px]:min-h-[40px]`}>
                    {clearState === 'busy' ? t.clearing : t.clear}
                </button>
                {!onClearVanos && <p className="text-[11px] text-slate-500">{t.clearNeeds}</p>}
                {clearState === 'failed' && <p className="text-[11px] text-amber-400">{t.clearFailed}</p>}
                {typeof clearState === 'object' && <p className="text-[11px] text-emerald-400">{t.cleared(clearState.intake, clearState.exhaust)}</p>}
            </div>

            <div className="space-y-1 border-t border-slate-800 pt-2">
                <div className={`${LABEL} text-slate-500`}>{t.idleTitle}</div>
                {!cam.hasCar && <p className="text-[11px] text-amber-400">{t.noCar}</p>}
                {cam.idlePassed
                    ? <p className="text-[11px] text-emerald-400">{t.passed}{cam.idleTest ? ` (${cam.idleTest.at.slice(0, 10)}, ${rung(cam.idleTest.releasedBy)}${cam.idleTest.returnSeconds !== null ? `, ${cam.idleTest.returnSeconds.toFixed(1)} s` : ''})` : ''}</p>
                    : (
                        <>
                            <p className="text-[11px] text-slate-500">{t.idleWhy}</p>
                            <div className="text-[11px] text-slate-300">{moved ? '✓' : '○'} {t.i1}</div>
                            <div className="text-[11px] text-slate-300">{ret?.releasedAfterMs != null ? '✓' : '○'} {t.i2}：<span className="font-mono">{ret?.releasedAfterMs != null ? (ret.releasedAfterMs / 1000).toFixed(1) : '—'}</span></div>
                            <div className="text-[11px] text-slate-300">{ret ? '✓' : '○'} {t.i3}：{rung(ret?.releasedBy ?? null)}</div>
                            <label className="flex items-center gap-1.5 text-[11px] text-slate-300">
                                <input type="checkbox" checked={unplug} onChange={e => setUnplug(e.target.checked)} />{t.i4}
                            </label>
                            <button type="button" disabled={!idleReady || !cam.hasCar}
                                className={`${LABEL} text-blue-400 hover:text-blue-300 disabled:opacity-30 max-[899px]:min-h-[40px]`}
                                onClick={() => cam.saveIdleTest({
                                    at: new Date().toISOString(), moved, returnSeconds: ret?.releasedAfterMs == null ? null : ret.releasedAfterMs / 1000,
                                    releasedBy: ret?.releasedBy ?? null, unplugReleases: unplug,
                                    rungSeconds: ret?.releasedRungMs == null ? null : ret.releasedRungMs / 1000,
                                })}>{t.save}</button>
                        </>
                    )}
            </div>
        </section>
    );
}
