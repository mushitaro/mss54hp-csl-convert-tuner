'use client';

import React, { useState, useSyncExternalStore } from 'react';
import { ChevronRight, TriangleAlert, X } from 'lucide-react';
import { useDialogLang } from '@/hooks/useDialogLang';
import type { CamTest, IdleTry } from '@/hooks/useCamTest';
import type { FieldTestView } from '@/hooks/useVanosFieldTest';
import type { VanosTabs } from '@/hooks/useVanosTabs';
import type { Cam } from '@/lib/vanos/camCommand';
import { CAM_CONTROLLER_DEFAULTS } from '@/lib/vanos/camController';
import { CHECK_DEFAULTS } from '@/lib/vanos/checks';
import { degKwToDisplay } from '@/lib/vanos/estimate';
import type { TestSource } from '@/lib/vanos/estimateV2';
import type { MismatchCell } from '@/lib/vanos/match';
import type { SessionEstimate } from '@/lib/vanos/notebookEstimate';
import type { CamTrace } from './camTrace';
import {
    camOfPlan, cellsOf, choiceChanges, drivenCells, expectedAt, fixedAngle, gridAxes, isFullLoad, onMapOf, measuredAt, nearestLine,
    passesAt, planChanges, sameCell, signed, type CamChoice,
} from './fieldTestCells';
import { AngleGraph, angleKeys, Awaiting, BandGraph, Figure, IdleGraph, measuredKey, simKey, VanosLiveStrip } from './fieldTestGraphs';
import { CheckList, Choices, DrivingHeading, Heading, MapBox, Pane, StepBar, Sub, TextAction, Title, type RowState } from './fieldTestParts';
import { endedByPerson, hasResult, isDriving, isFollowCheck, type FieldTestScreen } from './fieldTestScreen';
import { FIELD_TEST_TEXT, type FieldTestText, type NotMeasuredReason } from './fieldTestText';
import { BadEstimates, LABEL } from './shared';
import { Legend, VanosGrid, type CellLook } from './VanosGrid';
import { VanosStartDialog } from './VanosStartDialog';

/**
 * FIELD TEST — the drive that measures what the simulation said (owner, 2026-12-23: 「これでOK」).
 *
 * One screen for each moment of the work, and one map that stays where it is: before a drive, which
 * cells it can measure; while driving, how often each has been passed; after, SAVE and on to
 * DIFFERENCE. Nothing asks for an engine speed or an opening to be held, and nothing has to be
 * pressed in a moving car.
 *
 * Which screen is up is `fieldTestScreen`'s; what the ring says is `vanosRing`'s. This file draws.
 */

interface Props {
    view: FieldTestView;
    tabs: VanosTabs;
    camTest: CamTest;
    estimates: readonly SessionEstimate[];
}

const REASONS: readonly NotMeasuredReason[] = ['notSteady', 'pullsTooFast', 'noUsable', 'notDriven', 'noChange'];
const rpmS = (v: number) => v.toLocaleString('en-US');
const range = ([lo, hi]: readonly [number, number]) => (Math.round(lo) === Math.round(hi) ? rpmS(Math.round(lo)) : `${rpmS(Math.round(lo))}〜${rpmS(Math.round(hi))}`);
const WITHIN_S = CAM_CONTROLLER_DEFAULTS.followReleaseMaxMs / 1000;
const ENGAGEMENTS = 3;

export default function VanosFieldTest({ view, tabs, camTest, estimates }: Props) {
    const t = FIELD_TEST_TEXT[useDialogLang()];
    const est = tabs.test;
    return (
        <>
            <Pane>
                <BadEstimates list={estimates} />
                <Screen view={view} tabs={tabs} camTest={camTest} est={est} t={t} />
            </Pane>
            <VanosStartDialog key={view.flow.prepared?.kind ?? 'none'} flow={view.flow} />
        </>
    );
}

/** `est` is what the test stands on: the simulation's cells and the driven ones (useVanosTabs `test`). */
interface ScreenProps { view: FieldTestView; tabs: VanosTabs; camTest: CamTest; est: TestSource | null; t: FieldTestText }

