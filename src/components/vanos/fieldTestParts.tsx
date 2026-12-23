'use client';

import React from 'react';
import { Check, Lock, TriangleAlert } from 'lucide-react';
import { LABEL } from './shared';

/** The pieces FIELD TEST and DIFFERENCE are laid out with. The gaps are the approved boards'. */

/** The pane: its padding on top of the tab area's own (16 at the sides, 8 above and below), and a
 *  column whose map takes the height that is left. */
export function Pane({ children }: { children: React.ReactNode }) {
    return (
        <div className="flex h-full w-full flex-col overflow-y-auto px-1 pb-1 pt-2 text-slate-300 min-[900px]:px-3 min-[900px]:pb-4 min-[900px]:pt-5">
            {children}
        </div>
    );
}

/** The box the map stands in: as tall as is left, never so short that a row cannot be read. */
export function MapBox({ children }: { children: React.ReactNode }) {
    return <div className="mt-2 min-h-[176px] shrink grow-0 basis-[520px] min-[900px]:mt-6">{children}</div>;
}

export function Title({ children }: { children: React.ReactNode }) {
    return <h2 className="text-[22px] font-bold leading-7 text-slate-100">{children}</h2>;
}

export function Sub({ children }: { children: React.ReactNode }) {
    return <p className="text-xs leading-[1.7] text-slate-300">{children}</p>;
}

/** What this is, what to know, and one line more. */
export function Heading({ over, title, sub }: { over: string; title: string; sub?: string }) {
    return (
        <header className="flex shrink-0 flex-col gap-1 min-[900px]:gap-2">
            <span className={`${LABEL} text-slate-400`}>{over}</span>
            <Title>{title}</Title>
            {sub && <Sub>{sub}</Sub>}
        </header>
    );
}

export type RowState = 'done' | 'failed' | 'now' | 'later';

/** The checks of the test in the order they are made. */
export function CheckList({ rows }: { rows: readonly { state: RowState; text: string; value: string }[] }) {
    return (
        <ul className="mt-3.5 max-w-[620px] shrink-0 min-[900px]:mt-7">
            {rows.map(r => (
                <li key={r.text} className="flex min-h-[38px] items-center gap-3 min-[900px]:min-h-12">
                    <span className="inline-flex w-3.5 justify-center">
                        {r.state === 'done' ? <Check className="size-3.5 text-emerald-500" />
                            : r.state === 'failed' ? <TriangleAlert className="size-3.5 text-red-400" />
                                : <span aria-hidden="true" className={`size-2.5 rounded-full border-2 ${r.state === 'now' ? 'border-blue-400' : 'border-slate-600'}`} />}
                    </span>
                    <span className="flex-1 text-xs text-slate-200">{r.text}</span>
                    <span className={`whitespace-nowrap ${r.state === 'now' ? 'text-xs font-bold text-blue-400' : `font-mono text-[11px] font-bold ${r.state === 'failed' ? 'text-red-400' : r.state === 'later' ? 'text-slate-500' : 'text-slate-100'}`}`}>{r.value}</span>
                </li>
            ))}
        </ul>
    );
}

export interface Choice<T extends string> { id: T; label: string; short?: string; count?: number; locked?: boolean; title?: string }

/** Which cam, or which reason: words in a row, the chosen one blue. A choice not open yet has a lock. */
export function Choices<T extends string>({ items, value, onChange, label }: {
    items: readonly Choice<T>[]; value: T; onChange: (v: T) => void; label: string;
}) {
    return (
        <div role="group" aria-label={label} className="flex min-w-0">
            {items.map(it => (
                <button key={it.id} type="button" disabled={it.locked} aria-pressed={value === it.id} title={it.title} onClick={() => onChange(it.id)}
                    className={`flex min-h-11 items-center gap-1.5 whitespace-nowrap pr-3.5 text-xs font-bold transition-colors min-[900px]:pr-[18px] ${value === it.id ? 'text-blue-400' : 'text-slate-500 enabled:hover:text-slate-300 disabled:cursor-not-allowed'}`}>
                    {it.short ? <><span className="max-[899px]:hidden">{it.label}</span><span className="min-[900px]:hidden">{it.short}</span></> : it.label}
                    {it.count !== undefined && <span className="font-mono text-[11px] font-normal">{it.count}</span>}
                    {it.locked && <Lock className="size-[11px]" />}
                </button>
            ))}
        </div>
    );
}

/** A quiet way to another view of the same map. */
export function TextAction({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
    return (
        <button type="button" onClick={onClick} className={`${LABEL} flex min-h-11 items-center gap-1.5 whitespace-nowrap text-slate-400 transition-colors hover:text-slate-200`}>
            {children}
        </button>
    );
}

/** Which step of how many. Red is the one that was stopped. */
export function StepBar({ of, at, stopped = false }: { of: number; at: number; stopped?: boolean }) {
    return (
        <span aria-hidden="true" className="flex items-center gap-1">
            {Array.from({ length: of }, (_, i) => i + 1).map(i => (
                <span key={i} className={`h-1 w-7 rounded-[2px] max-[899px]:w-5 ${i === at ? (stopped ? 'bg-red-400' : 'bg-blue-400') : i < at ? 'bg-blue-500' : 'bg-slate-700'}`} />
            ))}
        </span>
    );
}

/** The heading while driving: the step, how far it is, and the one state in large letters. */
export function DrivingHeading({ over, overTone = 'blue', bar, count, mark, title, children }: {
    over: React.ReactNode;
    overTone?: 'blue' | 'red' | 'plain';
    bar?: React.ReactNode;
    /** "7 / 17" and its unit. */
    count?: { text: string; unit: string } | null;
    mark?: 'measuring' | 'waiting' | 'done' | null;
    title: string;
    /** The line under it: its height is kept whether or not it says anything. */
    children?: React.ReactNode;
}) {
    return (
        <header className="flex shrink-0 flex-col gap-1 min-[900px]:gap-2">
            <div className="flex items-center gap-3">
                <span className={`flex items-center gap-2 whitespace-nowrap text-[10px] font-bold tracking-[0.05em] ${overTone === 'red' ? 'text-red-400' : overTone === 'blue' ? 'text-blue-400' : 'text-slate-400'}`}>{over}</span>
                {bar}
                {count && (
                    <span className="ml-auto flex items-center gap-1 whitespace-nowrap">
                        <span className="font-mono text-[11px] font-bold text-slate-100">{count.text}</span>
                        <span className="text-[11px] text-slate-400">{count.unit}</span>
                    </span>
                )}
            </div>
            <div className="flex items-center gap-2.5" aria-live="polite">
                {mark === 'measuring' && <span aria-hidden="true" className="size-3 shrink-0 rounded-full bg-amber-400 motion-safe:animate-pulse" />}
                {mark === 'waiting' && <span aria-hidden="true" className="size-3 shrink-0 rounded-full border-2 border-slate-500" />}
                {mark === 'done' && <Check aria-hidden="true" className="size-[18px] shrink-0 text-emerald-500" />}
                <Title>{title}</Title>
            </div>
            <div className="flex min-h-5 items-center">{children}</div>
        </header>
    );
}
