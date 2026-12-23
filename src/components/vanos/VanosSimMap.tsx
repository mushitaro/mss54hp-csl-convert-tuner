'use client';

import React, { useState } from 'react';
import { Info } from 'lucide-react';
import { MapEditor } from '@/components/MapEditor';
import { MapVisualizer } from '@/components/MapVisualizer';
import { useDialogLang } from '@/hooks/useDialogLang';
import type { VanosTabs } from '@/hooks/useVanosTabs';
import { cellChanges, changeOf, simOrBase, type Layer, type SimView, type ViewData } from '@/lib/vanos/simLayers';
import type { SessionEstimate } from '@/lib/vanos/notebookEstimate';
import { Choices, Heading, Pane, Title } from './fieldTestParts';
import { FIELD_TEST_TEXT } from './fieldTestText';
import { BadEstimates } from './shared';

/**
 * SIMULATION MAP — the first of the three VANOS tabs (owner, 2026-12-19): intake, exhaust, overlap
 * and ALPHA-N, each as the car has it now, as the PC simulated it, or the change between the two,
 * on the grid the VE tabs use, with the surface in GRAPH following the same choice.
 *
 * Look only. Nothing here writes: the write's plan is made on DIFFERENCE, after the field test has
 * said whether the car agrees with the simulation.
 */

