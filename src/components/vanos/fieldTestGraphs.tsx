'use client';

import React, { useSyncExternalStore } from 'react';
import type { Cam } from '@/lib/vanos/camCommand';
import { degKwToDisplay } from '@/lib/vanos/estimate';
import type { CamTrace } from './camTrace';
import type { FieldTestText } from './fieldTestText';
import { LABEL, useBoxSize } from './shared';
import { signed } from './fieldTestCells';

/** GRAPH's figures for the VANOS test. Drawn in pixels at the size of their box. */

const INK = { blue: 'var(--color-blue-500)', violet: 'var(--color-indigo-400)', white: 'var(--color-slate-100)', map: 'var(--color-slate-600)', line: 'var(--color-slate-800)', zero: 'var(--color-slate-700)', axis: 'var(--color-slate-400)', quiet: 'var(--color-slate-500)', red: 'var(--color-red-400)', grey: 'var(--color-slate-400)' };
const L = 46;

/** A figure: what it shows at the left, what the lines are at the right. */
export function Figure({ title, keys, children }: { title: string; keys?: readonly Key[]; children: React.ReactNode }) {
    return (
        <section aria-label={title} className="flex h-full min-h-0 w-full flex-col gap-2 px-5 pt-3 min-[900px]:gap-3 min-[900px]:pt-6">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <span className={`${LABEL} text-slate-400`}>{title}</span>
                {keys && <span className="flex flex-wrap items-center gap-x-3.5">{keys.map(k => <KeyMark key={k.text} k={k} />)}</span>}
            </div>
            <div className="min-h-0 flex-1">{children}</div>
        </section>
    );
}

export interface Key { text: string; mark: 'line' | 'area' | 'dot'; color: string }
function KeyMark({ k }: { k: Key }) {
    return (
        <span className="flex items-center gap-1.5 whitespace-nowrap text-[11px] text-slate-400">
            <span aria-hidden="true" className={k.mark === 'line' ? 'h-0.5 w-[18px]' : k.mark === 'dot' ? 'size-2.5 rounded-full' : 'size-2.5 rounded-[2px]'} style={{ background: k.color }} />{k.text}
        </span>
    );
}
export const simKey = (t: FieldTestText): Key => ({ text: t.graph.sim, mark: 'area', color: 'rgba(10, 155, 219, 0.6)' });
export const measuredKey = (t: FieldTestText): Key => ({ text: t.graph.measured, mark: 'dot', color: INK.white });
export const angleKeys = (t: FieldTestText, shade: string | null): Key[] => [
    { text: t.graph.map, mark: 'line', color: INK.map }, { text: t.graph.measured, mark: 'line', color: INK.white },
    ...(shade ? [{ text: shade, mark: 'area' as const, color: 'rgba(155, 132, 232, 0.35)' }] : []),
];

export function Awaiting({ children }: { children: string }) {
    return <div className="flex h-full items-center justify-center font-mono text-[11px] text-slate-500">{children}</div>;
}

export interface BandPoint {
    rpm: number; lo: number; hi: number; measured: number | null;
    /** A cell the simulation has no value for (a driven cell): only what the car measured is drawn. */
    noSim?: boolean;
    /** The version before, drawn in grey behind this one. */
    was?: { lo: number; hi: number } | null;
}

