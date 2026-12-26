'use client';

import React, { useState } from 'react';
import { Check, ChevronRight, X } from 'lucide-react';
import { useDialogLang } from '@/hooks/useDialogLang';
import type { VanosChange } from '@/hooks/useVanosChange';
import type { DifferenceView } from '@/hooks/useVanosDifference';
import type { VanosTabs } from '@/hooks/useVanosTabs';
import type { TestSource } from '@/lib/vanos/estimateV2';
import type { SessionEstimate } from '@/lib/vanos/notebookEstimate';
import { angleRows, blockOf, tableChange, WHY_NOT, type ChangedCell, type ResultCell, type Versions, type WhyNot } from './differenceCells';
import { DIFFERENCE_TEXT, type DifferenceText } from './differenceText';
import { expectedAt, gridAxes, isFullLoad, onMapOf, sameCell, signed } from './fieldTestCells';
import { Awaiting, BandGraph, Figure, measuredKey, simKey } from './fieldTestGraphs';
import { Choices, Heading, MapBox, Pane, Sub, TextAction, Title } from './fieldTestParts';
import { FIELD_TEST_TEXT } from './fieldTestText';
import { BadEstimates, LABEL } from './shared';
import { Grid } from './VanosFieldTest';
import { Legend, VanosGrid } from './VanosGrid';

/**
 * DIFFERENCE — what the drive measured, and what of it can be written (owner, 2026-12-23: 「これでOK」).
 *
 * The same map as FIELD TEST, with one answer a cell: the air it gained, or a dash. The numbers
 * behind a cell come up when it is pressed; the write itself is WRITE on the ring and its dialog.
 * After the write the same place says what the next drive found, and at the desk, once the
 * simulation has been run again, whether it came closer to the car.
 */

interface Props {
    view: DifferenceView;
    tabs: VanosTabs;
    change: VanosChange;
    estimates: readonly SessionEstimate[];
    binary: ArrayBuffer | null;
}

type T = DifferenceText;
const rpmS = (v: number) => Math.round(v).toLocaleString('en-US');

export default function VanosDifference(p: Props) {
    const t = DIFFERENCE_TEXT[useDialogLang()];
    return (
        <Pane>
            <BadEstimates list={p.estimates} />
            <Screen {...p} t={t} />
        </Pane>
    );
}

function Screen({ view, tabs, change, binary, t }: Props & { t: T }) {
    // The simulation's cells and the driven ones: a car with no simulation has results too (D8).
    const est = tabs.test;
    if (view.screen === 'plan' && binary) return <PlanScreen view={view} change={change} binary={binary} t={t} />;
    if (view.screen === 'bin' || !est) return <Heading {...t.bin} />;
    switch (view.screen) {
        case 'after': return <AfterScreen view={view} est={est} t={t} />;
        case 'versions': return <VersionsScreen view={view} v={view.versions!} t={t} />;
        case 'cells': return <CellsScreen view={view} tabs={tabs} est={est} t={t} />;
        case 'fewData': return <Heading {...t.fewData} />;
        case 'written': return <Heading {...t.written} />;
        default: return <Heading {...t.nothing} />;
    }
}

// ---- the cells ---------------------------------------------------------------------------------

