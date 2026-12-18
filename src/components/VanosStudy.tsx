'use client';

import React, { useEffect, useState } from 'react';
import { Check, Lock, X } from 'lucide-react';
import { useDialogLang } from '@/hooks/useDialogLang';
import type { CamTest } from '@/hooks/useCamTest';
import type { CamPlan } from '@/lib/vanos/camController';
import { STOP_LIMITS } from '@/lib/vanos/camCommand';
import type { StepRatio } from '@/lib/vanos/stepResult';
import type { Cam } from '@/lib/vanos/estimate';
import {
    axisChanges, checkBaseV2, compareTest, estimateMayWrite, planFor,
    type Map16, type StepVerdict,
} from '@/lib/vanos/estimateV2';
import type { SessionEstimate } from '@/lib/vanos/notebookEstimate';

/**
 * A calculated proposal to LOOK at, and its step-1 test to RUN (an estimate of version 2 and on,
 * lib/vanos/estimateV2.ts, arriving in the session's notebook).
 *
 * Sits under the estimate in the VANOS tab. A proposal can carry a map on breakpoints the car does
 * not have — the first one moves the intake map's 7,000 rpm column to 3,500 rpm — so this section
 * shows the maps, the calculated air and the test, and offers no write: there is no code path from
 * here to the write manifest. What it does offer is the test as a step-1 plan, which CAM TEST
 * arms and runs under its own gate like any typed plan, and the held steps' air ratios set
 * against the calculation's expected range.
 */

const LABEL = 'text-[10px] font-bold tracking-widest uppercase';

type LoadedV2 = Extract<SessionEstimate, { kind: 'v2' }>;

