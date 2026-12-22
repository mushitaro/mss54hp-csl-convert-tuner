'use client';

import React from 'react';
import { Lock } from 'lucide-react';
import { MapEditor } from '@/components/MapEditor';
import { MapVisualizer } from '@/components/MapVisualizer';
import { useDialogLang } from '@/hooks/useDialogLang';
import type { CamTest } from '@/hooks/useCamTest';
import type { VanosChange as Change } from '@/hooks/useVanosChange';
import type { VanosTabs } from '@/hooks/useVanosTabs';
import type { CheckResult } from '@/lib/vanos/change';
import type { VanosRunInput } from '@/lib/vanos/baseline';
import { estimateMayWrite } from '@/lib/vanos/estimateV2';
import type { SessionEstimate } from '@/lib/vanos/notebookEstimate';
import { lookup, type DiffPair, type Layer } from '@/lib/vanos/simLayers';
import VanosChange from '@/components/VanosChange';
import VanosResult from '@/components/VanosResult';
import { BadEstimates, LABEL, NoBinNotice, Segments, SimSourceLine, useBoxSize } from './shared';
import { fmtValue } from './VanosSimMap';

/**
 * DIFFERENCE — the third VANOS tab (owner, 2026-12-19: "ベースとシミュレーションと実際の差をみれる
 * ように"). Two of BASE, SIMULATION and ACTUAL at a time, on the same four layers SIMULATION MAP has.
 *
 * ACTUAL is what the car did in the field test: the cam angle it held and the air the λ integrator
 * gave back (lib/vanos/simLayers.ts actualPoints). Only the test cells have one, and an empty cell is
 * drawn as a dot, never as 0. A test cell whose rpm is not one of the grid's breakpoints (3,500 and
 * 3,700 rpm on kf_rf_soll) appears as a point on the ROW chart in GRAPH instead.
 *
 * Under the grid sit RESULT (the grade of the held steps) and CHANGE (the plan the WRITE row
 * carries): the write is decided here, after the comparison, never on SIMULATION MAP.
 */

const TEXT = {
    en: {
        layers: 'Map', pairs: 'Compare',
        layer: { intake: 'INTAKE', exhaust: 'EXHAUST', overlap: 'OVERLAP', ve: 'VE' } as Record<Layer, string>,
        name: { intake: 'Intake', exhaust: 'Exhaust', overlap: 'Overlap', ve: 'VE' } as Record<Layer, string>,
        pair: { simBase: 'SIMULATION − BASE', actualBase: 'ACTUAL − BASE', actualSim: 'ACTUAL − SIMULATION' } as Record<DiffPair, string>,
        filled: (n: number) => `${n} cells differ`,
        noteSim: (l: Layer) => (l === 've' ? 'Only the cells the simulation computed differ; the rest are BASE.' : l === 'overlap' ? '260 − intake − exhaust, on kf_rf_soll\'s grid.' : 'On the simulation\'s breakpoints, against the car\'s map read on them the DME\'s way.'),
        noteActual: 'ACTUAL is the field test gathered on this grid: the cam angle held, and the air the λ integrator gave back at the step nearest the simulation\'s angle.',
        noActualTitle: 'NO ACTUAL YET',
        noActual: 'ACTUAL is empty until the field test has been driven.',
        noActualHow: (cells: string) => `Drive FIELD TEST: the held steps fill the test cells (${cells}). A cell on this grid shows the number; one between breakpoints is a point on the ROW chart under the surface.`,
        row: 'ROW', base: 'BASE', sim: 'SIMULATION', actual: 'ACTUAL',
        mayWrite: 'The simulation file says it may be written; it still goes through CHANGE below like any plan.',
        noWrite: (v: number) => `What the simulation file (version ${v}) says of writing it:`,
    },
    ja: {
        layers: 'マップ', pairs: '比べる二つ',
        layer: { intake: 'INTAKE', exhaust: 'EXHAUST', overlap: 'OVERLAP', ve: 'VE' } as Record<Layer, string>,
        name: { intake: '吸気', exhaust: '排気', overlap: 'オーバーラップ', ve: 'VE' } as Record<Layer, string>,
        pair: { simBase: 'SIMULATION − BASE', actualBase: 'ACTUAL − BASE', actualSim: 'ACTUAL − SIMULATION' } as Record<DiffPair, string>,
        filled: (n: number) => `差のあるセル ${n}`,
        noteSim: (l: Layer) => (l === 've' ? 'VE は、シミュレーションが計算したセルだけに差が出る（ほかは BASE のまま）。' : l === 'overlap' ? 'オーバーラップ＝260 − 吸気 − 排気。kf_rf_soll と同じ格子。' : 'シミュレーションの軸の上で、車のマップを DME の読み方で読んだ値と比べる。'),
        noteActual: '実際（ACTUAL）は、実証テストの記録をこの格子に集めた値。試したカムの角度と、λ 積分器から計算した空気量（シミュレーションの角度にいちばん近いステップ）。',
        noActualTitle: 'NO ACTUAL YET',
        noActual: '実際（ACTUAL）は、まだ走っていないので空です。',
        noActualHow: (cells: string) => `FIELD TEST を走ると、比べ終えたステップが試験のセル（${cells}）に入ります。この格子の列にあるセルは数字で、列の間のものは立体グラフの下の ROW の線の上に点で出ます。`,
        row: 'ROW', base: 'BASE', sim: 'シミュレーション', actual: '実際',
        mayWrite: 'シミュレーションのファイルでは、書ける案になっています。書くのは下の CHANGE を通るときだけです。',
        noWrite: (v: number) => `シミュレーションのファイル（第 ${v} 版）にある、書き込みについての注意：`,
    },
} as const;