function Screen(p: ScreenProps) {
    const { view, t, est } = p;
    switch (view.screen) {
        case 'bin': return <Heading {...t.bin} />;
        case 'mismatch': return <MismatchScreen {...p} />;
        case 'record': return <><Heading {...t.record} />{est && <MapBox><Grid est={est} t={t} cam={camOf(view.choice)} cell={() => ({ kind: 'driven', quiet: true })} /></MapBox>}</>;
        case 'recording': return <RecordingScreen {...p} />;
        case 'idleTest': case 'idleRetry': case 'releaseSlow': case 'unplugCheck': case 'patch': case 'followCheck': return <CheckScreen {...p} />;
        case 'starting': return <DrivingHeading over={t.starting.over} mark="measuring" title={t.starting.title}><Sub>{t.starting.sub}</Sub></DrivingHeading>;
        case 'unplugPull': case 'unplugReplug': case 'unplugLooking': return <UnplugScreen {...p} />;
        case 'unplugFailed': return <DrivingHeading over={<><TriangleAlert className="size-3.5" />{t.unplug.failed.over}</>} overTone="red" title={t.unplug.failed.title}><Sub>{t.unplug.failed.sub}</Sub></DrivingHeading>;
        case 'idleMoving': return <IdleMovingScreen {...p} />;
        case 'following': return <FollowingScreen {...p} />;
        case 'measure': case 'nothingToday': return <CellsScreen {...p} />;
        default: return <DrivingScreen {...p} />;
    }
}

const camOf = (c: CamChoice): Cam => (c === 'full' ? 'intake' : c);

/** The map, on the simulation's own points and the driven cells of `cam`. `full` adds the full-load
 *  line under the others. */
export function Grid({ est, t, cam, cell, current, full = false, trace, onPress }: {
    est: TestSource; t: FieldTestText; cam: Cam; full?: boolean;
    cell: (rpm: number, ro: number) => CellLook;
    current?: { row: number; col: number } | null;
    /** While driving: the ring follows the engine. */
    trace?: CamTrace;
    onPress?: (rpm: number, ro: number) => void;
}) {
    const { rpm, ro } = gridAxes(est, cam);
    const rows = full ? [...ro.map(String), t.cam.full] : ro.map(String);
    const roOf = (row: number) => (row < ro.length ? ro[row] : 100);
    const at = (row: number, col: number) => cell(rpm[col], roOf(row));
    const press = onPress && ((row: number, col: number) => onPress(rpm[col], roOf(row)));
    const props = { rpm, rows, cell: at, onPress: press, label: t.mapAria, corner: t.rpmCol };
    return trace ? <FollowingGrid {...props} trace={trace} ro={ro} full={full} /> : <VanosGrid {...props} current={current} />;
}

function FollowingGrid({ trace, ro, full, ...grid }: Omit<React.ComponentProps<typeof VanosGrid>, 'current'> & { trace: CamTrace; ro: number[]; full: boolean }) {
    const last = useSyncExternalStore(trace.subscribe, trace.get, trace.getServer).points.at(-1);
    const col = last ? nearestLine(grid.rpm, last.rpm) : -1;
    const row = !last ? -1 : isFullLoad(last.ro) ? (full ? ro.length : -1) : nearestLine(ro, last.ro);
    return <VanosGrid {...grid} current={col >= 0 && row >= 0 ? { row, col } : null} />;
}

// ---- before a run ------------------------------------------------------------------------------

function RecordingScreen({ view, est, t }: ScreenProps) {
    const today = view.driving.today;
    return (
        <>
            <Heading {...t.recording} />
            {est && (
                <>
                    <MapBox><Grid est={est} t={t} cam={camOf(view.choice)} trace={view.trace} cell={(rpm, ro) => { const n = passesAt(today, rpm, ro, camOf(view.choice)); return n ? { kind: 'passes', n } : { kind: 'driven', quiet: true }; }} /></MapBox>
                    <div className="mt-3.5 shrink-0 max-[899px]:hidden"><Legend items={[{ look: { kind: 'passes', n: 3 }, text: t.recording.legend }]} /></div>
                </>
            )}
        </>
    );
}

