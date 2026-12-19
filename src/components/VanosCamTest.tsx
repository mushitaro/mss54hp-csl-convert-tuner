'use client';

import React, { useEffect, useState } from 'react';
import { Octagon, Play, ShieldCheck } from 'lucide-react';
import { useDialogLang } from '@/hooks/useDialogLang';
import type { CamTest, IdleTestRecord } from '@/hooks/useCamTest';
import { GATE_UNCHECKED, type CamPlan, type CamStep } from '@/lib/vanos/camController';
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
 */

const LABEL = 'text-[10px] font-bold tracking-widest uppercase';

const TEXT = {
    en: {
        title: 'CAM TEST',
        what: 'Command the cams to the plan\'s angles, one numbered step at a time, and compare the air at each. The maps are not changed.',
        needRecord: 'Start a record in the VANOS mode; the cam test reads every sample of it.',
        noLink: 'This link cannot command the cams (connect the car or PRACTICE).',
        unchecked: 'Not in the record, so not checked before a step is sent: oil temperature and battery voltage. Check them on the dash.',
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
        idleTitle: 'FIRST IDLE TEST',
        idleWhy: 'Before any driving plan: at idle, after clearing the VANOS adaptation once (ADAPT tab).',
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
        what: '計画の角度へ、番号の付いた段を一つずつカムを指令し、段ごとの空気を比べます。マップは変えません。',
        needRecord: 'VANOS モードで記録を始めてください。カムのテストは、その記録のサンプルを全部読みます。',
        noLink: 'この接続ではカムを指令できません（実車か PRACTICE につないでください）。',
        unchecked: '記録に無いので、段を送る前に確かめていないもの：油温とバッテリーの電圧。メーターで見てください。',
        plan: '計画',
        kindIdle: 'アイドルでの確認',
        kindDrive: '走行',
        step: '段', intake: '吸気 °KW', exhaust: '排気 °KW', ro: 'RO ≤ %', note: '何のため',
        mapHint: '空欄 = マップのまま',
        add: '段を足す', remove: '消す',
        arm: '構える（停車中）',
        next: '次へ：段',
        stop: '止める',
        cams: 'いまのカム',
        actual: '実角', target: 'マップの目標', held: 'DS2 で保持中', free: 'マップのまま',
        idleTitle: 'アイドルでの最初の確認',
        idleWhy: '走行の計画の前に一度だけ。停車中に VANOS の学習だけを消してから（ADAPT タブ）、アイドルで確かめます。',
        i1: '① 指令が受理され、実角がその角度へ動いた',
        i2: '② 止めるから、マップへ戻ったと確かめるまでの秒数',
        i3: '③ 記録を続けたまま、何で外れたか',
        i4: '④ ケーブルを抜く・タブを閉じたとき、保持が外れた（別の端末で記録して見た）',
        rungKa: 'キープアライブを止めて', rungDiag: '診断モードを終えて', rungNone: 'まだ見ていません',
        save: 'この確認を残す',
        passed: '最初の確認は済んでいます。走行の計画を構えられます。',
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
    /** The plan the editor starts from (an estimate's test); null = the usual two-step example. */
    initialPlan?: CamPlan | null;
}

export default function VanosCamTest({ cam, canCommand, recording, initialPlan }: Props) {
    const lang = useDialogLang();
    const t = TEXT[lang];
    const st = cam.state;
    // A simulation's test (FIELD TEST's PLAN) arrives as `initialPlan`; the tab remounts this section with it,
    // so it is the editor's starting point and stays editable like any typed plan.
    const [kind, setKind] = useState<CamPlan['kind']>(initialPlan?.kind ?? 'idle');
    const [steps, setSteps] = useState<CamStep[]>(initialPlan?.steps.map(s => ({ ...s })) ?? [
        { n: 1, intake: 30, exhaust: null, moveMaxRo: 5, label: '' },
        { n: 2, intake: 30, exhaust: 15, moveMaxRo: 5, label: '' },
    ]);
    const [outcome, setOutcome] = useState<string | null>(null);
    const [latest, setLatest] = useState<LiveMeasurement | null>(null);
    const [unplug, setUnplug] = useState(false);

    // The last sample, on this tab's own clock — the page does not re-render per sample.
    useEffect(() => {
        const h = setInterval(() => setLatest(cam.latest()), 500);
        return () => clearInterval(h);
    }, [cam]);

    const moved = cam.idleMoved;
    const held = st.keepAliveOn || st.phase === 'moving' || st.phase === 'holding' || st.phase === 'mapFollow' || st.phase === 'stopping';
    const nextStep = st.plan && st.step < st.plan.steps.length ? st.step + 1 : null;
    const editable = !held;

    const setCell = (i: number, key: 'intake' | 'exhaust' | 'moveMaxRo' | 'label', v: string) => {
        setSteps(prev => prev.map((s, j) => (j !== i ? s : key === 'label' ? { ...s, label: v } : key === 'moveMaxRo' ? { ...s, moveMaxRo: num(v) ?? 0 } : { ...s, [key]: num(v) })));
    };

    const arm = () => {
        const r = cam.controller.arm({ kind, steps: steps.map((s, i) => ({ ...s, n: i + 1 })) });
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
    const idleReady = moved && st.plan?.kind === 'idle' && st.phase === 'stopped' && (st.releasedBy === 'keepAliveStopped' || st.releasedBy === 'diagnosticEnded') && unplug;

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

            <p className={`text-[11px] leading-relaxed ${st.phase === 'mapFollow' || st.stopReason && st.stopReason !== 'operator' ? 'text-amber-400' : 'text-slate-200'}`}>{st.message}</p>
            {outcome && outcome !== st.message && <p className="text-[11px] text-amber-400">{outcome}</p>}

            <div className="space-y-1">
                <div className={`${LABEL} text-slate-500`}>{t.cams}</div>
                {live('intake')}
                {live('exhaust')}
            </div>

            <div className="space-y-2">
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
                            <th className="font-normal">{t.ro}</th><th className="font-normal">{t.note}</th><th />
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
                <div className="flex flex-wrap items-center gap-3">
                    <button type="button" disabled={!editable} className={`${LABEL} text-slate-400 hover:text-slate-200 disabled:opacity-30 max-[899px]:min-h-[40px]`}
                        onClick={() => setSteps(prev => [...prev, { ...blankStep(prev.length + 1), intake: prev.at(-1)?.intake ?? null, exhaust: prev.at(-1)?.exhaust ?? null }])}>{t.add}</button>
                    <button type="button" disabled={!editable || !canCommand || !recording} onClick={arm}
                        className={`${LABEL} flex items-center gap-1.5 rounded bg-slate-800 px-3 py-1.5 text-blue-400 hover:text-blue-300 disabled:opacity-30 max-[899px]:min-h-[40px]`}>
                        <ShieldCheck className="w-3 h-3" />{t.arm}
                    </button>
                    <button type="button" disabled={nextStep === null || st.phase === 'moving' || !canCommand || !recording} onClick={() => { void next(); }}
                        className={`${LABEL} flex items-center gap-1.5 rounded bg-slate-800 px-3 py-1.5 text-emerald-400 hover:text-emerald-300 disabled:opacity-30 max-[899px]:min-h-[40px]`}>
                        <Play className="w-3 h-3" />{t.next} {nextStep ?? '—'}
                    </button>
                </div>
            </div>

            <div className="space-y-1 border-t border-slate-800 pt-2">
                <div className={`${LABEL} text-slate-500`}>{t.idleTitle}</div>
                {cam.controller.idleTestPassed
                    ? <p className="text-[11px] text-emerald-400">{t.passed}{cam.idleTest ? ` (${cam.idleTest.at.slice(0, 10)}, ${rung(cam.idleTest.releasedBy)}${cam.idleTest.returnSeconds !== null ? `, ${cam.idleTest.returnSeconds.toFixed(1)} s` : ''})` : ''}</p>
                    : (
                        <>
                            <p className="text-[11px] text-slate-500">{t.idleWhy}</p>
                            <div className="text-[11px] text-slate-300">{moved ? '✓' : '○'} {t.i1}</div>
                            <div className="text-[11px] text-slate-300">{st.releasedAfterMs !== null && st.plan?.kind === 'idle' ? '✓' : '○'} {t.i2}：<span className="font-mono">{st.releasedAfterMs !== null && st.plan?.kind === 'idle' ? (st.releasedAfterMs / 1000).toFixed(1) : '—'}</span></div>
                            <div className="text-[11px] text-slate-300">{st.plan?.kind === 'idle' && st.releasedBy && st.releasedBy !== 'none' ? '✓' : '○'} {t.i3}：{rung(st.plan?.kind === 'idle' ? st.releasedBy : null)}</div>
                            <label className="flex items-center gap-1.5 text-[11px] text-slate-300">
                                <input type="checkbox" checked={unplug} onChange={e => setUnplug(e.target.checked)} />{t.i4}
                            </label>
                            <button type="button" disabled={!idleReady}
                                className={`${LABEL} text-blue-400 hover:text-blue-300 disabled:opacity-30 max-[899px]:min-h-[40px]`}
                                onClick={() => cam.saveIdleTest({
                                    at: new Date().toISOString(), moved, returnSeconds: st.releasedAfterMs === null ? null : st.releasedAfterMs / 1000,
                                    releasedBy: st.releasedBy, unplugReleases: unplug,
                                })}>{t.save}</button>
                        </>
                    )}
            </div>
        </section>
    );
}