const LAYER_IDS: readonly Layer[] = ['intake', 'exhaust', 'overlap', 've'];
const PAIR_IDS: readonly DiffPair[] = ['simBase', 'actualBase', 'actualSim'];
const rpmS = (v: number) => Math.round(v).toLocaleString('en-US');

interface Props {
    tabs: VanosTabs;
    estimates: readonly SessionEstimate[];
    hasBinary: boolean;
    onRead: (() => void) | null;
    zoom: number;
    camTest: CamTest;
    vanosChange: Change;
    vanosDryCheck: () => CheckResult | null;
    vanosLock: string | null;
    /** The open session and its runs: CHANGE reads λ at the points the last write named (D12). */
    sessionId: string | null;
    loadRuns: (() => Promise<VanosRunInput[]>) | null;
}

export default function VanosDifference({ tabs, estimates, hasBinary, onRead, zoom, camTest, vanosChange, vanosDryCheck, vanosLock, sessionId, loadRuns }: Props) {
    const t = TEXT[useDialogLang()];
    const { diff, setDiff, diffView, sim } = tabs;
    const pick = React.useCallback((row: number, col: number) => setDiff(d => {
        const cur = d.sel[d.layer];
        return { ...d, sel: { ...d.sel, [d.layer]: cur && cur.row === row && cur.col === col ? null : { row, col } } };
    }), [setDiff]);

    if (!hasBinary || !diffView) return <div className="h-full w-full overflow-y-auto"><NoBinNotice onRead={onRead} /></div>;

    const layer = diff.layer;
    const noActual = diff.pair !== 'simBase' && tabs.actual.length === 0;
    // The cells offered today (a file with generated cells has too many to name), without repeats.
    const testCells = [...new Set(tabs.listed.map(o => `${rpmS(o.cell.rpm)}・RO ${o.cell.ro}`))].slice(0, 8).join('、');
    const est = sim?.estimate ?? null;

    return (
        <div className="h-full w-full overflow-y-auto">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-800 bg-slate-900/50 px-3 py-2">
                <Segments label={t.layers} value={layer} onChange={l => setDiff(d => ({ ...d, layer: l }))} items={LAYER_IDS.map(id => ({ id, label: t.layer[id] }))} />
                <Segments label={t.pairs} value={diff.pair} onChange={p => setDiff(d => ({ ...d, pair: p }))}
                    items={PAIR_IDS.map(id => ({ id, label: t.pair[id], disabled: !sim }))} />
                <span className="ml-auto font-mono text-[10px] text-slate-400">{t.filled(diffView.filled)}</span>
            </div>
            <div className="space-y-1 px-3 py-1.5 text-[10px] leading-relaxed [@media(max-height:560px)]:py-1">
                <div className="text-slate-400 [@media(max-height:560px)]:hidden">{diff.pair === 'simBase' ? t.noteSim(layer) : t.noteActual}</div>
                <div><SimSourceLine sim={sim} matches={tabs.matches} elsewhere={tabs.elsewhere} earlier={tabs.earlier} /></div>
            </div>
            <BadEstimates list={estimates} />
            {/* A stated height rather than flex-1: RESULT and CHANGE follow it in the same scroll, and
                the grid keeps its own scroll so its axes stay stuck while it is read. */}
            <div className="relative h-[min(62svh,560px)] min-h-[220px]">
                <MapEditor
                    mapData={diffView.map}
                    diffData={diffView.map.data}
                    diffUnit={layer === 've' ? '%' : '°'}
                    blankCells={diffView.blank}
                    zoom={zoom}
                    valueLabel={`Δ ${t.layer[layer]}`}
                    onCellSelect={pick}
                    selected={diff.sel[layer]}
                />
                {noActual && (
                    <div className="pointer-events-none absolute left-1/2 top-[40%] z-20 w-[min(470px,calc(100%-32px))] -translate-x-1/2 -translate-y-1/2 space-y-2 rounded-lg border border-dashed border-slate-600 bg-slate-950/90 px-5 py-4">
                        <div className={`${LABEL} font-mono text-slate-400`}>{t.noActualTitle}</div>
                        <p className="text-[13px] leading-snug text-slate-200">{t.noActual}</p>
                        <p className="text-[11px] leading-relaxed text-slate-400">{t.noActualHow(testCells)}</p>
                    </div>
                )}
            </div>
            <div className="space-y-5 p-3 text-slate-300">
                {est && (
                    <div className="flex gap-2 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] leading-relaxed text-amber-200">
                        <Lock className="mt-0.5 h-3 w-3 shrink-0" />
                        <div className="space-y-1">
                            <div className="font-bold">{estimateMayWrite(est) ? t.mayWrite : t.noWrite(est.identity.version)}</div>
                            {est.not_writable_because && <div>{est.not_writable_because}</div>}
                        </div>
                    </div>
                )}
                <VanosResult results={tabs.stepsVsSim} estimate={tabs.testFill} />
                <VanosChange change={vanosChange} cam={camTest} dryCheck={vanosDryCheck} lockReason={vanosLock} sessionId={sessionId} loadRuns={loadRuns}
                    sim={() => (tabs.testFill ? { fill: tabs.testFill, steps: tabs.stepsVsSim() } : null)} />
            </div>
        </div>
    );
}