function CheckScreen({ view, t }: ScreenProps) {
    const { screen, flow, driving } = view;
    const sec = (s: number | null | undefined) => (typeof s === 'number' ? t.row.sec(s) : t.row.none);
    const cells = t.row.drivingN(drivenCells(driving.today, camOf(view.choice)));
    const last = flow.idleTries.at(-1);
    if (screen === 'idleRetry' || screen === 'releaseSlow') {
        const h = screen === 'releaseSlow' ? t.releaseSlow : typeof last?.rungS === 'number' ? t.idleRetry(last.rungS.toFixed(1)) : t.idleRetryUnseen;
        const slow = (s: number | null | undefined): RowState => (typeof s === 'number' && s > WITHIN_S ? 'failed' : 'done');
        const parts = last && last.dmeReleaseS !== null && last.camMoveS !== null;
        const rows: { state: RowState; text: string; value: string }[] = screen === 'idleRetry'
            ? parts ? [{ state: slow(last.dmeReleaseS), text: t.row.dme, value: sec(last.dmeReleaseS) }, { state: slow(last.camMoveS), text: t.row.camMove, value: sec(last.camMoveS) }] : []
            : flow.idleTries.slice(-2).map((x, i) => ({ state: 'failed', text: i === 0 ? t.row.first : t.row.second, value: sec(x.rungS) }));
        return (
            <>
                <DrivingHeading over={<><TriangleAlert className="size-3.5" />{h.over}</>} overTone="red" title={h.title}><Sub>{h.sub}</Sub></DrivingHeading>
                <CheckList rows={rows} />
            </>
        );
    }
    // One WRITE, and what each item in it is for: nothing else, so that the head unit shows them all.
    if (screen === 'patch') {
        const parked = flow.facts.idle === 'passed';
        const rows = flow.facts.patchesMissing.map(n => ({ state: 'now' as const, text: t.patch.what[n] ?? n, value: '' }));
        return <><Heading over={parked ? t.patch.over : t.patch.first} title={t.patch.title} sub={t.patch.sub} /><CheckList rows={rows} /></>;
    }
    const first = screen === 'idleTest', pull = screen === 'unplugCheck';
    // A log still runs after a parked test, and the ring is its STOP: the word would name nothing there.
    const now = view.recording ? '' : 'CHECK';
    // Asked only of a car that needs it, so it is listed only on that car.
    const pulled: { state: RowState; text: string; value: string }[] = pull ? [{ state: 'now', text: t.row.unplug, value: now }]
        : flow.facts.idle === 'passed' && last?.releasedBy === 'diagnosticEnded' ? [{ state: 'done', text: t.row.unplug, value: '' }] : [];
    return (
        <>
            <Heading {...(first ? t.idleTest : pull ? t.unplug.check : t.followCheck)} />
            <CheckList rows={[
                { state: 'done', text: t.row.driving, value: cells },
                { state: first ? 'now' : 'done', text: t.row.idle, value: first ? now : sec(last?.rungS) },
                ...pulled,
                { state: first || pull ? 'later' : 'now', text: t.row.road, value: first || pull ? (flow.writeBeforeRoad ? t.row.afterWrite : '') : t.row.nextDrive },
            ]} />
        </>
    );
}

/** The cable is out, or about to be: one thing to do at a time, with a hand on the plug. */
function UnplugScreen({ view, t }: ScreenProps) {
    const u = view.screen === 'unplugPull' ? t.unplug.pull : view.screen === 'unplugReplug' ? t.unplug.replug : t.unplug.looking;
    return <DrivingHeading over={t.unplug.over} mark={view.screen === 'unplugLooking' ? 'measuring' : 'waiting'} title={u.title}><Sub>{u.sub}</Sub></DrivingHeading>;
}

function IdleMovingScreen({ view, t }: ScreenProps) {
    return (
        <>
            <DrivingHeading over={t.idleMoving.over} mark="measuring" title={t.idleMoving.title}><LiveAngle trace={view.trace} cam="intake" t={t} idle /></DrivingHeading>
            <div className="mt-2 h-[184px] shrink-0 min-[900px]:hidden"><IdleFigure trace={view.trace} t={t} /></div>
        </>
    );
}

function FollowingScreen({ view, camTest, t }: ScreenProps) {
    const f = camTest.state.follow;
    const n = Math.min(ENGAGEMENTS, f?.letGoes ?? 0);
    const done = n >= ENGAGEMENTS;
    const worst = f?.worstReturnMs ?? null;
    return (
        <>
            <DrivingHeading over={t.following.over} mark={done ? 'done' : 'measuring'} title={done ? t.following.done : t.following.title}>
                {done ? <Sub>{t.following.doneSub}</Sub> : <LiveAngle trace={view.trace} cam={camTest.state.plan ? camOfPlan(camTest.state.plan) : 'intake'} t={t} />}
            </DrivingHeading>
            <CheckList rows={[
                { state: done ? 'done' : 'now', text: t.row.follows, value: t.row.times(n, ENGAGEMENTS) },
                { state: worst === null ? 'later' : worst / 1000 > WITHIN_S ? 'failed' : 'done', text: t.row.worst, value: worst === null ? '' : t.row.sec(worst / 1000) },
            ]} />
        </>
    );
}