const TEXT = {
    en: {
        title: 'CALCULATED PROPOSAL',
        none: 'No calculated proposal for this car image in this session. One arrives in the notebook when the PC computes it from this session\'s BIN; it is for looking and testing, never written from here.',
        made: 'made',
        from: (seq: number) => `computed from session #${seq}'s car image`,
        noWrite: 'Look only: this tab never writes a calculated proposal.',
        mayWrite: 'The file says it could be written, but a proposal still goes through CHANGE like any plan; nothing here writes it.',
        binSame: 'The VANOS maps it was computed from are the ones in the loaded binary.',
        binDiff: 'The loaded binary\'s VANOS maps are not the ones this proposal was computed from.',
        noBin: 'Load a binary to check the proposal against it.',
        axis: (cam: string, rm: number[], add: number[]) => `${cam} rpm axis: ${rm.map(v => v.toLocaleString()).join(', ')} out, ${add.map(v => v.toLocaleString()).join(', ')} in`,
        map: (cam: string) => `${cam} MAP (display angle; rows RO %, columns rpm)`,
        cam: { intake: 'Intake', exhaust: 'Exhaust' } as Record<Cam, string>,
        show: { proposal: 'Proposal', car: 'The car now', compare: 'Compared proposal' },
        changed: 'differs from the car\'s map read at the same rpm',
        newCol: 'new breakpoint',
        results: 'CALCULATED AIR',
        resultsHelp: (label: string | null) => `"Air now" is the calculated inlet air at the car's angles today, as % of the table's air. ${label ? `"Compared" (${label}) and "Proposal"` : '"Proposal"'} are how much each adds to it, in %. Hover a proposal number for its intake / exhaust angles. A dash is a run not calculated.`,
        row: 'Load row',
        wot: 'wide open',
        setting: 'Setting', base: 'Air now', decided: 'Compared', proposal: 'Proposal',
        test: 'STEP 1 TEST (no write)',
        use: 'Put this into step 1',
        used: 'In step 1 (CAM TEST) — arm it there.',
        role: 'Role', expected: 'Calculated', measured: 'Car', runs: 'held',
        reference: 'reference', testStep: 'test',
        notComputed: 'not calculated',
        leanWarn: (pct: number, lim: number) => `The top of the calculated range (+${pct.toFixed(0)} %) goes past the app's lean stop (λ integrator ${lim.toFixed(2)}): if the air really rises that much, the app stops that step itself. A stop there is still a reading in the expected direction.`,
        verdict: { inside: 'inside the range', above: 'above the range', below: 'below the range', reversed: 'opposite direction', noExpectation: '—', noMeasurement: 'not held yet' } as Record<StepVerdict, string>,
        limits: 'What the calculation does not cover',
        sources: 'Made from',
    },
    ja: {
        title: '計算の案',
        none: 'このセッションの車の BIN で計算した案は、まだありません。PC がこのセッションの BIN から計算すると、実験ノートに届きます。見ることと試すことだけに使い、ここから書くことはありません。',
        made: '作成',
        from: (seq: number) => `セッション #${seq} の車の BIN から計算`,
        noWrite: '見るだけです。このタブは計算の案を書きません。',
        mayWrite: 'ファイルは書ける案だと言っていますが、書くのは CHANGE の手順を通るときだけです。ここからは書きません。',
        binSame: '計算に使った VANOS のマップは、読み込んだ BIN と同じです。',
        binDiff: '読み込んだ BIN の VANOS のマップは、この計算に使ったものではありません。',
        noBin: 'BIN を読むと、計算に使ったマップと照合します。',
        axis: (cam: string, rm: number[], add: number[]) => `${cam}の回転数の軸：${rm.map(v => v.toLocaleString()).join('・')} rpm を外し、${add.map(v => v.toLocaleString()).join('・')} rpm を入れる`,
        map: (cam: string) => `${cam}のマップ（表示の角度。行は RO %、列は回転数）`,
        cam: { intake: '吸気', exhaust: '排気' } as Record<Cam, string>,
        show: { proposal: '案', car: 'いまの車', compare: '比べる案' },
        changed: '同じ回転数で読んだ車のマップと違うセル',
        newCol: '新しいブレークポイント',
        results: '計算の空気',
        resultsHelp: (label: string | null) => `「いまの空気」は、車のいまの角度での計算の流入空気（表の空気に対する %）。${label ? `「比べる案」（${label}）と「この案」` : '「この案」'}は、そこから何 % 増えるか。「この案」の数字に指を置くと、その回転数での吸気／排気の角度が出ます。「—」は計算していない所です。`,
        row: '負荷の行',
        wot: '全開',
        setting: '設定', base: 'いまの空気', decided: '比べる案', proposal: 'この案',
        test: '手順 1 の試験（書き込みなし）',
        use: 'この計画を手順 1 に入れる',
        used: '手順 1（CAM TEST）の計画の欄に入れました。構えるのはそこです。',
        role: '役割', expected: '計算の見込み', measured: '車', runs: '回',
        reference: '基準', testStep: '試験',
        notComputed: '計算していない',
        leanWarn: (pct: number, lim: number) => `見込みの上側（+${pct.toFixed(0)} %）は、アプリが止める薄さの条件（λ 積分 ${lim.toFixed(2)}）を越えます。空気が本当にそこまで増えると、その段はアプリが止めます。止まったこと自体が、見込みの向きに動いた印です。`,
        verdict: { inside: '見込みの範囲の中', above: '見込みより大きい', below: '見込みより小さい', reversed: '向きが逆', noExpectation: '—', noMeasurement: 'まだ保っていない' } as Record<StepVerdict, string>,
        limits: '計算が言っていないこと',
        sources: '元のデータ',
    },
} as const;

type MapView = 'proposal' | 'car' | 'compare';

const fmtPct = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;

