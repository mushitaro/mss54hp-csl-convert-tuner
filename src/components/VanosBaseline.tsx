'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useDialogLang } from '@/hooks/useDialogLang';
import { APP_CONFIG } from '@/config/constants';
import type { MapAxes } from '@/lib/vanos/drivenRegion';
import {
    buildBaseline, setExcluded, tierRun, MODEL_GATE_UNCHECKED,
    type BaselineRun, type ModelReason, type VanosRunInput,
} from '@/lib/vanos/baseline';
import { todaysChecks, type NotPossibleReason, type TodaysChecks } from '@/lib/vanos/checks';
import type { VanosMap } from '@/lib/vanos/vanosMaps';
import type { VanosEstimate } from '@/lib/vanos/estimate';
import { EXCLUDED_EVENT, markExcluded, readExcluded } from '@/lib/vanos/excluded';

/**
 * VANOS step 0 — BASELINE (Motion design §3.4): the session's runs, counted in three tiers, and the
 * checks the estimate asks for that this driver's driving can give.
 *
 * Every number is rebuilt from the stored runs each time (`baseline.ts`). Leaving a run out is a
 * mark with the reason as said, kept on this device per session; the run itself is never touched.
 */

const LABEL = 'text-[10px] font-bold tracking-widest uppercase';

export type { VanosRunInput } from '@/lib/vanos/baseline';

const AXES: MapAxes = { rpm: APP_CONFIG.MSS54HP.AXIS_RPM, ro: APP_CONFIG.MSS54HP.AXIS_LOAD };


