'use client';

import React, { useState } from 'react';
import { MapEditor } from '@/components/MapEditor';
import { MapVisualizer } from '@/components/MapVisualizer';
import { useDialogLang } from '@/hooks/useDialogLang';
import type { VanosTabs } from '@/hooks/useVanosTabs';
import { cellChanges, changeOf, simOrBase, type Layer, type SimView, type ViewData } from '@/lib/vanos/simLayers';
import type { SessionEstimate } from '@/lib/vanos/notebookEstimate';
import { BadEstimates, NoBinNotice, Segments, SimSourceLine } from './shared';

/**
 * SIMULATION MAP — the first of the three VANOS tabs (owner, 2026-12-19): intake, exhaust, overlap
 * and VE, each as BASE (the car's BIN), SIMULATION (the PC's calculation) or the CHANGE between them,
 * on the grid the VE tabs use, with the surface in GRAPH following the same choice.
 *
 * Look only. Nothing here writes: the write's plan is made on DIFFERENCE, after the field test has
 * said whether the car agrees with the simulation.
 */

const TEXT = {
    en: {
        layers: 'Map', views: 'Table', settings: 'Calculation setting',
        layer: { intake: 'INTAKE', exhaust: 'EXHAUST', overlap: 'OVERLAP', ve: 'VE' } as Record<Layer, string>,
        name: { intake: 'Intake', exhaust: 'Exhaust', overlap: 'Overlap', ve: 'VE' } as Record<Layer, string>,
        view: { base: 'BASE', sim: 'SIMULATION', change: 'CHANGE' } as Record<SimView, string>,
        cells: (n: number) => `${n} cells change`,
        noteCamBase: (n: string) => `${n} VANOS map from the car's BIN, 16 × 16. Angles as the map editor shows them (intake 70 + live, exhaust 128 − live).`,
        noteCamSim: (n: string) => `${n} map on the simulation's breakpoints. BASE beside it is the car's map read on these breakpoints the way the DME interpolates it.`,
        noteOverlap: '260 − intake − exhaust (shown angles): how long both valves are open. Both maps read the DME\'s way, on kf_rf_soll\'s grid.',
        noteVeBase: 'kf_rf_soll from the car\'s BIN, 20 × 24.',
        noteVeSim: (n: number) => `kf_rf_soll with only the ${n} cells the simulation computed replaced (table × (1 + gain)); every other cell is BASE. D2 and C2 are calculation settings.`,
        added: 'added', removed: 'removed',
        sel: 'CELL',
        base: 'BASE', simv: 'SIMULATION', change: 'change', same: 'no change', notComputed: 'not computed — BASE is kept',
        baseOnAxis: 'BASE (the car\'s map on this axis)',
        limits: 'What the calculation does not cover',
    },
    ja: {
        layers: 'マップ', views: '表', settings: '計算の設定',
        layer: { intake: 'INTAKE', exhaust: 'EXHAUST', overlap: 'OVERLAP', ve: 'VE' } as Record<Layer, string>,
        name: { intake: '吸気', exhaust: '排気', overlap: 'オーバーラップ', ve: 'VE' } as Record<Layer, string>,
        view: { base: 'BASE', sim: 'SIMULATION', change: 'CHANGE' } as Record<SimView, string>,
        cells: (n: number) => `変わるセル ${n}`,
        noteCamBase: (n: string) => `${n}の VANOS マップ（車の BIN、16 × 16）。角度は表示値（吸気 70 + 実際の角度、排気 128 − 実際の角度）。`,
        noteCamSim: (n: string) => `${n}のマップを、シミュレーションの軸で描く。比べる BASE は、車のマップをこの軸の上で DME の読み方で読んだ値。`,
        noteOverlap: '260 − 吸気 − 排気（表示値）。両方の弁が開いている長さ。二つのマップを DME の読み方で読み、kf_rf_soll と同じ格子に置いた。',
        noteVeBase: '車の BIN の kf_rf_soll（20 × 24）。',
        noteVeSim: (n: number) => `いまの kf_rf_soll に、シミュレーションが計算した ${n} セルだけを当てた（表 ×（1 + 増え方））。ほかは BASE のまま。D2・C2 は計算の設定。`,
        added: '足す', removed: '外す',
        sel: 'CELL',
        base: 'BASE', simv: 'シミュレーション', change: '変化', same: '変わらない', notComputed: '計算していない — BASE のまま',
        baseOnAxis: 'BASE（車のマップをこの軸の上で）',
        limits: 'この計算では分からないこと',
    },
} as const;