function CellsScreen({ view, tabs, est, t }: { view: DifferenceView; tabs: VanosTabs; est: TestSource; t: T }) {
    const f = FIELD_TEST_TEXT[useDialogLang()];
    const [asked, setAsked] = useState<WhyNot | null>(null);
    const { choice, open, setOpen } = view;
    const mine = view.cells.filter(c => onMapOf(choice, c));
    const go = mine.filter(c => c.why === null), not = mine.filter(c => c.why !== null);
    const reasons = WHY_NOT.map(id => ({ id, n: not.filter(c => c.why === id).length })).filter(r => r.n > 0);
    const full = choice === 'full';
    const mapCam = choice === 'full' ? 'intake' : choice;
    // Two cams share the full-load line of the map; the one that was measured is shown.
    const at = (cells: readonly ResultCell[], rpm: number, ro: number) => cells.find(c => sameCell(c, { rpm, ro }));

    if (asked && reasons.length) {
        const reason = reasons.some(r => r.id === asked) ? asked : reasons[0].id;
        return (
            <>
                <div className="-mt-3.5 shrink-0">
                    <div className="flex items-center justify-between">
                        <Choices label={t.notLegend} value={reason} onChange={setAsked} items={reasons.map(r => ({ id: r.id, label: t.why[r.id].label, short: t.why[r.id].short, count: r.n }))} />
                        <TextAction onClick={() => setAsked(null)}><X className="size-3.5" />{t.close}</TextAction>
                    </div>
                    <Sub>{t.why[reason].how}</Sub>
                </div>
                <MapBox>
                    <Grid est={est} t={f} cam={mapCam} full={full} cell={(rpm, ro) => (at(not.filter(c => c.why === reason), rpm, ro) ? { kind: 'not' } : at(go, rpm, ro) ? { kind: 'value', text: '' } : { kind: 'empty' })} />
                </MapBox>
                <div className="mt-3.5 shrink-0 max-[899px]:hidden"><Legend items={[{ look: { kind: 'not' }, text: t.notLegend }, { look: { kind: 'value', text: '' }, text: t.goLegend }]} /></div>
            </>
        );
    }

    const count = (c: typeof choice) => view.cells.filter(x => x.why === null && onMapOf(c, x)).length;
    const title = go.length ? t.title(go.length) : !mine.length ? t.noneOf(f.cam[choice]) : full ? t.fullTitle : t.none;
    return (
        <>
            {/* On the head unit the open cell takes the map's place: there is no room under it. */}
            <div className={`-mt-3.5 flex shrink-0 flex-col gap-0.5 min-[900px]:gap-1.5 ${open ? 'max-[899px]:hidden' : ''}`}>
                <div className="flex items-center justify-between">
                    <Choices label={f.dialog.cam} value={choice} onChange={c => { view.setChoice(c); setOpen(null); }} items={(['intake', 'exhaust', 'full'] as const).map(id => ({ id, label: f.cam[id], count: count(id) }))} />
                    {view.versions && <TextAction onClick={() => view.showCells(false)}>{t.versions.back}<ChevronRight className="size-3" /></TextAction>}
                </div>
                <Title>{title}</Title>
            </div>
            <div className={open ? 'contents max-[899px]:hidden' : 'contents'}>
                <MapBox>
                    <Grid est={est} t={f} cam={mapCam} full={full} current={open && placeOf(est, mapCam, open)}
                        cell={(rpm, ro) => {
                            const c = at(go, rpm, ro);
                            if (c) return { kind: 'value', text: signed(c.airPct ?? 0) };
                            return at(not, rpm, ro) ? { kind: 'dash' } : { kind: 'empty' };
                        }}
                        onPress={(rpm, ro) => { const c = at(mine, rpm, ro); setOpen(c && c !== open ? c : null); }} />
                </MapBox>
            </div>
            {open
                ? <CellPanel key={`${open.cam}${open.rpm}${open.ro}`} c={open} est={est} tabs={tabs} onClose={() => setOpen(null)} t={t} cam={f.cam[open.cam]} full={f.cam.full} />
                : (
                    <div className="mt-1.5 flex shrink-0 items-center justify-between gap-4 max-[899px]:mt-auto">
                        <div className="max-[899px]:hidden"><Legend items={[{ look: { kind: 'value', text: '' }, text: t.legendGo }, { look: { kind: 'dash' }, text: t.legendNot }]} /></div>
                        {not.length > 0 && <TextAction onClick={() => setAsked(reasons[0].id)}>{t.not(not.length)}<ChevronRight className="size-3" /></TextAction>}
                    </div>
                )}
        </>
    );
}

/** Where a cell stands on the map of `Grid`. */
function placeOf(est: TestSource, cam: 'intake' | 'exhaust', c: { rpm: number; ro: number }) {
    const { rpm, ro } = gridAxes(est, cam);
    return { col: rpm.findIndex(v => Math.abs(v - c.rpm) <= 1), row: isFullLoad(c.ro) ? ro.length : ro.findIndex(v => Math.abs(v - c.ro) <= 0.1) };
}