const TEXT = {
    en: {
        layers: 'Map', views: 'Values', settings: 'Setting of the simulation',
        layer: { intake: 'Intake', exhaust: 'Exhaust', overlap: 'Overlap', ve: 'ALPHA-N' } as Record<Layer, string>,
        view: { base: 'Car now', sim: 'Simulation', change: 'Change' } as Record<SimView, string>,
        titleBase: 'What the car has now',
        titleSim: (version: number, n: number) => (n ? `Version ${version} changes ${n} cells` : `Version ${version} changes nothing here`),
        elsewhere: 'The simulation in this session is of another BIN, so it is not used.',
        differs: 'The car\'s VANOS map has changed since this was simulated. Run the simulation again on the PC at home.',
        earlier: 'Simulated on the maps before the last write.',
        about: 'About this simulation',
        axis: (add: string, drop: string) => `The engine speed columns change: ${[add && `${add} rpm is added`, drop && `${drop} rpm is removed`].filter(Boolean).join(', ')}.`,
        base: 'car now', simv: 'simulation', same: 'no change', notComputed: 'not simulated',
    },
    ja: {
        layers: 'マップ', views: '表示する値', settings: 'シミュレーションの設定',
        layer: { intake: '吸気', exhaust: '排気', overlap: 'オーバーラップ', ve: 'ALPHA-N' } as Record<Layer, string>,
        view: { base: '現在値', sim: 'シミュレーション', change: '変更量' } as Record<SimView, string>,
        titleBase: '車の現在の値',
        titleSim: (version: number, n: number) => (n ? `第 ${version} 版で、${n} セルを変更` : `第 ${version} 版では、変更なし`),
        elsewhere: 'このセッションにあるのは、別の BIN のシミュレーションです。使いません。',
        differs: 'シミュレーションをした後に、車の VANOS マップが変わっています。家の PC で、シミュレーションをやり直します。',
        earlier: '前回の書き込みの前のマップで、シミュレーションをしたものです。',
        about: 'このシミュレーションについて',
        axis: (add: string, drop: string) => `回転数の列を変更します。${[add && `${add} rpm を加えます。`, drop && `${drop} rpm をなくします。`].filter(Boolean).join('')}`,
        base: '現在値', simv: 'シミュレーション', same: '変更なし', notComputed: 'シミュレーションなし',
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
    zoom: number;
}

export default function VanosSimMap({ tabs, estimates, hasBinary, zoom }: Props) {
    const lang = useDialogLang();
    const t = TEXT[lang], shared = FIELD_TEST_TEXT[lang];
    const { map, setMap, mapView, view, sim, matches, settings, setting } = tabs;
    const [inset, setInset] = useState(0);
    const [aboutOn, setAboutOn] = useState(false);
    // Stable, so the memoised grid is not redrawn by every render of the page around it.
    const tint = React.useCallback((r: number, c: number) => (mapView && cellChanges(mapView.grid, r, c) ? 'text-sky-200 font-bold' : undefined), [mapView]);
    const pick = React.useCallback((row: number, col: number) => setMap(m => {
        const cur = m.sel[m.layer];
        return { ...m, sel: { ...m.sel, [m.layer]: cur && cur.row === row && cur.col === col ? null : { row, col } } };
    }), [setMap]);

    if (!hasBinary || !mapView) return <Pane><BadEstimates list={estimates} /><Heading {...shared.bin} /></Pane>;

    const layer = map.layer;
    const g = mapView.grid;
    const sel = map.sel[layer];
    const cam = layer === 'intake' || layer === 'exhaust';
    const dropped = cam ? tabs.tables?.[layer].baseOnly.removed ?? [] : [];
    const axis = cam && sim && (g.added.length || dropped.length) ? t.axis(g.added.map(rpm).join('・'), dropped.map(rpm).join('・')) : null;
    const about = sim ? [...(axis ? [axis] : []), ...sim.estimate.limits] : [];
    const warning = !sim ? (tabs.elsewhere ? t.elsewhere : null) : tabs.earlier ? t.earlier : matches === false ? t.differs : null;

    return (
        <div className="flex h-full w-full flex-col">
            <BadEstimates list={estimates} />
            <div className="shrink-0 px-1 pb-2 min-[900px]:px-3 min-[900px]:pb-4 min-[900px]:pt-1.5">
                <div className="flex flex-wrap items-center justify-between gap-x-6">
                    <Choices label={t.layers} value={layer} onChange={l => setMap({ ...map, layer: l })}
                        items={LAYER_IDS.map(id => ({ id, label: t.layer[id] }))} />
                    <Choices label={t.views} value={view} onChange={v => setMap({ ...map, view: v })}
                        items={VIEW_IDS.map(id => ({ id, label: t.view[id], locked: id !== 'base' && !sim }))} />
                </div>
                <div className="flex items-center gap-2.5">
                    <Title>{!sim ? shared.simulation.title : view === 'base' ? t.titleBase : t.titleSim(sim.version, mapView.changed)}</Title>
                    {about.length > 0 && (
                        <button type="button" aria-label={t.about} title={t.about} aria-expanded={aboutOn} onClick={() => setAboutOn(on => !on)}
                            className={`-m-2.5 p-2.5 transition-colors ${aboutOn ? 'text-blue-400' : 'text-slate-500 hover:text-slate-300'}`}>
                            <Info className="size-3.5" />
                        </button>
                    )}
                    {layer === 've' && view !== 'base' && settings.length > 1 && (
                        <div className="-my-2 ml-auto">
                            <Choices label={t.settings} value={setting} onChange={s => setMap({ ...map, setting: s })} items={settings.map(id => ({ id, label: id }))} />
                        </div>
                    )}
                </div>
                {warning && <p className="mt-1 text-xs leading-[1.7] text-amber-400">{warning}</p>}
                {aboutOn && about.length > 0 && (
                    <ul className="mt-2 max-h-40 max-w-[70ch] space-y-1 overflow-y-auto border-l border-slate-700 pl-3 text-[11px] leading-[1.7] text-slate-400">
                        {about.map(l => <li key={l}>{l}</li>)}
                    </ul>
                )}
            </div>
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
                        <span className="text-slate-400">{t.base} {f(base)}{u}</span>
                        <span className="text-sky-200">{t.simv} {f(simOrBase(g, sel.row, sel.col))}{u}</span>
                        <span className={d === null || Math.abs(d) < 0.05 ? 'text-slate-500' : d > 0 ? 'text-red-300' : 'text-blue-300'}>
                            {d === null || Math.abs(d) < 0.05 ? t.same : fmtChange(layer, d)}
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
