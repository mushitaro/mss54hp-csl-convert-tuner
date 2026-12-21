'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useDialogLang } from '@/hooks/useDialogLang';
import type { StepRatio } from '@/lib/vanos/stepResult';
import type { VanosEstimate } from '@/lib/vanos/estimate';
import { BETWEEN_WORDS, scoreSteps, summaryLine, VERDICT_WORDS, type ScoreRow } from '@/lib/vanos/score';

/**
 * RESULT — step 3 and the model's grade (Motion design §3.7 and §9; review answer 05).
 *
 * One calculation (lib/vanos/score) behind one line and one table: per cell and angles, the car's
 * improvement in air against each setting's estimate, the spread of the car's runs, and the
 * verdict in the design's order. The car's numbers here are step 1's held steps; the VE run after
 * the write is TUNER's own VE mode, and its corrected table against "before the test" is the same
 * comparison over the written cells.
 */

const LABEL = 'text-[10px] font-bold tracking-widest uppercase';

const TEXT = {
    en: {
        title: 'RESULT',
        what: 'The car\'s improvement in air against the simulation\'s, cell by cell. e = car − simulation, T = 2 × the spread of the car\'s runs. Too few runs → cannot tell → reversed → size differs → matched, the first that holds.',
        cell: 'Cell', angles: 'Angles °KW', car: 'Car %', runs: 'Runs', spread: 'u', est: 'Simulation %', verdict: 'Verdict',
        split: 'C2 and D2 disagree on the direction here: measure, do not write.',
        after: 'After the write, a VE run (VE mode) settles the written cells: its corrected kf_rf_soll against "before the test" is the car\'s ratio.',
    },
    ja: {
        title: 'RESULT',
        what: '空気の改善を、車とシミュレーションでセルごとに比べます。e ＝ 車 − シミュレーション、T ＝ 車の走行どうしのばらつきの 2 倍。サンプル不足 → 判定できない → 向きが逆 → 大きさが違う → 合った、の順に最初に当たったものです。',
        cell: 'セル', angles: '角度 °KW', car: '車 %', runs: '本数', spread: 'u', est: 'シミュレーション %', verdict: '分類',
        split: 'ここは C2 と D2 で向きが割れています。書かずに、測る点にします。',
        after: '書いたあとは、VE モードの走行で書いたセルを確かめます。補正後の kf_rf_soll ÷「試験の前」が車の比です。',
    },
} as const;

const fmt = (v: number | null, d = 1) => (v === null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}`);

/** `results`: the cam test's step results as the simulation is compared with them (useVanosTabs
 *  stepsVsSim — against the table before a write, when the simulation was computed on it). */
export default function VanosResult({ results, estimate }: { results: () => StepRatio[]; estimate: Pick<VanosEstimate, 'fill'> | null }) {
    const lang = useDialogLang();
    const ja = lang === 'ja';
    const t = TEXT[ja ? 'ja' : 'en'];
    const [rows, setRows] = useState<ScoreRow[]>([]);
    const poll = useRef({ results, estimate });
    useEffect(() => { poll.current = { results, estimate }; });
    useEffect(() => {
        const id = setInterval(() => setRows(scoreSteps(poll.current.estimate, poll.current.results())), 1000);
        return () => clearInterval(id);
    }, []);

    return (
        <section className="space-y-2 rounded bg-slate-900 p-3">
            <div className={`${LABEL} text-slate-500`}>3. {t.title}</div>
            <p className="text-[11px] leading-relaxed text-slate-400">{t.what}</p>
            <p className="text-[11px] text-slate-200">{summaryLine(rows)}</p>
            {rows.length > 0 && (
                <table className="w-full text-[11px]">
                    <thead>
                        <tr className="text-left text-slate-500">
                            <th className="font-normal">{t.cell}</th><th className="font-normal">{t.angles}</th>
                            <th className="font-normal">{t.car}</th><th className="font-normal">{t.runs}</th><th className="font-normal">{t.spread}</th>
                            <th className="font-normal">{t.est}</th><th className="font-normal">{t.verdict}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map(r => (
                            <tr key={`${r.rpm}:${r.ro}:${r.intake}:${r.exhaust}`} className="align-top text-slate-300">
                                <td className="font-mono">{r.rpm} × {r.ro}</td>
                                <td className="font-mono">{r.intake ?? '—'} / {r.exhaust ?? '—'}</td>
                                <td className="font-mono">{fmt(r.runs.length ? r.runs.reduce((a, b) => a + b, 0) / r.runs.length : null)}</td>
                                <td className="font-mono">{r.runs.length}</td>
                                <td className="font-mono">{r.models[0]?.grade.u === null || !r.models.length ? '—' : r.models[0].grade.u!.toFixed(1)}</td>
                                <td className="font-mono">{r.models.length ? r.models.map(m => `${m.name} ${fmt(m.estimatePct, 2)}`).join('  ') : <span className="text-slate-500">{r.missing}</span>}</td>
                                <td>{r.split ? <span className="text-amber-400">{t.split}</span>
                                    : r.between ? BETWEEN_WORDS[ja ? 'ja' : 'en']
                                    : r.models.map(m => `${m.name} ${VERDICT_WORDS[m.grade.verdict][ja ? 'ja' : 'en']}`).join(' / ')}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
            <p className="text-[11px] text-slate-500">{t.after}</p>
        </section>
    );
}