/** The air change along one RO: the simulation's range, and what the car measured as dots. */
export function BandGraph({ points, t }: { points: readonly BandPoint[]; t: FieldTestText }) {
    const [ref, { w, h: full }] = useBoxSize<HTMLDivElement>();
    const h = Math.min(full, 330);
    const all = points.flatMap(p => [...(p.noSim ? [] : [p.lo, p.hi]), ...(p.was ? [p.was.lo, p.was.hi] : []), ...(p.measured === null ? [] : [p.measured])]);
    const step = Math.max(...all.map(Math.abs), 0) > 12 ? 5 : 2;
    const top = Math.max(step, Math.ceil(Math.max(0, ...all) / step) * step), low = Math.min(0, Math.floor(Math.min(0, ...all) / step) * step);
    const lines: number[] = [];
    for (let v = low; v <= top; v += step) lines.push(v);
    const r0 = points[0]?.rpm ?? 0, r1 = points.at(-1)?.rpm ?? 1;
    const X = (rpm: number) => (points.length < 2 ? (L + w) / 2 : L + 18 + (w - L - 60) * (rpm - r0) / (r1 - r0));
    const Y = (v: number) => 16 + (h - 46) * (1 - (v - low) / (top - low));
    const band = (ps: readonly { rpm: number; lo: number; hi: number }[], fill: string, opacity: number) => (ps.length === 1
        ? <rect x={X(ps[0].rpm) - 14} width={28} y={Y(ps[0].hi)} height={Math.max(2, Y(ps[0].lo) - Y(ps[0].hi))} fill={fill} fillOpacity={opacity} />
        : <polygon fill={fill} fillOpacity={opacity} points={[...ps.map(p => `${X(p.rpm)},${Y(p.hi)}`), ...[...ps].reverse().map(p => `${X(p.rpm)},${Y(p.lo)}`)].join(' ')} />);
    return (
        <div ref={ref} className="h-full">
            {w > 0 && h > 60 && points.length > 0 && (
                <svg role="img" aria-label={t.graph.airAria} width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="block">
                    {lines.map(v => (
                        <g key={v}>
                            <line x1={L} x2={w} y1={Y(v)} y2={Y(v)} stroke={v === 0 ? INK.zero : INK.line} />
                            <text x={L - 10} y={Y(v) + 4} textAnchor="end" fill={INK.axis} className="font-mono" fontSize={11}>{signed(v)} %</text>
                        </g>
                    ))}
                    {points.some(p => p.was) && band(points.flatMap(p => (p.was ? [{ rpm: p.rpm, ...p.was }] : [])), INK.grey, 0.35)}
                    {points.some(p => !p.noSim) && band(points.filter(p => !p.noSim), INK.blue, 0.4)}
                    {points.map((p, i) => (
                        <g key={p.rpm}>
                            {/* Two lines closer than a label is wide share one: the outer ones win. */}
                            {(i === 0 || i === points.length - 1 || (X(p.rpm) - X(points[i - 1].rpm) > 44 && X(r1) - X(p.rpm) > 44)) && (
                                <text x={X(p.rpm)} y={h - 8} textAnchor="middle" fill="var(--color-slate-300)" className="font-mono" fontSize={11}>{p.rpm.toLocaleString('en-US')}</text>)}
                            {p.measured !== null && <circle cx={X(p.rpm)} cy={Y(p.measured)} r={5} fill={INK.white} />}
                        </g>
                    ))}
                </svg>
            )}
        </div>
    );
}

/** The cam over the last minute: the car's map in grey, the measured angle in white, violet where the app commanded. */
export function AngleGraph({ trace, cam, t }: { trace: CamTrace; cam: Cam; t: FieldTestText }) {
    const { points, stoppedAt } = useSyncExternalStore(trace.subscribe, trace.get, trace.getServer);
    const [ref, { w, h: full }] = useBoxSize<HTMLDivElement>();
    const h = Math.min(full, 330);
    const now = points.at(-1)?.t ?? 0;
    const deg = (kw: number | null) => (kw === null ? null : degKwToDisplay(cam, kw));
    const actual = points.map(p => ({ t: p.t, v: deg(p[cam]) }));
    const map = points.map(p => ({ t: p.t, v: deg(cam === 'intake' ? p.mapIntake : p.mapExhaust) }));
    const vs = [...actual, ...map].map(p => p.v).filter((v): v is number => v !== null);
    const mid = vs.length ? (Math.min(...vs) + Math.max(...vs)) / 2 : 95;
    const half = Math.max(17.5, vs.length ? (Math.max(...vs) - Math.min(...vs)) / 2 + 4 : 0);
    const lo = mid - half, hi = mid + half;
    const T = 14, B = 26;
    const X = (s: number) => L + (w - L - 4) * (1 - (now - s) / 60);
    const Y = (v: number) => T + (h - T - B) * (1 - (v - lo) / (hi - lo));
    const line = (ps: { t: number; v: number | null }[]) => ps.filter(p => p.v !== null && now - p.t <= 60).map(p => `${X(p.t).toFixed(1)},${Y(p.v!).toFixed(1)}`).join(' ');
    const gap = hi - lo > 50 ? 20 : 10;
    const ticks: number[] = [];
    for (let v = Math.ceil((lo + 2) / gap) * gap; v < hi - 1; v += gap) ticks.push(v);
    const spans: [number, number][] = [];
    points.forEach((p, i) => {
        if (!p.commanding || now - p.t > 60) return;
        const last = spans.at(-1);
        if (last && i > 0 && points[i - 1].commanding) last[1] = p.t; else spans.push([p.t, p.t]);
    });
    return (
        <div ref={ref} className="h-full">
            {w > 0 && h > 60 && (
                <svg role="img" aria-label={t.graph.angleAria} width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="block">
                    {ticks.map(v => (
                        <g key={v}>
                            <line x1={L} x2={w} y1={Y(v)} y2={Y(v)} stroke={INK.line} />
                            <text x={L - 10} y={Y(v) + 4} textAnchor="end" fill={INK.axis} className="font-mono" fontSize={11}>{v}°</text>
                        </g>
                    ))}
                    {spans.map(([a, b]) => <rect key={a} x={X(a)} width={Math.max(2, X(b) - X(a))} y={T} height={h - T - B} fill={INK.violet} fillOpacity={0.14} />)}
                    <polyline points={line(map)} fill="none" stroke={INK.map} strokeWidth={1.5} />
                    <polyline points={line(actual)} fill="none" stroke={INK.white} strokeWidth={1.5} />
                    {stoppedAt !== null && now - stoppedAt <= 60 && <line x1={X(stoppedAt)} x2={X(stoppedAt)} y1={T} y2={h - B} stroke={INK.red} strokeWidth={1.5} />}
                    <text x={L} y={h - 6} fill={INK.quiet} className="font-mono" fontSize={11}>-60 s</text>
                    <text x={w - 4} y={h - 6} textAnchor="end" fill={INK.quiet} className="font-mono" fontSize={11}>0</text>
                </svg>
            )}
        </div>
    );
}