function CellsScreen({ view, tabs, est, t }: ScreenProps) {
    const [asked, setAsked] = useState<NotMeasuredReason | 'closed'>('closed');
    if (!est) return null;
    const { choice, setChoice, fullOpen } = view;
    const count = (c: CamChoice) => cellsOf(tabs.order, c).filter(o => o.today.offered).length;
    const mine = cellsOf(tabs.order, choice);
    const go = mine.filter(o => o.today.offered).map(o => o.cell);
    const not = mine.flatMap(o => (o.today.offered || !REASONS.includes(o.today.why as NotMeasuredReason) ? [] : [{ cell: o.cell, why: o.today.why as NotMeasuredReason }]));
    const reasons = REASONS.map(id => ({ id, n: not.filter(x => x.why === id).length })).filter(r => r.n > 0);
    const full = choice === 'full';
    const none = view.screen === 'nothingToday';

    if (asked !== 'closed' && reasons.length) {
        const reason = reasons.some(r => r.id === asked) ? asked : reasons[0].id;
        return (
            <>
                <div className="-mt-3.5 shrink-0">
                    <div className="flex items-center justify-between">
                        <Choices label={t.notToday.legend} value={reason} onChange={setAsked} items={reasons.map(r => ({ id: r.id, label: t.reason[r.id].label, short: t.reason[r.id].short, count: r.n }))} />
                        <TextAction onClick={() => setAsked('closed')}><X className="size-3.5" />{t.notToday.close}</TextAction>
                    </div>
                    <Sub>{t.reason[reason].how}</Sub>
                </div>
                <MapBox>
                    <Grid est={est} t={t} cam={camOf(choice)} full={full} cell={(rpm, ro) => (
                        not.some(x => x.why === reason && sameCell(x.cell, { rpm, ro })) ? { kind: 'not' }
                            : go.some(c => sameCell(c, { rpm, ro })) ? { kind: 'value', text: '' } : { kind: 'empty' })} />
                </MapBox>
                <div className="mt-3.5 shrink-0 max-[899px]:hidden"><Legend items={[{ look: { kind: 'not' }, text: t.notToday.legend }, { look: { kind: 'value', text: '' }, text: t.notToday.legendTest }]} /></div>
            </>
        );
    }

    const steps = choiceChanges(go);
    const isNew = (c: { rpm: number; ro: number }) => view.fresh?.cells.some(x => onMapOf(choice, x) && sameCell(x, c)) ?? false;
    const changed = go.filter(isNew).length;
    const title = none ? t.nothingToday.title : changed && view.fresh ? t.fresh.title(view.fresh.version, changed)
        : full ? t.measureFull.title(go.length) : t.measure.title(go.length);
    const today = view.driving.today;
    return (
        <>
            <div className="-mt-3.5 flex shrink-0 flex-col gap-0.5 min-[900px]:gap-1.5">
                <Choices label={t.dialog.cam} value={choice} onChange={setChoice} items={[
                    { id: 'intake', label: t.cam.intake, count: count('intake') },
                    { id: 'exhaust', label: t.cam.exhaust, count: count('exhaust') },
                    { id: 'full', label: t.cam.full, locked: !fullOpen, title: fullOpen ? undefined : t.fullLocked },
                ]} />
                <div className="flex items-center justify-between gap-4">
                    <Title>{title}</Title>
                    {!none && steps.length > 0 && (
                        <span className="flex shrink-0 items-center gap-2 max-[899px]:hidden">
                            {steps.map((s, i) => (
                                <React.Fragment key={i}>
                                    {i > 0 && <ChevronRight aria-hidden="true" className="size-2.5 text-slate-500" />}
                                    <span className="font-mono text-[11px] text-slate-200">{s ?? t.now}</span>
                                </React.Fragment>
                            ))}
                        </span>
                    )}
                </div>
                {none && <Sub>{t.nothingToday.sub}</Sub>}
            </div>
            <MapBox>
                <Grid est={est} t={t} cam={camOf(choice)} full={full} cell={(rpm, ro) => {
                    const c = go.find(x => sameCell(x, { rpm, ro }));
                    const e = c && expectedAt(c);
                    if (c) return { kind: 'value', text: e ? signed(e.mid) : '', fresh: isNew(c) };
                    return passesAt(today, rpm, ro, camOf(choice)) ? { kind: 'driven' } : { kind: 'empty' };
                }} />
            </MapBox>
            <div className="mt-1.5 flex shrink-0 items-center justify-between gap-4 max-[899px]:mt-auto">
                {changed && view.fresh ? (
                    <div className="flex gap-4">
                        <Legend items={[{ look: { kind: 'value', text: '', fresh: true }, text: t.fresh.legend(view.fresh.version) }]} />
                        <div className="max-[899px]:hidden"><Legend items={[{ look: { kind: 'value', text: '' }, text: t.fresh.legendTest }]} /></div>
                    </div>
                ) : (
                    <div className="max-[899px]:hidden"><Legend items={[{ look: { kind: 'value', text: '' }, text: t.measure.legendTest }, { look: { kind: 'driven' }, text: t.measure.legendDriven }]} /></div>
                )}
                {not.length > 0 && <TextAction onClick={() => setAsked(reasons[0].id)}>{t.notToday.button(not.length)}<ChevronRight className="size-3" /></TextAction>}
            </div>
        </>
    );
}

