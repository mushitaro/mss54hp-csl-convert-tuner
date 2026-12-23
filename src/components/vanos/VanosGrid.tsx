'use client';

import React from 'react';
import { LABEL } from './shared';

/**
 * The one map of the VANOS test: engine speed across, RO down. It stands in the same place before,
 * during and after a drive, and only what the cells say changes — so the eye that learned where
 * 3,100 rpm at RO 15 is does not have to learn it again.
 */

export type CellLook =
    /** Nothing here. */
    | { kind: 'empty' }
    /** Driven, not measured. `quiet` while something else is being read. */
    | { kind: 'driven'; quiet?: boolean }
    /** Steady passes so far in a drive that is recording. */
    | { kind: 'passes'; n: number }
    /** Blue: a cell to measure, or one that can be written. */
    | { kind: 'value'; text: string; fresh?: boolean }
    /** Visits so far at the step, of those it needs. */
    | { kind: 'visits'; n: number; need: number }
    /** Not possible now, for the reason that is chosen. */
    | { kind: 'not' }
    /** Measured and not writable. */
    | { kind: 'dash' };

const ICE = (a: number) => `rgba(143, 216, 242, ${a.toFixed(2)})`;

function look(c: CellLook): { text: string; className: string; style?: React.CSSProperties } {
    switch (c.kind) {
        case 'empty': return { text: '', className: '' };
        case 'driven': return { text: '', className: c.quiet ? 'bg-slate-900' : 'bg-slate-800' };
        case 'passes': return { text: String(c.n), className: 'text-slate-100', style: { background: ICE(Math.min(0.1 + 0.09 * c.n, 0.5)) } };
        case 'value': return { text: c.text, className: `bg-blue-900 text-blue-200 ${c.fresh ? 'ring-[1.5px] ring-inset ring-amber-400' : ''}` };
        case 'visits': {
            if (c.n <= 0) return { text: '0', className: 'bg-slate-800 text-slate-200' };
            if (c.n >= c.need) return { text: String(c.n), className: 'text-slate-950', style: { background: ICE(0.62) } };
            return { text: String(c.n), className: 'text-slate-200', style: { background: ICE((0.42 * c.n) / c.need) } };
        }
        case 'not': return { text: '', className: 'bg-slate-900 ring-[1.5px] ring-inset ring-amber-400' };
        case 'dash': return { text: '–', className: 'bg-slate-900 text-slate-500' };
    }
}

interface Props {
    rpm: readonly number[];
    /** The row labels, top to bottom, as shown. */
    rows: readonly string[];
    cell: (row: number, col: number) => CellLook;
    /** Where the engine is now, or the cell that is open. */
    current?: { row: number; col: number } | null;
    onPress?: (row: number, col: number) => void;
    label: string;
    corner: string;
}

export function VanosGrid({ rpm, rows, cell, current, onPress, label, corner }: Props) {
    return (
        <div role="table" aria-label={label}
            className="grid h-full min-h-0 w-full max-w-[834px] content-start gap-[2px] min-[900px]:gap-[3px]"
            style={{
                gridTemplateColumns: `44px repeat(${rpm.length}, minmax(0, 1fr))`,
                gridTemplateRows: `minmax(16px, 30px) repeat(${rows.length}, minmax(14px, 46px))`,
            }}>
            <div role="row" className="contents">
                <span role="columnheader" className={`${LABEL} flex items-center text-slate-400`}>{corner}</span>
                {rpm.map(v => <span key={v} role="columnheader" className="flex items-center justify-center font-mono text-[11px] text-slate-400">{v.toLocaleString('en-US')}</span>)}
            </div>
            {rows.map((r, row) => (
                <div key={r} role="row" className="contents">
                    <span role="rowheader" className="flex items-center font-mono text-[11px] text-slate-400">{r}</span>
                    {rpm.map((v, col) => {
                        const c = cell(row, col);
                        const l = look(c);
                        const here = current?.row === row && current.col === col;
                        const cls = `flex min-w-0 items-center justify-center rounded-[3px] font-mono text-[11px] font-bold leading-none ${l.className} ${here ? 'outline-2 outline-slate-100' : ''}`;
                        const press = onPress && (c.kind === 'value' || c.kind === 'dash') ? () => onPress(row, col) : null;
                        return press
                            ? <button key={v} type="button" onClick={press} aria-pressed={here} aria-label={`${v} rpm, RO ${r}, ${l.text}`} className={`${cls} cursor-pointer hover:brightness-125`} style={l.style}>{l.text}</button>
                            : <span key={v} role="cell" className={cls} style={l.style}>{l.text}</span>;
                    })}
                </div>
            ))}
        </div>
    );
}

/** What the colours of the map mean. One swatch and a few words each. */
export function Legend({ items }: { items: readonly { look: CellLook; text: string }[] }) {
    return (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {items.map(({ look: c, text }) => {
                const l = look(c);
                return (
                    <span key={text} className="flex items-center gap-1.5 text-[11px] leading-4 text-slate-400">
                        <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-[2px] ${l.className}`} style={l.style} />{text}
                    </span>
                );
            })}
        </div>
    );
}