const TEXT = {
    en: {
        title: 'BASELINE',
        what: 'Drive the usual road without changing the cams or the table. Each sample is counted three times: the engine was in the cell (passed), the VE correction can use it (TUNER\'s filter), and a model comparison can use it as well (rf_korr shut, both cams where the DME wanted them, exhaust temperature, tank vent and the lambda freeze flag recorded).',
        recount: 'Recount',
        noSession: 'Open or start a session. The runs it holds are what is counted.',
        noRuns: 'This session holds no saved run with log samples yet.',
        loading: 'Reading the runs…',
        totals: (runs: number, p: number, v: number, m: number) => `${runs} run(s) in: ${p} passed, ${v} VE-usable, ${m} model-usable`,
        unchecked: 'Not checked, because no TUNER record carries it: oil temperature.',
        reasonsHead: 'VE-usable but not model-usable, by reason',
        reasons: {
            rfKorrOpen: 'rf_korr enriching on top of the map',
            rfKorrUnknown: 'no rf_korr gate verdict (no tables, air data or speed)',
            camMissing: 'a cam angle not in the sample (the VE record reads the cams one sample in eight; the VANOS record reads them every sample)',
            camNotArrived: 'a cam more than 2° from its target',
            egtMissing: 'no exhaust temperature',
            tankVentMissing: 'no tank-vent reading in the last 5 s',
            tankVentOpen: 'tank vent purging',
            lambdaFreezeMissing: 'no lambda freeze flag in the last 5 s',
        } satisfies Record<ModelReason, string>,
        runsHead: 'Runs',
        run: 'run',
        exclude: 'Leave out',
        restore: 'Put back',
        reasonPrompt: 'Why (the driver\'s words, or why it stopped)',
        ok: 'OK',
        cancel: 'Cancel',
        excludedAs: 'left out:',
        mapHead: 'Where the drives went (VE-usable samples per cell; colour = share that is model-usable)',
        checksHead: 'What can be checked with this driving',
        needEstimate: 'Load a simulation to see which cells the cams matter in.',
        possible: 'Possible',
        notPossible: 'Not possible this time',
        proposals: 'Small additions that would open more',
        wantedHead: 'Full load at 3,300 / 3,500 / 3,700 rpm (where the two settings part most)',
        covered: 'crossed',
        notCovered: 'not crossed yet',
        pass: (per: number, total: number, seen: number) => `drive through: ${per} visits per setting, ${total} in all (this record came through ${seen} time${seen === 1 ? '' : 's'} in a way the app can follow)`,
        pull: (per: number, total: number, gear: number, rate: number) => `pull in ${gear}: ${per} per setting, ${total} in all (${rate.toFixed(0)} rpm/s)`,
        measureOnly: 'C2 and D2 disagree: measure, do not write',
        effect: 'estimate',
        notReason: {
            notDriven: 'not reached',
            notSteady: 'passed through, never with a steady pedal the app could follow',
            noUsable: 'passed through, none usable',
            pullsTooFast: 'only pulls too quick to hold an angle across',
        } satisfies Record<NotPossibleReason, string>,
        proposal: (rpm: number, gear: number, rate: number) => `${rpm} rpm at full load in ${gear}: about ${rate.toFixed(0)} rpm/s, slow enough for the plan`,
    },
    ja: {
        title: 'BASELINE',
        what: 'カムも表も変えずに、いつもの道を走ります。サンプルを三回数えます。セルを通った（通過）、VE の補正に使える（TUNER のフィルタ）、モデルとの比較にも使える（rf_korr が切れている、両バンクのカムが目標に届いている、排気温度・タンクベント・λ の凍結フラグが記録にある）。',
        recount: '数え直す',
        noSession: 'セッションを開くか始めてください。そのセッションの走行を数えます。',
        noRuns: 'このセッションには、ログのサンプルがある走行がまだ保存されていません。',
        loading: '走行を読んでいます…',
        totals: (runs: number, p: number, v: number, m: number) => `数えた走行 ${runs} 本：通過 ${p}、VE に使える ${v}、モデルに使える ${m}`,
        unchecked: '確かめていない条件：油温（TUNER の記録に油温の項目が無いため）。',
        reasonsHead: 'VE には使えるが、モデルには使えないサンプル（理由ごと）',
        reasons: {
            rfKorrOpen: 'rf_korr がマップの上に増量していた',
            rfKorrUnknown: 'rf_korr が効いていたかを判定できない（表・空気量のデータ・車速のどれかが無い）',
            camMissing: 'カム角がサンプルに無い（VE の記録はカムを 8 サンプルに 1 回読む。VANOS の記録は毎サンプル読む）',
            camNotArrived: 'カムが目標から 2° より離れていた',
            egtMissing: '排気温度が無い',
            tankVentMissing: '直近 5 秒にタンクベントの読みが無い',
            tankVentOpen: 'タンクベントがパージしていた',
            lambdaFreezeMissing: '直近 5 秒に λ の凍結フラグの読みが無い',
        } satisfies Record<ModelReason, string>,
        runsHead: '走行',
        run: '走行',
        exclude: '除く',
        restore: '戻す',
        reasonPrompt: '理由（ドライバーの言葉、または止まった理由）',
        ok: 'OK',
        cancel: 'やめる',
        excludedAs: '除いた理由：',
        mapHead: '走行データの範囲（セルごとの VE に使えるサンプル数。色はそのうちモデルに使える割合）',
        checksHead: 'この走り方で、今回できる検証',
        needEstimate: 'シミュレーションのファイルを読むと、角度を変えると空気量が変わるセルと重ねて出します。',
        possible: 'できる検証',
        notPossible: '今回はできないもの',
        proposals: '少し足すと見られるようになる所',
        wantedHead: '全開の 3,300・3,500・3,700 rpm（二つの設定が一番食い違う所）',
        covered: '通った',
        notCovered: 'まだ通っていない',
        pass: (per: number, total: number, seen: number) => `アクセル一定で加速：1 設定に ${per} 回通る、全部で ${total} 回（この記録では、アプリがカムを追従させられる通り方が ${seen} 回あった）`,
        pull: (per: number, total: number, gear: number, rate: number) => `${gear} 速で全開加速：1 設定に ${per} 本、全部で ${total} 本（${rate.toFixed(0)} rpm/秒）`,
        measureOnly: 'C2 と D2 で増減の向きが食い違う：書かずに測る点',
        effect: 'シミュレーション',
        notReason: {
            notDriven: '走れていない',
            notSteady: '通ったが、アクセルが一定の間が無く、アプリがカムを追従させられない',
            noUsable: '通ったが、使えるサンプルが無い',
            pullsTooFast: '全開加速が速すぎて、角度を固定して比べられない',
        } satisfies Record<NotPossibleReason, string>,
        proposal: (rpm: number, gear: number, rate: number) => `全開の ${rpm} rpm を ${gear} 速で通れると、約 ${rate.toFixed(0)} rpm/秒で計画に入れられます`,
    },
} as const;