function MismatchScreen({ view, t }: ScreenProps) {
    const [open, setOpen] = useState(false);
    const m = view.flow.mismatch;
    const x = t.mismatch;
    const vin = m?.vin === false;
    const cells = m ? [...m.vanos, ...m.ve] : [];
    const vanosAxes = !!m && (m.axes.includes('intake') || m.axes.includes('exhaust')), veAxes = !!m?.axes.includes('ve');
    const head = vin ? x.vin
        : vanosAxes ? { title: x.vanos.title, sub: x.axes } : m?.vanos.length ? { title: x.vanos.title, sub: x.vanos.sub(m.vanos.length) }
            : m && !m.veKnown ? x.veUnknown
                : veAxes ? { title: x.ve.title, sub: x.axes } : { title: x.ve.title, sub: x.ve.sub(m?.ve.length ?? 0) };
    const said = (axes: boolean, n: number) => (axes ? x.axesDiff : n ? x.diff(n) : x.same);
    const row = (text: string, bad: boolean, value: string): { state: RowState; text: string; value: string } => ({ state: bad ? 'failed' : 'done', text, value });
    return (
        <>
            <DrivingHeading over={<><TriangleAlert className="size-3.5" />{x.over}</>} overTone="red" title={head.title}><Sub>{head.sub}</Sub></DrivingHeading>
            <div className={open ? 'max-[899px]:hidden' : ''}>
                <CheckList rows={[
                    ...(m && m.vin !== null ? [row(x.rowVin, vin, vin ? x.vinDiff : x.same)] : []),
                    row(x.rowVe, veAxes || !!m?.ve.length || m?.veKnown === false, m?.veKnown === false ? x.unknown : said(veAxes, m?.ve.length ?? 0)),
                    row(x.rowVanos, vanosAxes || !!m?.vanos.length, said(vanosAxes, m?.vanos.length ?? 0)),
                ]} />
            </div>
            {cells.length > 0 && <div className={`mt-4 min-h-0 max-w-[620px] overflow-y-auto min-[900px]:mt-6 ${open ? '' : 'max-[899px]:hidden'}`}><MismatchTable cells={cells} t={t} /></div>}
            <div className="mt-4 shrink-0 min-[900px]:mt-6"><Sub>{x.redo}</Sub></div>
            {cells.length > 0 && <div className="mt-auto min-[900px]:hidden"><TextAction onClick={() => setOpen(v => !v)}>{open ? t.notToday.close : x.see(cells.length)}<ChevronRight className="size-3" /></TextAction></div>}
        </>
    );
}