/** GRAPH for DIFFERENCE: the difference as a surface, and the selected row as BASE, SIMULATION, ACTUAL. */
export function VanosDifferenceGraph({ tabs }: { tabs: VanosTabs }) {
    const t = TEXT[useDialogLang()];
    const { diffView, diff } = tabs;
    if (!diffView) return null;
    const layer = diff.layer;
    return (
        /* Stacked where there is height; side by side on a short screen (a head unit, a phone held
           sideways), where stacking left the surface a 100px strip (measured at 683×400). */
        <div className="flex h-full w-full flex-col [@media(max-height:560px)]:flex-row [@media(max-height:560px)]:items-center">
            <div className="relative min-h-[120px] flex-1 [@media(max-height:560px)]:h-full">
                <MapVisualizer mapData={diffView.map} title="" zAxisLabel={layer === 've' ? 'Δ %' : 'Δ °'} scale="deviation" deviationMidpoint={0} />
            </div>
            <RowChart tabs={tabs} t={t} />
        </div>
    );
}

function RowChart({ tabs, t }: { tabs: VanosTabs; t: (typeof TEXT)['en'] | (typeof TEXT)['ja'] }) {
    const [ref, { w }] = useBoxSize<HTMLDivElement>();
    const { diffView, diff, actual, sim } = tabs;
    if (!diffView) return null;
    const g = diffView.grid, layer = diff.layer;
    const sel = diff.sel[layer];
    const ri = sel?.row ?? g.y.length - 1;
    const rowB = g.base[ri], rowS = diffView.sim[ri];
    const nearest = (axis: readonly number[], v: number) => axis.reduce((b, a, k) => (Math.abs(a - v) < Math.abs(axis[b] - v) ? k : b), 0);
    const interp = (row: readonly number[], r: number) => {
        let j = 0;
        while (j < g.x.length - 2 && g.x[j + 1] < r) j++;
        const f = Math.max(0, Math.min(1, (r - g.x[j]) / (g.x[j + 1] - g.x[j])));
        return row[j] + (row[j + 1] - row[j]) * f;
    };
    const est = sim?.estimate ?? null;
    // ACTUAL on this row: every test cell whose RO lands on it, at its own rpm (between breakpoints too).
    const pts = actual.filter(p => nearest(g.y, p.ro) === ri).map(p => {
        let v: number | null = null;
        if (layer === 've') v = interp(rowB, p.rpm) * (1 + p.airPct / 100);
        else if (layer === p.cam) v = p.angle;
        else if (layer === 'overlap' && est) {
            const i = p.cam === 'intake' ? p.angle : lookup(est.maps.intake.car, p.rpm, p.ro);
            const e = p.cam === 'exhaust' ? p.angle : lookup(est.maps.exhaust.car, p.rpm, p.ro);
            v = 260 - i - e;
        } else v = interp(rowB, p.rpm);
        return { rpm: p.rpm, v };
    }).filter(p => p.v !== null) as { rpm: number; v: number }[];
    const pending = (est?.test.cells ?? []).filter(c => nearest(g.y, c.ro) === ri && !pts.some(p => p.rpm === c.rpm)).map(c => ({ rpm: c.rpm, v: interp(rowS, c.rpm) }));
    const W = Math.floor(w) - 24, H = 150;
    const all = [...rowB, ...rowS, ...pts.map(p => p.v)];
    const lo = Math.min(...all), hi = Math.max(...all), pad = Math.max(layer === 've' ? 0.01 : 1, (hi - lo) * 0.12);
    const yL = lo - pad, yH = hi + pad;
    const xa = g.x[0], xb = g.x[g.x.length - 1];
    const sx = (r: number) => 44 + (W - 50) * (r - xa) / (xb - xa), sy = (v: number) => 8 + (H - 30) * (yH - v) / (yH - yL);
    const line = (row: readonly number[]) => 'M' + row.map((v, j) => `${sx(g.x[j]).toFixed(1)} ${sy(v).toFixed(1)}`).join(' L');
    const f = fmtValue(layer);
    return (
        <div ref={ref} className="shrink-0 px-3 pb-2 [@media(max-height:560px)]:w-1/2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-[10px]">
                <span className={`${LABEL} text-slate-500`}>{t.row} · RO {g.y[ri].toFixed(1)}</span>
                <span className="flex gap-3">
                    <span className="text-slate-400">— {t.base}</span>
                    <span className="text-sky-400">— {t.sim}</span>
                    <span className="text-violet-300">● {t.actual}</span>
                </span>
            </div>
            {W > 160 && (
                <svg role="img" aria-label={`${t.row} RO ${g.y[ri].toFixed(1)}`} width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
                    {[0, 1, 2, 3].map(k => {
                        const v = yL + (yH - yL) * (k + 0.5) / 4;
                        return (
                            <g key={k}>
                                <line x1="44" y1={sy(v)} x2={W - 6} y2={sy(v)} stroke="#17171C" />
                                <text x="38" y={sy(v) + 4} fill="#9A9AA8" fontSize="10" textAnchor="end" fontFamily="JetBrains Mono, monospace">{f(v)}</text>
                            </g>
                        );
                    })}
                    {sel && <line x1={sx(g.x[sel.col])} y1="6" x2={sx(g.x[sel.col])} y2={H - 22} stroke="#4C4C58" strokeDasharray="2 3" />}
                    <path d={line(rowB)} fill="none" stroke="#9A9AA8" strokeWidth="1.5" />
                    {sim && <path d={line(rowS)} fill="none" stroke="#26AEE4" strokeWidth="2" />}
                    {pending.map(p => <circle key={`p${p.rpm}`} cx={sx(p.rpm)} cy={sy(p.v)} r="5" fill="none" stroke="#B9A6EE" strokeWidth="1.5" strokeDasharray="2 2" />)}
                    {pts.map(p => <circle key={`a${p.rpm}`} cx={sx(p.rpm)} cy={sy(p.v)} r="5" fill="#B9A6EE" />)}
                    {/* Every 1,000 rpm, or every 2,000 where 1,000 would run the labels together. */}
                    {[1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000].filter(r => r >= xa && r <= xb && (sx(2000) - sx(1000) >= 46 || r % 2000 === 0)).map(r => (
                        <text key={r} x={sx(r)} y={H - 6} fill="#70707E" fontSize="10" textAnchor="middle" fontFamily="JetBrains Mono, monospace">{rpmS(r)}</text>
                    ))}
                </svg>
            )}
        </div>
    );
}