const LAYER_IDS: readonly Layer[] = ['intake', 'exhaust', 'overlap', 've'];
const VIEW_IDS: readonly SimView[] = ['base', 'sim', 'change'];

/** How a value of each layer is written: whole degrees for the maps, tenths for overlap, RF for VE. */
export const fmtValue = (layer: Layer) => (v: number) => (layer === 've' ? v.toFixed(3) : layer === 'overlap' ? v.toFixed(1) : String(Math.round(v)));
const unitOf = (layer: Layer) => (layer === 've' ? '' : '°');
const fmtChange = (layer: Layer, d: number) => `${d > 0 ? '+' : ''}${d.toFixed(1)}${layer === 've' ? ' %' : '°'}`;
const rpm = (v: number) => v.toLocaleString('en-US');

interface Props {
    tabs: VanosTabs;
    estimates: readonly SessionEstimate[];
    hasBinary: boolean;
    onRead: (() => void) | null;
    zoom: number;
}

export default function VanosSimMap({ tabs, estimates, hasBinary, onRead, zoom }: Props) {
    const lang = useDialogLang();
    const t = TEXT[lang];
    const { map, setMap, mapView, view, sim, matches, settings, setting } = tabs;
    const [inset, setInset] = useState(0);
    // Stable, so the memoised grid is not redrawn by every render of the page around it.
    const tint = React.useCallback((r: number, c: number) => (mapView && cellChanges(mapView.grid, r, c) ? 'text-sky-200 font-bold' : undefined), [mapView]);
    const pick = React.useCallback((row: number, col: number) => setMap(m => {
        const cur = m.sel[m.layer];
        return { ...m, sel: { ...m.sel, [m.layer]: cur && cur.row === row && cur.col === col ? null : { row, col } } };
    }), [setMap]);

    if (!hasBinary || !mapView) {
        return <div className="h-full w-full overflow-y-auto"><NoBinNotice onRead={onRead} /><BadEstimates list={estimates} /></div>;
    }

    const layer = map.layer;
    const g = mapView.grid;
    const sel = map.sel[layer];
    const name = t.name[layer];
    const cam = layer === 'intake' || layer === 'exhaust';
    const note = cam
        ? (view === 'base' ? t.noteCamBase(name) : t.noteCamSim(name))
        : layer === 'overlap' ? t.noteOverlap
            : view === 'base' ? t.noteVeBase : t.noteVeSim(mapView.changed);

    return (
        <div className="h-full w-full flex flex-col">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-800 bg-slate-900/50 px-3 py-2">
                <Segments label={t.layers} value={layer} onChange={l => setMap({ ...map, layer: l })}
                    items={LAYER_IDS.map(id => ({ id, label: t.layer[id] }))} />
                <Segments label={t.views} value={view} onChange={v => setMap({ ...map, view: v })}
                    items={VIEW_IDS.map(id => ({ id, label: t.view[id], disabled: id !== 'base' && !sim }))} />
                {layer === 've' && view !== 'base' && settings.length > 1 && (
                    <Segments label={t.settings} value={setting} onChange={s => setMap({ ...map, setting: s })} mono
                        items={settings.map(id => ({ id, label: id }))} />
                )}
                <span className="ml-auto font-mono text-[10px] text-slate-400">
                    {view === 'base' ? `${g.x.length} × ${g.y.length}` : t.cells(mapView.changed)}
                </span>
            </div>
            <div className="space-y-1 px-3 py-1.5 text-[10px] leading-relaxed [@media(max-height:560px)]:py-1">
                {/* On a short screen the grid needs the height: the explanation is the desk's and the
                    phone's, the axis that moves stays on the source line. */}
                <div className="text-slate-400 [@media(max-height:560px)]:hidden">
                    {note}
                    {cam && view !== 'base' && g.added.map(r => <span key={`a${r}`} className="ml-2 font-mono text-sky-300">+{rpm(r)} rpm</span>)}
                    {cam && view !== 'base' && tabs.tables?.[layer].baseOnly.removed.map(r => <span key={`r${r}`} className="ml-2 font-mono text-slate-500 line-through">{rpm(r)} rpm</span>)}
                </div>
                <div className="flex flex-wrap items-baseline gap-x-2 text-[10px]">
                    <SimSourceLine sim={sim} matches={matches} elsewhere={tabs.elsewhere} earlier={tabs.earlier} />
                    {cam && view !== 'base' && g.added.map(r => <span key={`sa${r}`} className="hidden font-mono text-sky-300 [@media(max-height:560px)]:inline">+{rpm(r)}</span>)}
                    {cam && view !== 'base' && tabs.tables?.[layer].baseOnly.removed.map(r => <span key={`sr${r}`} className="hidden font-mono text-slate-500 line-through [@media(max-height:560px)]:inline">{rpm(r)}</span>)}
                </div>
                {sim && sim.estimate.limits.length > 0 && (
                    <details className="text-slate-500 [@media(max-height:560px)]:hidden">
                        <summary className="cursor-pointer max-[899px]:py-3">{t.limits}</summary>
                        <ul className="mt-1 list-disc space-y-1 pl-4">{sim.estimate.limits.map(l => <li key={l}>{l}</li>)}</ul>
                    </details>
                )}
            </div>
            <BadEstimates list={estimates} />
            <div className="relative min-h-0 flex-1">
                <MapEditor
                    mapData={mapView.map}
                    diffData={mapView.diff ?? undefined}
                    diffUnit={layer === 've' ? '%' : '°'}
                    mutedCells={mapView.muted ?? undefined}
                    blankCells={mapView.blank ?? undefined}
                    cellTint={view === 'sim' && g.sim ? tint : undefined}
                    zoom={zoom}
                    valueLabel={layer === 've' ? 'RF' : `${t.layer[layer]} °`}
                    valueFormat={fmtValue(layer)}
                    onCellSelect={pick}
                    selected={sel}
                    bottomInset={inset}
                />
                <CellReadout view={view} data={mapView} layer={layer} sel={sel} t={t} onHeight={setInset} />
            </div>
        </div>
    );
}