function MismatchTable({ cells, t }: { cells: readonly MismatchCell[]; t: FieldTestText }) {
    const x = t.mismatch;
    const name = (c: MismatchCell) => (c.table === 've' ? 'VE' : t.cam[c.table]);
    const value = (c: MismatchCell, v: number) => (c.table === 've' ? v.toFixed(3) : `${Number(degKwToDisplay(c.table, v).toFixed(1))}°`);
    return (
        <table className="w-full table-fixed text-left">
            <thead className="sticky top-0 bg-slate-950">
                <tr className={`${LABEL} text-slate-400`}><th scope="col" className="w-1/2 py-2">{x.cell}</th><th scope="col" className="py-2">{x.car}</th><th scope="col" className="py-2">{x.sim}</th></tr>
            </thead>
            <tbody>
                {cells.map(c => (
                    <tr key={`${c.table}-${c.rpm}-${c.ro}`} className="h-8 text-xs text-slate-200 min-[900px]:h-10">
                        <td className="whitespace-nowrap">{name(c)}　{rpmS(Math.round(c.rpm))} rpm × RO {Number(c.ro.toFixed(1))}</td>
                        <td className="font-mono text-[11px] font-bold text-slate-100">{value(c, c.car)}</td>
                        <td className="font-mono text-[11px] text-slate-400">{value(c, c.simulation)}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}

// ---- driving -----------------------------------------------------------------------------------

function LiveAngle({ trace, cam, t, idle = false }: { trace: CamTrace; cam: Cam; t: FieldTestText; idle?: boolean }) {
    const v = useSyncExternalStore(trace.subscribe, trace.get, trace.getServer);
    const p = v.points.at(-1);
    const kw = p?.[cam] ?? null, map = (cam === 'intake' ? p?.mapIntake : p?.mapExhaust) ?? null;
    const now = kw === null ? null : degKwToDisplay(cam, kw);
    const by = idle ? v.idle?.points.at(-1)?.deg ?? null : now === null || map === null ? null : now - degKwToDisplay(cam, map);
    const item = (k: string, x: string) => <span className="flex items-center gap-1.5 text-xs text-slate-400">{k}<span className="font-mono font-bold text-slate-100">{x}</span></span>;
    return <span className="flex items-center gap-3.5">{item(t.camAngle[cam], now === null ? '—' : `${now.toFixed(1)}°`)}{item(t.change, by === null ? '—' : `${signed(by, 1)}°`)}</span>;
}

function DrivingScreen({ view, tabs, camTest, est, t }: ScreenProps) {
    const st = camTest.state;
    const plan = st.plan;
    if (!est || !plan) return null;
    const { screen, progress } = view;
    const cam = camOfPlan(plan);
    const changes = planChanges(plan);
    const at = Math.max(1, st.step);
    const name = (i: number) => changes[i - 1] ?? t.now;
    const full = plan.kind === 'drive';
    const over = `${full ? `${t.cam.full}　` : ''}${t.step(t.cam[cam], name(at), at, plan.steps.length)}`;
    const reason = st.stopReason ?? 'operator';
    const byPerson = endedByPerson(st.stopReason);
    const bar = <StepBar of={plan.steps.length} at={at} stopped={screen === 'stopped' || screen === 'lost' || (screen === 'returning' && !byPerson)} />;
    const why = t.why[reason];
    const bad = (text: string) => <><TriangleAlert className="size-3.5" />{text}</>;
    const needPulls = CHECK_DEFAULTS.pullsPerSetting;
    const pulls = (rpm: number) => {
        const kw = plan.steps[at - 1]?.[cam];
        const own = plan.steps[0]?.at;
        if (!full || !own || Math.abs(own.rpm - rpm) > 1 || typeof kw !== 'number') return null;
        return tabs.held.filter(h => h.ro !== null && isFullLoad(h.ro) && h.rpm !== null && Math.abs(h.rpm - rpm) <= 150 && h[cam] !== null && Math.abs(h[cam]! - kw) <= 0.75).length;
    };
    const cell = (rpm: number, ro: number): CellLook => {
        if (full) { const n = isFullLoad(ro) ? pulls(rpm) : null; return n === null ? { kind: 'driven', quiet: true } : { kind: 'visits', n, need: needPulls }; }
        const p = progress?.places.find(x => sameCell(x, { rpm, ro }));
        return p ? { kind: 'visits', n: p.visits, need: progress!.need } : passesAt(view.driving.today, rpm, ro, cam) ? { kind: 'driven', quiet: true } : { kind: 'empty' };
    };
    const count = !full && progress ? { text: `${progress.enough} / ${progress.places.length}`, unit: t.cells } : null;
    const undone = view.flow.undone;
    const letGo = st.follow?.lastLetGo?.reason;
    const measuredTo = [...changes.slice(0, at - 1)].reverse().find(c => c !== null);
    const backOn = (st.releasedBy !== null && st.releasedBy !== 'none') || st.seenLater === 'back' || st.seenLater === 'heldThenBack';
    const check = isFollowCheck(plan);

    const heading = (() => {
        switch (screen) {
            case 'enough': return (
                <DrivingHeading over={over} bar={bar} count={count} mark="done" title={t.enough.title(name(at))}>
                    <Sub>{at < plan.steps.length ? t.enough.next(name(at + 1)) : t.enough.last}</Sub>
                </DrivingHeading>);
            case 'fullLoad': {
                const a = fixedAngle(plan, at);
                const moving = st.phase === 'moving';
                return (
                    <DrivingHeading over={over} bar={bar} mark={moving ? 'measuring' : 'waiting'} title={moving || a === null ? t.full.moving : t.full.title(t.cam[cam], a)}>
                        <Sub>{moving ? t.full.movingSub(plan.steps[at - 1]?.moveMaxRo ?? est.test.move_max_ro) : t.full.sub}</Sub>
                    </DrivingHeading>);
            }
            // A stop the driver asked for is not a fault: only a stop condition is red.
            case 'returning': return (
                <DrivingHeading over={byPerson ? (check ? t.finished.overCheck : t.finished.over) : bad(check ? t.stoppedCheck : t.stoppedOver(name(at)))} overTone={byPerson ? 'plain' : 'red'} bar={bar} count={count} title={t.returning}><Sub>{why.because}{t.released}</Sub></DrivingHeading>);
            case 'stopped': return (
                <DrivingHeading over={bad(check ? t.stoppedCheck : t.stoppedOver(name(at)))} overTone="red" bar={bar} count={count} title={why.title}><Sub>{why.what}{backOn ? t.returned : t.notReturned}</Sub></DrivingHeading>);
            case 'lost': return <DrivingHeading over={bad(t.lost.over)} overTone="red" bar={bar} count={count} title={t.lost.title}><Sub>{view.recording ? t.lost.subRecording : t.lost.sub}</Sub></DrivingHeading>;
            case 'finished': return <DrivingHeading over={check ? t.finished.overCheck : t.finished.over} overTone="plain" bar={bar} count={count} title={check ? t.finished.titleCheck : t.finished.title}><Sub>{backOn ? t.returned : t.notReturned}</Sub></DrivingHeading>;
            case 'waiting': return (
                <DrivingHeading over={over} bar={bar} count={count} mark="waiting" title={t.waiting.title}>
                    <Sub>{undone ? t.undone(range([Math.round(undone.rpm[0] / 100) * 100, Math.round(undone.rpm[1] / 100) * 100]), range(undone.ro)) : letGo ? t.waiting[letGo] : t.waiting.first}</Sub>
                </DrivingHeading>);
            default: return <DrivingHeading over={over} bar={bar} count={count} mark="measuring" title={t.measuring}><LiveAngle trace={view.trace} cam={cam} t={t} /></DrivingHeading>;
        }
    })();
    const over_ = screen === 'stopped' || screen === 'finished';
    return (
        <>
            {heading}
            <MapBox><Grid est={est} t={t} cam={cam} full={full} cell={cell} trace={view.recording && screen !== 'returning' && screen !== 'lost' && !over_ ? view.trace : undefined} /></MapBox>
            {over_
                ? <div className="mt-4 shrink-0 max-[899px]:hidden"><Sub>{!check && measuredTo ? t.upTo(measuredTo) : ''}{hasResult(plan, at) ? t.save : t.saveOnly}</Sub></div>
                : screen !== 'returning' && screen !== 'lost' && (
                    <div className="mt-3.5 shrink-0 max-[899px]:hidden">
                        <Legend items={full
                            ? [{ look: { kind: 'visits', n: needPulls, need: needPulls }, text: t.legendDone(needPulls) }, { look: { kind: 'visits', n: 1, need: needPulls }, text: t.legendPart }]
                            : [{ look: { kind: 'visits', n: 3, need: 3 }, text: t.legendDone(progress?.need ?? 3) }, { look: { kind: 'visits', n: 1, need: 2 }, text: t.legendPart }]} />
                    </div>)}
        </>
    );
}

// ---- GRAPH -------------------------------------------------------------------------------------

/** `tried`: the finished try. A car that did not let go the first way is timed from the second, and
 *  the 1.5 s on the graph starts where that clock did. */
function IdleFigure({ trace, tried, t }: { trace: CamTrace; tried?: IdleTry; t: FieldTestText }) {
    const { idle } = useSyncExternalStore(trace.subscribe, trace.get, trace.getServer);
    const later = tried && tried.totalS !== null && tried.rungS !== null ? tried.totalS - tried.rungS : 0;
    return idle ? <IdleGraph points={idle.points} endedAt={idle.endedAt === null ? null : idle.endedAt + later} withinS={WITHIN_S} t={t} /> : <Awaiting>AWAITING CHECK</Awaiting>;
}

/** FIELD TEST's figure in GRAPH: what matters at this moment, one at a time. */
export function VanosFieldTestGraph({ view, tabs, camTest }: Omit<Props, 'estimates'>) {
    const t = FIELD_TEST_TEXT[useDialogLang()];
    const est = tabs.test;
    const { screen, trace } = view;
    const s: FieldTestScreen = screen;
    if (s === 'recording') return <><VanosLiveStrip trace={trace} /><Figure title={t.graph.air} keys={[simKey(t)]}><Awaiting>AWAITING LOG</Awaiting></Figure></>;
    if (s === 'idleMoving') return <><VanosLiveStrip trace={trace} /><Figure title={t.camAngle.intake} keys={[measuredLine(t)]}><IdleFigure trace={trace} t={t} /></Figure></>;
    if (isDriving(s) && camTest.state.plan) {
        const cam = camOfPlan(camTest.state.plan);
        return <><VanosLiveStrip trace={trace} lost={s === 'lost'} /><Figure title={t.camAngle[cam]} keys={angleKeys(t, camTest.state.plan.kind === 'drive' ? null : s === 'following' ? t.graph.checking : t.graph.measuring)}><AngleGraph trace={trace} cam={cam} t={t} /></Figure></>;
    }
    if (s === 'idleTest' || s === 'idleRetry' || s === 'releaseSlow' || s === 'unplugCheck' || s === 'unplugPull' || s === 'unplugReplug' || s === 'unplugLooking' || s === 'unplugFailed' || s === 'followCheck') return <Figure title={t.graph.idle} keys={[measuredLine(t)]}><IdleFigure trace={trace} tried={view.flow.idleTries.at(-1)} t={t} /></Figure>;
    if (s === 'measure' && est) {
        // The line of the map with the most cells to measure, and of those the one with the largest
        // change expected: the one that says most in one figure.
        const go = cellsOf(tabs.order, view.choice).filter(o => o.today.offered).map(o => o.cell);
        const ros = [...new Set(go.map(c => c.ro))];
        const says = (ro: number) => { const line = go.filter(c => c.ro === ro); return line.length * 100 + Math.max(...line.map(c => Math.abs(expectedAt(c)?.hi ?? 0))); };
        const ro = ros.reduce((a, b) => (says(b) > says(a) ? b : a), ros[0] ?? 0);
        const points = go.filter(c => c.ro === ro).sort((a, b) => a.rpm - b.rpm).flatMap(c => {
            const e = expectedAt(c), m = measuredAt(tabs.compared, c)?.meanPct ?? null;
            // A driven cell has no simulated range: its measured value alone, once there is one.
            return e ? [{ rpm: c.rpm, lo: e.lo, hi: e.hi, measured: m }] : m !== null ? [{ rpm: c.rpm, lo: 0, hi: 0, measured: m, noSim: true }] : [];
        });
        const measured = points.some(p => p.measured !== null), simulated = points.some(p => !('noSim' in p));
        const title = `${t.graph.air}　${isFullLoad(ro) ? t.cam.full : `RO ${ro}`}`;
        if (!points.length) return <Figure title={title} keys={[measuredKey(t)]}><Awaiting>AWAITING TEST</Awaiting></Figure>;
        return <Figure title={title} keys={[...(simulated ? [simKey(t)] : []), ...(measured ? [measuredKey(t)] : [])]}><BandGraph points={points} t={t} /></Figure>;
    }
    if (s === 'record' || s === 'nothingToday') return <Figure title={t.graph.air} keys={[simKey(t)]}><Awaiting>AWAITING LOG</Awaiting></Figure>;
    if (s === 'starting') return <Awaiting>STARTING</Awaiting>;
    return <Awaiting>{s === 'bin' ? 'NO BIN' : 'NO TEST'}</Awaiting>;
}
const measuredLine = (t: FieldTestText) => ({ text: t.graph.measured, mark: 'line' as const, color: 'var(--color-slate-100)' });
