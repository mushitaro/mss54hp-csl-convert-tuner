'use client';

import React from 'react';
import { SkipForward, type LucideIcon } from 'lucide-react';
import { HubProgressRing } from '@/components/HubProgressRing';

/** What the ring shows: the VANOS work's own step, or what the link is busy with. */
export interface HubRing {
    label: string;
    Icon: LucideIcon;
    onClick: () => void;
    disabled: boolean;
    spin: boolean;
    /** A log is running, and pressing ends it. */
    running: boolean;
    /** Drawn as the number inside the ring while bytes move. */
    progress: { percent: number; textClass: string; pulse: boolean } | null;
}

export interface HubNext { label: string; angle: string; lit: boolean; onClick: () => void }

/**
 * The ring of FIELD TEST and DIFFERENCE. One word, and nothing beside it: what a write contains is on
 * DIFFERENCE, so the wings the VE hub has are not here (owner, 2026-12-23).
 */
export function VanosRingButton({ ring }: { ring: HubRing }) {
    const tone = ring.disabled ? 'border-slate-600 text-slate-500 cursor-not-allowed'
        : ring.running ? 'border-amber-400 text-amber-400 hover:bg-slate-800'
            : 'border-blue-500 text-blue-400 hover:bg-slate-800';
    return (
        <div className="relative size-20 shrink-0">
            <span aria-hidden="true" className="absolute -inset-[5px] rounded-full border border-slate-700" />
            <button type="button" onClick={ring.onClick} disabled={ring.disabled}
                className={`relative flex size-20 flex-col items-center justify-center gap-1.5 rounded-full border-2 bg-slate-900 transition active:scale-95 ${tone}`}>
                {ring.progress ? (
                    <span className={`flex items-baseline font-mono font-bold leading-none tabular-nums ${ring.progress.textClass}`}>
                        <span className="text-[22px] tracking-tight">{ring.progress.percent}</span>
                        <span className="ml-0.5 text-[10px]">%</span>
                    </span>
                ) : (
                    <>
                        <ring.Icon className={`size-5 stroke-[1.5] ${ring.spin ? 'animate-spin' : ''}`} />
                        <span className="text-[8px] font-bold uppercase leading-none tracking-widest">{ring.label}</span>
                    </>
                )}
            </button>
            {ring.progress && <HubProgressRing percent={ring.progress.percent} colorClass={ring.progress.textClass} pulse={ring.progress.pulse} />}
        </div>
    );
}

/** The next step, for a person beside the driver. The driver says it. Lit when this step has enough. */
export function VanosNextButton({ next }: { next: HubNext }) {
    return (
        <button type="button" onClick={next.onClick}
            className={`flex min-h-11 items-center gap-1.5 rounded px-5 text-[10px] font-bold uppercase tracking-widest transition-colors ${next.lit ? 'bg-blue-900 text-blue-300' : 'text-slate-500 hover:text-slate-300'}`}>
            <SkipForward className="size-3" />{next.label}<span className="font-mono font-normal normal-case tracking-normal">{next.angle}</span>
        </button>
    );
}

/** The head unit's ring: beside the map whatever the map shows, so it is never a tab away. */
export function VanosSideHub({ ring, notice, next }: { ring: HubRing; notice: { text: string; bad: boolean } | null; next: HubNext | null }) {
    return (
        <aside className="flex min-h-0 flex-col items-center border-l border-slate-800 px-4 py-3.5 [grid-area:1/2]">
            <p className={`flex h-[34px] shrink-0 items-start justify-center overflow-hidden text-center text-[11px] leading-[17px] ${notice?.bad ? 'text-red-400' : 'text-slate-400'}`} title={notice?.text}>
                <span className="line-clamp-2">{notice?.text}</span>
            </p>
            <div className="flex min-h-0 flex-1 items-center justify-center"><VanosRingButton ring={ring} /></div>
            <div className="flex h-[46px] shrink-0 items-center">{next && <VanosNextButton next={next} />}</div>
        </aside>
    );
}