interface Props {
    sessionId: string | null;
    /** Reads the session's stored runs. Null when nothing can be read (no session). */
    loadRuns: (() => Promise<VanosRunInput[]>) | null;
    /** Version 1's cells, or version 2's read as them (fillView). */
    estimate: Pick<VanosEstimate, 'fill'> | null;
    /** Told the list of today's checks each time it is made anew (null: no record or no simulation
     *  yet). The cam test's plans are made from it (design §3.5). */
    onToday?: (today: TodaysChecks | null) => void;
    /** The car's two VANOS maps (useCamTest `maps`): the copy the recorded drive is replayed against
     *  to say where the app could have followed it (checks.ts). */
    maps?: { intake: VanosMap; exhaust: VanosMap } | null;
}

export default function VanosBaseline({ sessionId, loadRuns, estimate, onToday, maps = null }: Props) {
    const lang = useDialogLang();
    const t = TEXT[lang];
    const [runs, setRuns] = useState<BaselineRun[] | null>(null);
    const [busy, setBusy] = useState(false);
    const [asking, setAsking] = useState<number | null>(null);
    const [reason, setReason] = useState('');

    const recount = useCallback(async () => {
        if (!loadRuns) { setRuns(null); return; }
        setBusy(true);
        try {
            const inputs = await loadRuns();
            const marks = readExcluded(sessionId);
            setRuns(inputs.map(r => ({
                run: r.run,
                samples: tierRun(r.raw, r.usable, r.loadOf),
                ...(marks[r.run] !== undefined ? { excluded: marks[r.run] } : {}),
            })));
        } finally {
            setBusy(false);
        }
    }, [loadRuns, sessionId]);

    useEffect(() => { void recount(); }, [recount]);
    // A run left out or put back by the assistant (mapping_vanos_runs) shows here at once.
    useEffect(() => {
        const on = () => void recount();
        window.addEventListener(EXCLUDED_EVENT, on);
        return () => window.removeEventListener(EXCLUDED_EVENT, on);
    }, [recount]);

    const mark = (run: number, why: string | null) => {
        if (!runs || !sessionId) return;
        setRuns(setExcluded(runs, run, why));
        // The event this sends recounts the view from the stored marks; if storage refused, the
        // mark still holds in this view until then.
        markExcluded(sessionId, run, why);
    };

    const baseline = useMemo(() => (runs ? buildBaseline(runs, AXES) : null), [runs]);
    const today = useMemo(
        () => (baseline && estimate ? todaysChecks(estimate, baseline, AXES, { maps }) : null),
        [baseline, estimate, maps]);
    useEffect(() => { onToday?.(today); }, [onToday, today]);

    const grid = useMemo(() => {
        const m = new Map<string, { usable: number; model: number }>();
        for (const c of baseline?.cells ?? []) m.set(`${c.row}:${c.col}`, { usable: c.usable, model: c.model });
        return m;
    }, [baseline]);
    const max = Math.max(1, ...[...grid.values()].map(v => v.usable));

    return (
        <section className="space-y-3 rounded bg-slate-900 p-3">
            <div className="flex items-center justify-between">
                <div className={`${LABEL} text-slate-500`}>0. {t.title}</div>
                <button
                    type="button"
                    disabled={!loadRuns || busy}
                    className={`${LABEL} flex items-center gap-1.5 text-blue-400 transition hover:text-blue-300 disabled:text-slate-600 max-[899px]:min-h-[40px]`}
                    onClick={() => void recount()}
                >
                    <RefreshCw className={`w-3 h-3 ${busy ? 'animate-spin' : ''}`} />{t.recount}
                </button>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-400">{t.what}</p>

            {!loadRuns && <p className="text-[11px] text-slate-500">{t.noSession}</p>}
            {loadRuns && busy && !runs && <p className="text-[11px] text-slate-500">{t.loading}</p>}
            {runs && runs.length === 0 && <p className="text-[11px] text-slate-500">{t.noRuns}</p>}

            {baseline && runs && runs.length > 0 && (
                <div className="space-y-3">
                    <p className="text-[11px] text-slate-200">
                        {t.totals(baseline.included.length, baseline.passed, baseline.veUsable, baseline.model)}
                    </p>
                    {MODEL_GATE_UNCHECKED.length > 0 && <p className="text-[10px] text-slate-500">{t.unchecked}</p>}

                    {Object.values(baseline.reasons).some(n => n > 0) && (
                        <div className="space-y-1">
                            <div className={`${LABEL} text-slate-600`}>{t.reasonsHead}</div>
                            <ul className="space-y-0.5 text-[11px]">
                                {(Object.entries(baseline.reasons) as [ModelReason, number][])
                                    .filter(([, n]) => n > 0)
                                    .sort((a, b) => b[1] - a[1])
                                    .map(([r, n]) => (
                                        <li key={r} className="flex gap-2">
                                            <span className="w-14 shrink-0 text-right font-mono text-slate-300">{n}</span>
                                            <span className="text-slate-400">{t.reasons[r]}</span>
                                        </li>
                                    ))}
                            </ul>
                        </div>
                    )}

                    <div className="space-y-1">
                        <div className={`${LABEL} text-slate-600`}>{t.runsHead}</div>
                        <ul className="space-y-1 text-[11px]">
                            {runs.map(r => {
                                const usable = r.samples.filter(s => s.usable).length;
                                const model = r.samples.filter(s => s.model).length;
                                return (
                                    <li key={r.run} className="space-y-1">
                                        <div className="flex flex-wrap items-center gap-x-3">
                                            <span className={`font-mono ${r.excluded !== undefined ? 'text-slate-600 line-through' : 'text-slate-200'}`}>
                                                {t.run} {r.run}
                                            </span>
                                            <span className="font-mono text-slate-500">{r.samples.length} / {usable} / {model}</span>
                                            {r.excluded === undefined ? (
                                                <button type="button" className="text-blue-400 hover:text-blue-300 max-[899px]:min-h-[40px]"
                                                    onClick={() => { setAsking(r.run); setReason(''); }}>{t.exclude}</button>
                                            ) : (
                                                <button type="button" className="text-blue-400 hover:text-blue-300 max-[899px]:min-h-[40px]"
                                                    onClick={() => mark(r.run, null)}>{t.restore}</button>
                                            )}
                                            {r.excluded !== undefined && <span className="text-slate-500">{t.excludedAs} {r.excluded}</span>}
                                        </div>
                                        {asking === r.run && (
                                            <div className="flex flex-wrap items-center gap-2">
                                                <input
                                                    autoFocus
                                                    value={reason}
                                                    onChange={e => setReason(e.target.value)}
                                                    placeholder={t.reasonPrompt}
                                                    className="min-w-0 flex-1 rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-200 placeholder:text-slate-600"
                                                />
                                                <button type="button" disabled={!reason.trim()} className="text-blue-400 disabled:text-slate-600 max-[899px]:min-h-[40px]"
                                                    onClick={() => { mark(r.run, reason.trim()); setAsking(null); }}>{t.ok}</button>
                                                <button type="button" className="text-slate-400 max-[899px]:min-h-[40px]" onClick={() => setAsking(null)}>{t.cancel}</button>
                                            </div>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                    </div>

                    <div className="space-y-1">
                        <div className={`${LABEL} text-slate-600`}>{t.mapHead}</div>
                        <div className="overflow-x-auto">
                            <table className="border-collapse font-mono text-[9px]">
                                <tbody>
                                    {AXES.ro.map((ro, row) => ({ ro, row })).reverse().map(({ ro, row }) => (
                                        <tr key={row}>
                                            <td className="pr-1 text-right text-slate-600">{ro}</td>
                                            {AXES.rpm.map((_, col) => {
                                                const v = grid.get(`${row}:${col}`);
                                                const share = v && v.usable ? v.model / v.usable : 0;
                                                const alpha = v ? 0.15 + 0.85 * (v.usable / max) : 0;
                                                return (
                                                    <td key={col}
                                                        className="h-4 w-7 border border-slate-800 text-center text-slate-100"
                                                        style={v ? { backgroundColor: `rgba(${Math.round(56 + 160 * (1 - share))}, ${Math.round(110 + 80 * share)}, 160, ${alpha})` } : undefined}
                                                        title={v ? `${v.usable} / ${v.model}` : undefined}
                                                    >
                                                        {v && v.usable > 0 ? v.usable : ''}
                                                    </td>
                                                );
                                            })}
                                        </tr>
                                    ))}
                                    <tr>
                                        <td />
                                        {AXES.rpm.map(rpm => <td key={rpm} className="pt-0.5 text-center text-slate-600">{rpm}</td>)}
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                    </div>

                    <div className="space-y-2">
                        <div className={`${LABEL} text-slate-600`}>{t.checksHead}</div>
                        {!estimate && <p className="text-[11px] text-slate-500">{t.needEstimate}</p>}
                        {today && (
                            <div className="space-y-2 text-[11px]">
                                <div>
                                    <div className="text-slate-400">{t.possible} ({today.possible.length})</div>
                                    <ul className="space-y-0.5">
                                        {today.possible.map(p => (
                                            <li key={`${p.cell.rpm}:${p.cell.ro}`} className="flex flex-wrap gap-x-2">
                                                <span className="font-mono text-slate-200">{p.cell.rpm} × {p.cell.ro}</span>
                                                <span className="font-mono text-slate-500">{t.effect} {p.cell.effect.toFixed(1)} %</span>
                                                <span className="text-slate-400">
                                                    {p.form === 'pass'
                                                        ? t.pass(p.perSetting, p.total, p.visitsSeen ?? 0)
                                                        : t.pull(p.perSetting, p.total, p.gear ?? 0, p.rpmPerS ?? 0)}
                                                </span>
                                                {p.cell.measureOnly && <span className="text-amber-400">{t.measureOnly}</span>}
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                                {today.notPossible.length > 0 && (
                                    <div>
                                        <div className="text-slate-400">{t.notPossible} ({today.notPossible.length})</div>
                                        <ul className="space-y-0.5">
                                            {today.notPossible.map(n => (
                                                <li key={`${n.cell.rpm}:${n.cell.ro}`} className="flex flex-wrap gap-x-2">
                                                    <span className="font-mono text-slate-400">{n.cell.rpm} × {n.cell.ro}</span>
                                                    <span className="font-mono text-slate-600">{t.effect} {n.cell.effect.toFixed(1)} %</span>
                                                    <span className="text-slate-500">{t.notReason[n.reason]}</span>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                )}
                                {today.proposals.length > 0 && (
                                    <div>
                                        <div className="text-slate-400">{t.proposals}</div>
                                        <ul className="space-y-0.5 text-slate-300">
                                            {today.proposals.map(p => (
                                                <li key={`${p.cell.rpm}:${p.cell.ro}`}>{t.proposal(p.cell.rpm, p.gear, p.expectedRpmPerS)}</li>
                                            ))}
                                        </ul>
                                    </div>
                                )}
                                <div>
                                    <div className="text-slate-400">{t.wantedHead}</div>
                                    <div className="flex gap-3 font-mono">
                                        {today.wanted.map(w => (
                                            <span key={w.rpm} className={w.covered ? 'text-emerald-400' : 'text-slate-500'}>
                                                {w.rpm} {w.covered ? t.covered : t.notCovered}
                                            </span>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </section>
    );
}