export interface IdleTracePoint { t: number; deg: number }
/** The parked test: how far the cam moved, when the command ended, and the 1.5 s it has to return in. */
export function IdleGraph({ points, endedAt, withinS, t }: { points: readonly IdleTracePoint[]; endedAt: number | null; withinS: number; t: FieldTestText }) {
    const [ref, { w, h: full }] = useBoxSize<HTMLDivElement>();
    const h = Math.min(full, 330);
    const span = Math.max(12, points.at(-1)?.t ?? 0);
    const vs = points.map(p => p.deg);
    const down = vs.length > 0 && Math.min(...vs) < -2;
    const lo = down ? -7 : -1, hi = down ? 1 : 7;
    const T = 14, B = 26;
    const X = (s: number) => L + (w - L - 4) * s / span;
    const Y = (v: number) => T + (h - T - B) * (1 - (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo));
    return (
        <div ref={ref} className="h-full">
            {w > 0 && h > 60 && (
                <svg role="img" aria-label={t.graph.idleAria} width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="block">
                    {[0, down ? -5 : 5].map(v => (
                        <g key={v}>
                            <line x1={L} x2={w} y1={Y(v)} y2={Y(v)} stroke={INK.line} />
                            <text x={L - 10} y={Y(v) + 4} textAnchor="end" fill={INK.axis} className="font-mono" fontSize={11}>{signed(v)}°</text>
                        </g>
                    ))}
                    {endedAt !== null && (
                        <>
                            <rect x={X(endedAt)} width={X(endedAt + withinS) - X(endedAt)} y={T} height={h - T - B} fill={INK.blue} fillOpacity={0.16} />
                            <text x={X(endedAt + withinS) + 8} y={T + 14} fill={INK.axis} fontSize={11}>{t.graph.within}</text>
                        </>
                    )}
                    <polyline points={points.map(p => `${X(p.t).toFixed(1)},${Y(p.deg).toFixed(1)}`).join(' ')} fill="none" stroke={INK.white} strokeWidth={1.5} />
                    <text x={L} y={h - 6} fill={INK.quiet} className="font-mono" fontSize={11}>0 s</text>
                    <text x={w - 4} y={h - 6} textAnchor="end" fill={INK.quiet} className="font-mono" fontSize={11}>{Math.round(span)} s</text>
                </svg>
            )}
        </div>
    );
}

/** The four values the test is stopped on, over the graph while the car is driven. */
export function VanosLiveStrip({ trace, lost = false }: { trace: CamTrace; lost?: boolean }) {
    const { points, stoppedAt } = useSyncExternalStore(trace.subscribe, trace.get, trace.getServer);
    const last = points.at(-1) ?? null;
    // With the link gone the last sample is not what the car does now: dashes until one comes again.
    const s = last && !(lost && stoppedAt !== null && last.t <= stoppedAt) ? last.sample : null;
    const f = (v: number | undefined, d: number, unit = '') => (typeof v === 'number' && Number.isFinite(v) ? `${v.toFixed(d)}${unit}` : '—');
    const trims = [s?.stft1, s?.stft2].filter((v): v is number => typeof v === 'number');
    const cells = [
        { label: 'RPM', value: s ? Math.round(s.rpm ?? 0).toLocaleString('en-US') : '—', tone: 'text-blue-400' },
        { label: 'RO %', value: f(s?.rawLoad, 1), tone: 'text-blue-400' },
        { label: 'EGT', value: f(s?.exhaustTemp, 0, ' ℃'), tone: 'text-red-300' },
        { label: 'λ INT', value: trims.length ? (trims.reduce((a, b) => a + b, 0) / trims.length).toFixed(3) : '—', tone: 'text-amber-400' },
    ];
    return (
        <div className="grid shrink-0 grid-cols-4 gap-x-2 px-5 pt-3">
            {cells.map(c => (
                <div key={c.label} className="flex flex-col gap-1 leading-none">
                    <span className="text-[8px] font-bold tracking-widest text-slate-400">{c.label}</span>
                    <span className={`font-mono text-[11px] font-bold ${s ? c.tone : 'text-slate-500'}`}>{c.value}</span>
                </div>
            ))}
        </div>
    );
}