function MapGrid({ m, compare, added, t }: { m: Map16; compare: Map16 | null; added: number[]; t: (typeof TEXT)['en'] | (typeof TEXT)['ja'] }) {
    return (
        <div className="overflow-x-auto">
            <table className="text-[10px] font-mono">
                <thead>
                    <tr>
                        <th className="pr-2 text-right font-normal text-slate-600">RO \ rpm</th>
                        {m.x_axis.map(x => (
                            <th key={x} className={`px-1 text-right font-normal ${added.includes(x) ? 'text-amber-300' : 'text-slate-500'}`} title={added.includes(x) ? t.newCol : undefined}>{x}</th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {m.y_axis.map((y, r) => (
                        <tr key={y}>
                            <td className="pr-2 text-right text-slate-500">{y.toFixed(1)}</td>
                            {m.values[r].map((v, c) => {
                                const diff = compare !== null && compare.values[r][c] !== v;
                                return (
                                    <td key={c} className={`px-1 text-right ${diff ? 'bg-amber-500/15 text-amber-300' : 'text-slate-300'}`}
                                        title={diff ? `${t.changed}: ${compare!.values[r][c]}` : undefined}>{Math.round(v)}</td>
                                );
                            })}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

interface Props {
    binary: ArrayBuffer | null;
    /** The newest version 2 in the session computed on its car image (VanosPanel picks it). */
    loaded: LoadedV2 | null;
    cam: CamTest;
    /** Hands a plan to CAM TEST's editor (step 1). */
    onUsePlan: (plan: CamPlan) => void;
}

export default function VanosStudy({ binary, loaded, cam, onUsePlan }: Props) {
    const lang = useDialogLang();
    const t = TEXT[lang];
    const [mapCam, setMapCam] = useState<Cam>('intake');
    const [view, setView] = useState<MapView>('proposal');
    const [ro, setRo] = useState(100);
    const [usedRpm, setUsedRpm] = useState<number | null>(null);
    const [held, setHeld] = useState<StepRatio[]>([]);

    // The held steps, polled like RESULT does (the page does not re-render per sample).
    useEffect(() => {
        const h = setInterval(() => setHeld(cam.stepResults()), 1000);
        return () => clearInterval(h);
    }, [cam]);

    const s = loaded?.estimate ?? null;
    const checks = s && binary ? checkBaseV2(s, new Uint8Array(binary)) : null;
    const checkOk = checks !== null && checks.every(c => !c.outOfImage && c.axesMatch && c.differingBytes === 0);
    const compared = s ? compareTest(s, held) : [];
    const leanPct = (STOP_LIMITS.lambdaMax - 1) * 100;
    const rows = s ? s.results.rows.filter(r => r.ro === ro) : [];
    const roOptions = s ? [...new Set(s.results.rows.map(r => r.ro))].sort((a, b) => b - a) : [];
    const views: MapView[] = s?.compare ? ['proposal', 'car', 'compare'] : ['proposal', 'car'];
    const mapOf = (v: MapView): Map16 | null => (s ? (v === 'proposal' ? s.maps[mapCam].proposal : v === 'car' ? s.maps[mapCam].car : s.compare?.[mapCam] ?? null) : null);
    const compareOf = (v: MapView): Map16 | null => (s ? (v === 'proposal' ? s.maps[mapCam].car_on_proposal_axis : v === 'compare' ? s.maps[mapCam].car : null) : null);

    return (
        <section className="space-y-3 rounded bg-slate-900 p-3">
            <div className={`${LABEL} text-slate-500`}>{t.title}</div>
            {!s && <p className="text-[11px] leading-relaxed text-slate-500">{t.none}</p>}

            {s && loaded && (
                <div className="space-y-4">
                    <div className="space-y-1">
                        <div className="text-[12px] text-slate-200">{s.identity.title}</div>
                        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[11px]">
                            <span className="font-mono text-slate-400">v{loaded.version}</span>
                            {s.identity.session && <span className="text-slate-400">{t.from(s.identity.session.seq)}</span>}
                            <span className="text-slate-500">{t.made} <span className="font-mono text-slate-300">{s.identity.made}</span></span>
                            <span className="font-mono text-[10px] text-slate-600" title={loaded.sha256}>{loaded.sha256.slice(0, 12)}</span>
                        </div>
                    </div>

                    <div className="flex gap-2 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] leading-relaxed text-amber-200">
                        <Lock className="mt-0.5 h-3 w-3 shrink-0" />
                        <div className="space-y-1">
                            <div className="font-bold">{estimateMayWrite(s) ? t.mayWrite : t.noWrite}</div>
                            {s.not_writable_because && <div>{s.not_writable_because}</div>}
                        </div>
                    </div>

                    <div className="space-y-1 text-[11px]">
                        {!checks && <p className="text-slate-500">{t.noBin}</p>}
                        {checks && (
                            <p className={`flex items-center gap-1.5 ${checkOk ? 'text-emerald-400' : 'text-amber-400'}`}>
                                {checkOk ? <Check className="w-3 h-3" /> : <X className="w-3 h-3" />}{checkOk ? t.binSame : t.binDiff}
                            </p>
                        )}
                        {axisChanges(s) && (['intake', 'exhaust'] as const).filter(c => s.maps[c].axis_added.length || s.maps[c].axis_removed.length).map(c => (
                            <p key={c} className="text-amber-300">{t.axis(t.cam[c], s.maps[c].axis_removed, s.maps[c].axis_added)}</p>
                        ))}
                    </div>

                    <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-3">
                            <div className={`${LABEL} text-slate-500`}>{t.map(t.cam[mapCam])}</div>
                            {(['intake', 'exhaust'] as const).map(c => (
                                <label key={c} className="flex items-center gap-1 text-[11px] text-slate-400">
                                    <input type="radio" checked={mapCam === c} onChange={() => setMapCam(c)} />{t.cam[c]}
                                </label>
                            ))}
                            <span className="text-slate-700">|</span>
                            {views.map(v => (
                                <label key={v} className="flex items-center gap-1 text-[11px] text-slate-400" title={v === 'compare' ? s.compare?.label : undefined}>
                                    <input type="radio" checked={view === v} onChange={() => setView(v)} />{t.show[v]}
                                </label>
                            ))}
                        </div>
                        <MapGrid m={mapOf(view) ?? s.maps[mapCam].proposal} compare={compareOf(view)} added={view === 'proposal' ? s.maps[mapCam].axis_added : []} t={t} />
                        {compareOf(view) && <p className="text-[10px] text-slate-500"><span className="bg-amber-500/15 px-1 text-amber-300">00</span> {t.changed}</p>}
                    </div>

                    <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-3">
                            <div className={`${LABEL} text-slate-500`}>{t.results}</div>
                            <label className="flex items-center gap-1 text-[11px] text-slate-400">{t.row}
                                <select className="rounded bg-slate-800 px-1 font-mono text-slate-200" value={ro} onChange={e => setRo(Number(e.target.value))}>
                                    {roOptions.map(o => <option key={o} value={o}>{o === 100 ? t.wot : `${o} %`}</option>)}
                                </select>
                            </label>
                        </div>
                        <p className="text-[10px] leading-relaxed text-slate-500" title={s.results.meaning}>{t.resultsHelp(s.compare?.label ?? null)}</p>
                        <div className="overflow-x-auto">
                            <table className="text-[10px]">
                                <thead>
                                    <tr className="text-slate-500">
                                        <th className="pr-3 text-left font-normal">{t.setting}</th><th />
                                        {s.results.rpm.map(r => <th key={r} className="px-2 text-right font-normal font-mono">{r}</th>)}
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map(r => (r.compare_gain_pct ? ['base_pct', 'compare_gain_pct', 'proposal_gain_pct'] as const : ['base_pct', 'proposal_gain_pct'] as const).map(k => (
                                        <tr key={`${r.setting}${r.reverse_flow}${k}`} className={k === 'proposal_gain_pct' ? 'border-b border-slate-800' : ''}>
                                            <td className="pr-3 font-mono text-slate-400">{k === 'base_pct' ? `${r.setting} · ${r.reverse_flow.toFixed(1)}` : ''}</td>
                                            <td className="pr-2 text-slate-500">{k === 'base_pct' ? t.base : k === 'compare_gain_pct' ? t.decided : t.proposal}</td>
                                            {(r[k] ?? []).map((v, i) => (
                                                <td key={i} className={`px-2 text-right font-mono ${v === null ? 'text-slate-600' : k === 'proposal_gain_pct' ? (v >= 10 ? 'text-emerald-300' : v < 0 ? 'text-amber-300' : 'text-slate-200') : 'text-slate-400'}`}
                                                    title={k === 'proposal_gain_pct' ? `${r.proposal_angles[i][0]} / ${r.proposal_angles[i][1]}` : undefined}>
                                                    {v === null ? '—' : k === 'base_pct' ? v.toFixed(1) : fmtPct(v)}
                                                </td>
                                            ))}
                                        </tr>
                                    )))}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    <div className="space-y-2">
                        <div className={`${LABEL} text-slate-500`}>{t.test}</div>
                        <p className="text-[11px] leading-relaxed text-slate-400">{s.test.what}</p>
                        {s.test.cells.map(cell => {
                            const top = Math.max(...cell.steps.map(x => x.expected?.max_pct ?? -Infinity));
                            return (
                                <div key={`${cell.rpm}-${cell.cam}-${cell.ro}`} className="space-y-1.5 rounded border border-slate-800 p-2">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="font-mono text-[12px] text-slate-200">{cell.rpm.toLocaleString()} rpm · {t.cam[cell.cam]}</div>
                                        <button type="button" className={`${LABEL} rounded bg-slate-800 px-3 py-1.5 text-blue-400 hover:text-blue-300`}
                                            onClick={() => { onUsePlan(planFor(s, cell)); setUsedRpm(cell.rpm); }}>{t.use}</button>
                                    </div>
                                    {usedRpm === cell.rpm && <p className="text-[11px] text-emerald-400">{t.used}</p>}
                                    <p className="text-[11px] leading-relaxed text-slate-500">{cell.hold}</p>
                                    <table className="w-full text-[11px]">
                                        <thead>
                                            <tr className="text-left text-slate-500">
                                                <th className="font-normal">{t.cam[cell.cam]}</th><th className="font-normal">{t.role}</th>
                                                <th className="font-normal">{t.expected}</th><th className="font-normal">{t.measured}</th><th />
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {cell.steps.map((st, i) => {
                                                const c = st.role === 'test' ? compared.find(x => x.rpm === cell.rpm && x.cam === cell.cam && x.angle_display === st.angle_display) : undefined;
                                                return (
                                                    <tr key={i} className="text-slate-300">
                                                        <td className="font-mono">{st.angle_display}</td>
                                                        <td className="text-slate-500">{st.role === 'reference' ? t.reference : t.testStep}</td>
                                                        <td className="font-mono" title={st.expected?.how ?? st.not_computed_because}>
                                                            {st.expected ? `${fmtPct(st.expected.min_pct)} 〜 ${fmtPct(st.expected.max_pct)} %` : st.role === 'test' ? <span className="text-slate-500">{t.notComputed}</span> : ''}
                                                        </td>
                                                        <td className="font-mono">{c && c.meanPct !== null ? `${fmtPct(c.meanPct)} % (${c.runs.length} ${t.runs})` : ''}</td>
                                                        <td className={c?.verdict === 'inside' ? 'text-emerald-400' : c?.verdict === 'reversed' ? 'text-red-400' : 'text-slate-500'}>{c ? t.verdict[c.verdict] : ''}</td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                    {cell.steps.filter(x => x.expected).map((x, i) => (
                                        <p key={i} className="text-[10px] leading-relaxed text-slate-600">{t.cam[cell.cam]} {x.angle_display}: {x.expected!.how}</p>
                                    ))}
                                    {cell.steps.find(x => x.not_computed_because) && (
                                        <p className="text-[10px] text-slate-600">{cell.steps.find(x => x.not_computed_because)!.not_computed_because}</p>
                                    )}
                                    {top >= leanPct && <p className="text-[11px] leading-relaxed text-amber-400">{t.leanWarn(top, STOP_LIMITS.lambdaMax)}</p>}
                                </div>
                            );
                        })}
                    </div>

                    <details className="text-[11px] text-slate-400">
                        <summary className="cursor-pointer text-slate-500">{t.limits}</summary>
                        <ul className="mt-1 list-disc space-y-1 pl-4">{s.limits.map(l => <li key={l}>{l}</li>)}</ul>
                        <div className="mt-2 text-slate-500">{t.sources}</div>
                        <ul className="list-disc pl-4 font-mono text-[10px] text-slate-500">
                            {s.identity.sources.map(x => <li key={x.file}>{x.file} <span className="text-slate-600">{x.sha256.slice(0, 12)}</span></li>)}
                        </ul>
                    </details>
                </div>
            )}
        </section>
    );
}