/** One cell's angles: what was simulated, what was measured, how often. */
function CellPanel({ c, est, tabs, onClose, t, cam, full }: { c: ResultCell; est: TestSource; tabs: VanosTabs; onClose: () => void; t: T; cam: string; full: string }) {
    const rows = angleRows(est, c.cell, tabs.stepsVsSim());
    const verdict = tabs.compared.find(x => x.cam === c.cam && sameCell(x, c) && Math.abs(x.angle_display - c.angle) <= 1)?.verdict;
    const says = c.why && c.why !== 'simulation' ? t.why[c.why].how : verdict ? t.verdict[verdict] : c.why ? t.why[c.why].how : '';
    return (
        <section className="shrink-0 min-[900px]:mt-4 min-[900px]:max-w-[834px] min-[900px]:rounded min-[900px]:bg-slate-900 min-[900px]:px-5 min-[900px]:pb-3 min-[900px]:pt-1">
            <div className="flex min-h-11 items-center gap-4 max-[899px]:-mt-3">
                <h3 className="font-mono text-xs font-bold text-slate-100">{rpmS(c.rpm)} rpm　{isFullLoad(c.ro) ? full : `RO ${c.ro}`}　<span className="font-sans">{cam}</span></h3>
                {c.why === null
                    ? <span className="flex items-center gap-1.5 text-xs text-emerald-400"><Check className="size-3.5" />{t.canWrite}</span>
                    : <span className="text-xs text-slate-400">{t.cannotWrite}</span>}
                <span className="ml-auto"><TextAction onClick={onClose}><X className="size-3.5" />{t.close}</TextAction></span>
            </div>
            <table className="w-full max-w-[640px] table-fixed text-left">
                <thead>
                    <tr className={`${LABEL} h-7 border-slate-800 text-slate-400 max-[899px]:border-b`}>
                        <th scope="col" className="w-[16%]">{t.col.change}</th><th scope="col" className="w-[34%]">{t.col.sim}</th><th scope="col" className="w-[32%]">{t.col.measured}</th><th scope="col">{t.col.runs}</th>
                    </tr>
                </thead>
                <tbody className="font-mono text-[11px]">
                    {rows.map(r => (
                        <tr key={r.change ?? 'now'} className="h-[34px] min-[900px]:h-[30px]">
                            <td className={r.change === null ? 'font-sans text-slate-300' : 'font-bold text-slate-100'}>{r.change === null ? t.now : `${signed(r.change)}°`}</td>
                            <td className="text-slate-400">{r.sim ? `${signed(r.sim.lo, 1)}〜${signed(r.sim.hi, 1)} %` : ''}</td>
                            <td className="font-bold text-slate-100">{r.pct === null ? '' : `${signed(r.pct, 1)} %`}{r.sd === null ? null : <span className="ml-1.5 font-normal text-slate-400">±{r.sd.toFixed(1)}</span>}</td>
                            <td className="text-slate-300">{r.runs > 0 ? t.times(r.runs) : ''}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            {says && <div className="mt-3.5 min-[900px]:mt-2"><Sub>{says}</Sub></div>}
        </section>
    );
}

// ---- what the write changes --------------------------------------------------------------------

function PlanScreen({ view, change, binary, t }: { view: DifferenceView; change: VanosChange; binary: ArrayBuffer; t: T }) {
    const f = FIELD_TEST_TEXT[useDialogLang()];
    const [open, setOpen] = useState<ChangedCell | null>(null);
    const { planChoice: choice } = view;
    const plan = change.plan!;
    const image = new Uint8Array(binary);
    const of = (c: typeof choice) => tableChange(plan, image, c, c === 'alphaN' ? null : change.axesOf(c));
    const all = { intake: of('intake'), exhaust: of('exhaust'), alphaN: of('alphaN') };
    const table = all[choice];
    const ve = choice === 'alphaN';
    const block = blockOf(table);
    const at = (row: number, col: number) => table.cells.find(c => c.row === block.rows[row] && c.col === block.cols[col]);
    const show = (v: number) => (ve ? v.toFixed(3) : `${Math.round(v)}°`);
    return (
        <>
            <div className="-mt-3.5 flex shrink-0 flex-col gap-0.5 min-[900px]:gap-1.5">
                <div className="flex items-center justify-between">
                    <Choices label={t.plan.title} value={choice} onChange={c => { view.setPlanChoice(c); setOpen(null); }} items={[
                        { id: 'intake', label: f.cam.intake, count: all.intake.cells.length }, { id: 'exhaust', label: f.cam.exhaust, count: all.exhaust.cells.length }, { id: 'alphaN', label: 'ALPHA-N', count: all.alphaN.cells.length },
                    ]} />
                    <TextAction onClick={() => view.showPlan(false)}><X className="size-3.5" />{t.close}</TextAction>
                </div>
                <div className="flex items-baseline justify-between gap-4">
                    <Title>{!table.cells.length ? t.plan.none : ve ? t.plan.titleVe : t.plan.title}</Title>
                    {open && (
                        <span className="flex items-center gap-3 whitespace-nowrap font-mono text-[11px] text-slate-400" aria-live="polite">
                            {rpmS(table.rpm[open.col])} rpm　RO {Number(table.ro[open.row].toFixed(1))}
                            <span>{t.plan.before} <b className="text-slate-100">{show(open.before)}</b></span>
                            <span>{t.plan.after} <b className="text-blue-300">{show(open.after)}</b></span>
                        </span>
                    )}
                </div>
            </div>
            {table.cells.length > 0 && (
                <>
                    <MapBox>
                        <VanosGrid rpm={block.cols.map(c => Math.round(table.rpm[c]))} rows={block.rows.map(r => String(Number(table.ro[r].toFixed(1))))} label={t.plan.title} corner="RO"
                            current={open && { row: block.rows.indexOf(open.row), col: block.cols.indexOf(open.col) }}
                            cell={(row, col) => { const c = at(row, col); return c ? { kind: 'value', text: signed(c.delta, ve && Math.abs(c.delta) < 1 ? 1 : 0) } : { kind: 'driven', quiet: true }; }}
                            onPress={(row, col) => setOpen(at(row, col) ?? null)} />
                    </MapBox>
                    <div className="mt-3.5 shrink-0 max-[899px]:hidden"><Legend items={[{ look: { kind: 'value', text: '' }, text: ve ? t.plan.legendVe : t.plan.legend }]} /></div>
                </>
            )}
        </>
    );
}

// ---- after the write, and a simulation run again -------------------------------------------------

function AfterScreen({ view, est, t }: { view: DifferenceView; est: TestSource; t: T }) {
    const f = FIELD_TEST_TEXT[useDialogLang()];
    const a = view.after!;
    return (
        <>
            <Heading over={t.after.over} title={t.after.title(a.meanPct)} sub={a.simPct === null ? undefined : t.after.sub(signed(a.simPct, 1))} />
            <MapBox>
                <Grid est={est} t={f} cam={a.cells[0]?.cam ?? 'intake'} cell={(rpm, ro) => { const c = a.cells.find(x => sameCell(x, { rpm, ro })); return c ? { kind: 'value', text: signed(c.airPct) } : { kind: 'empty' }; }} />
            </MapBox>
            <div className="mt-3.5 shrink-0 max-[899px]:hidden"><Legend items={[{ look: { kind: 'value', text: '' }, text: t.after.legend }]} /></div>
        </>
    );
}

function VersionsScreen({ view, v, t }: { view: DifferenceView; v: Versions; t: T }) {
    const x = t.versions;
    const gain = v.offWas - v.offNow;
    const rpm = (r: number | null) => (r === null ? '—' : `${rpmS(r)} rpm`);
    const rows: [string, string, string][] = [
        [x.off, `${v.offWas.toFixed(1)} %`, `${v.offNow.toFixed(1)} %`],
        [x.rise, rpm(v.rise.was), rpm(v.rise.now)],
        [`　${x.riseMeasured}`, rpm(v.rise.measured), rpm(v.rise.measured)],
    ];
    return (
        <>
            <div className="flex items-start justify-between gap-4">
                <Heading over={x.over} title={Math.abs(gain) < 0.05 ? x.same : gain > 0 ? x.closer : x.farther} sub={x.changed(v.settings) || undefined} />
                {view.cells.length > 0 && <div className="-mt-3.5"><TextAction onClick={() => view.showCells(true)}>{x.toCells}<ChevronRight className="size-3" /></TextAction></div>}
            </div>
            <table className="mt-7 w-full max-w-[620px] shrink-0 table-fixed text-left">
                <thead>
                    <tr className="h-8 border-b border-slate-800 text-[10px] font-bold tracking-widest text-slate-400">
                        <td className="w-2/5" /><th scope="col" className="w-[30%]">{x.version(v.was)}</th><th scope="col">{x.version(v.now)}</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map(([k, was, now]) => (
                        <tr key={k} className="h-11">
                            <th scope="row" className="text-xs font-normal text-slate-200">{k}</th>
                            <td className="font-mono text-[11px] text-slate-400">{was}</td><td className="font-mono text-[11px] font-bold text-slate-100">{now}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </>
    );
}

// ---- GRAPH -------------------------------------------------------------------------------------

/** The simulation's range and the car's dots along one opening of the map that is up. */
export function VanosDifferenceGraph({ view, tabs }: Pick<Props, 'view' | 'tabs'>) {
    const lang = useDialogLang();
    const t = DIFFERENCE_TEXT[lang], f = FIELD_TEST_TEXT[lang];
    const est = tabs.test;
    const at = (ro: number) => (isFullLoad(ro) ? f.cam.full : `RO ${ro}`);
    if (!est) return <Awaiting>NO BIN</Awaiting>;
    if (view.screen === 'versions' && view.versions) {
        const v = view.versions;
        return (
            <Figure title={`${f.graph.air}　${at(v.line.ro)}`} keys={[
                { text: t.versions.version(v.was), mark: 'area', color: 'rgba(154, 154, 168, 0.45)' }, { ...simKey(f), text: t.versions.version(v.now) }, measuredKey(f)]}>
                <BandGraph points={v.line.points} t={f} />
            </Figure>
        );
    }
    if (view.screen === 'after' && view.after) return <Dots cells={view.after.cells} est={est} />;
    const mine = view.cells.filter(c => onMapOf(view.choice, c));
    return mine.length ? <Dots cells={mine} est={est} ro={view.open?.ro} /> : <Awaiting>AWAITING TEST</Awaiting>;
}

/** One opening: the one that is open, else the one with the most measured cells and the largest gain. */
function Dots({ cells, est, ro }: { cells: readonly { cam: 'intake' | 'exhaust'; rpm: number; ro: number; airPct: number | null }[]; est: TestSource; ro?: number }) {
    const f = FIELD_TEST_TEXT[useDialogLang()];
    const says = (r: number) => { const line = cells.filter(c => c.ro === r); return line.length * 100 + Math.max(...line.map(c => Math.abs(c.airPct ?? 0))); };
    const at = ro ?? [...new Set(cells.map(c => c.ro))].reduce((a, b) => (says(b) > says(a) ? b : a));
    const cam = cells.find(c => c.ro === at)?.cam;
    const points = est.test.cells.filter(c => c.cam === cam && Math.abs(c.ro - at) <= 0.1).sort((a, b) => a.rpm - b.rpm).flatMap(c => {
        const e = expectedAt(c);
        const measured = cells.find(x => sameCell(x, c))?.airPct ?? null;
        // A driven cell has no simulated range: its measured value alone.
        return e ? [{ rpm: c.rpm, lo: e.lo, hi: e.hi, measured }] : measured !== null ? [{ rpm: c.rpm, lo: 0, hi: 0, measured, noSim: true }] : [];
    });
    return <Figure title={`${f.graph.air}　${isFullLoad(at) ? f.cam.full : `RO ${at}`}`} keys={points.some(p => !('noSim' in p)) ? [simKey(f), measuredKey(f)] : [measuredKey(f)]}><BandGraph points={points} t={f} /></Figure>;
}