function CellReadout({ view, data, layer, sel, t, onHeight }: {
    view: SimView; data: ViewData; layer: Layer; sel: { row: number; col: number } | null;
    t: (typeof TEXT)['en'] | (typeof TEXT)['ja']; onHeight: (px: number) => void;
}) {
    const box = React.useRef<HTMLDivElement | null>(null);
    React.useEffect(() => {
        const el = box.current;
        if (!el) { onHeight(0); return; }
        const ro = new ResizeObserver(() => onHeight(el.getBoundingClientRect().height));
        ro.observe(el);
        onHeight(el.getBoundingClientRect().height);
        return () => { ro.disconnect(); onHeight(0); };
    }, [sel, view, layer, onHeight]);
    const g = data.grid;
    if (!sel || sel.row >= g.y.length || sel.col >= g.x.length) return null;
    const f = fmtValue(layer), u = unitOf(layer);
    const base = g.base[sel.row][sel.col];
    const d = changeOf(g, sel.row, sel.col);
    const computed = g.sim !== null && (layer !== 've' || d !== null);
    return (
        /* Over the foot of the grid, like the VE tab's cell readout: a row that appeared would push
           the grid up and take the cell out from under the finger that tapped it. */
        <div ref={box} className="pointer-events-none absolute inset-x-0 bottom-0 z-20 border-t border-slate-700 bg-slate-900/95 px-3 py-1.5 text-[10px] leading-tight">
            <div className="flex flex-wrap items-baseline gap-x-3 font-mono">
                <span className="text-slate-500">{rpm(g.x[sel.col])} rpm · RO {g.y[sel.row].toFixed(2)} %</span>
                {view === 'base' || !g.sim ? (
                    <span className="text-slate-200">{t.base} {f(base)}{u}</span>
                ) : !computed ? (
                    <span className="text-slate-400">{t.base} {f(base)}{u} · {t.notComputed}</span>
                ) : (
                    <>
                        <span className="text-slate-400">{layer === 've' ? t.base : t.baseOnAxis} {f(base)}{u}</span>
                        <span className="text-sky-200">{t.simv} {f(simOrBase(g, sel.row, sel.col))}{u}</span>
                        <span className={d === null || Math.abs(d) < 0.05 ? 'text-slate-500' : d > 0 ? 'text-red-300' : 'text-blue-300'}>
                            {t.change} {d === null || Math.abs(d) < 0.05 ? t.same : fmtChange(layer, d)}
                        </span>
                    </>
                )}
            </div>
        </div>
    );
}

/** GRAPH for SIMULATION MAP: the same table as the grid, as a surface. */
export function VanosSimMapGraph({ tabs }: { tabs: VanosTabs }) {
    const lang = useDialogLang();
    const t = TEXT[lang];
    const { mapView, map, view } = tabs;
    if (!mapView) return null;
    const layer = map.layer;
    const z = view === 'change' ? (layer === 've' ? 'Δ %' : 'Δ °') : layer === 've' ? 'RF' : `${t.layer[layer]} °`;
    return <MapVisualizer mapData={mapView.map} title="" zAxisLabel={z} scale={view === 'change' ? 'deviation' : 'magnitude'} deviationMidpoint={0} />;
}
