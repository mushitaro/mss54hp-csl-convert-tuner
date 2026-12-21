'use client';

import React, { useMemo } from 'react';
import { Check, Download, X } from 'lucide-react';
import { useDialogLang } from '@/hooks/useDialogLang';
import type { VanosEstimate } from '@/lib/vanos/estimate';
import { checkBaseV2 } from '@/lib/vanos/estimateV2';
import { forCarImage, fromEarlierTable, type SessionEstimate } from '@/lib/vanos/notebookEstimate';

/**
 * What the three VANOS tabs (SIMULATION MAP, FIELD TEST, DIFFERENCE) share: which of the session's
 * simulations they read, whether the loaded BIN is the one it was computed on, and the two things a
 * tab says when it has nothing to draw yet (no BIN; a simulation that cannot be read).
 *
 * The simulations are the session's: the PC computes them from the session's car image and adds them
 * to its notebook (lib/vanos/notebookEstimate.ts), so no tab asks for a file and none asks which
 * session one belongs to (operator, 2026-12-18). The newest one computed on this session's car image
 * is used — a version 2 for the maps, the field test and the difference, a version 1 for BASELINE and
 * RESULT, which were built on that format.
 */

export const LABEL = 'text-[10px] font-bold tracking-widest uppercase';

export interface LoadedEstimate {
    /** How the screen names it: "v3" and its title. */
    fileName: string;
    /** sha256 of the file, so "which simulation was this" has one answer. */
    fileSha256: string;
    estimate: VanosEstimate;
}

export type LoadedV2 = Extract<SessionEstimate, { kind: 'v2' }>;

/** The newest version 1 computed on this car image, in the shape BASELINE and RESULT read. */
export function loadedV1(list: readonly SessionEstimate[], carSha256: string | null): LoadedEstimate | null {
    const e = forCarImage(list, carSha256).find(x => x.kind === 'v1');
    return e && e.kind === 'v1' ? { fileName: `v${e.version} ${e.title}`, fileSha256: e.sha256, estimate: e.estimate } : null;
}

/** The newest version 2 computed on this car image — what the three tabs draw. With none, the
 *  newest one NEXT carried from the table before a write (lib/vanos/earlier.ts). */
export function loadedV2(list: readonly SessionEstimate[], carSha256: string | null): LoadedV2 | null {
    const e = forCarImage(list, carSha256).find(x => x.kind === 'v2') ?? fromEarlierTable(list, carSha256).find(x => x.kind === 'v2');
    return e && e.kind === 'v2' ? e : null;
}

/** Whether the BIN on the page is the one the simulation's two VANOS maps were read from. */
export function useBinMatches(sim: LoadedV2 | null, binary: ArrayBuffer | null): boolean | null {
    return useMemo(() => {
        if (!sim || !binary) return null;
        return checkBaseV2(sim.estimate, new Uint8Array(binary)).every(c => !c.outOfImage && c.axesMatch && c.differingBytes === 0);
    }, [sim, binary]);
}

const TEXT = {
    en: {
        sim: 'SIMULATION',
        from: (seq: number) => `from session #${seq}'s BIN`,
        same: 'computed on the loaded BIN\'s VANOS maps',
        sameShort: 'same BIN', differsShort: 'another BIN',
        earlier: (at: string) => `computed on the table before the VANOS write (${at.slice(0, 10)}); the car is compared against that table`,
        earlierShort: 'table before the write',
        earlierLost: 'computed on the table before the VANOS write, which is not kept on this device: nothing is compared',
        differs: 'the loaded BIN\'s VANOS maps are not the ones it was computed on',
        none: 'No simulation in this session yet. The PC computes one from this session\'s BIN and adds it to the notebook; it arrives when the session is opened or synced. Until then only BASE is drawn.',
        elsewhere: (n: number) => `${n === 1 ? 'The simulation' : `${n} simulations`} in this notebook ${n === 1 ? 'was' : 'were'} computed on another BIN, not the one this session's car holds, so ${n === 1 ? 'it is' : 'they are'} not used. Only BASE is drawn.`,
        noBinTitle: 'This session has no BIN yet.',
        noBin: 'A simulation is computed from the session\'s BIN. Connect the cable and read the BIN off the car (READ); then SYNC, and the PC computes from it.',
        read: 'READ the BIN off the car',
        readNeedsLink: 'Connect the cable first.',
        invalid: 'A simulation in the notebook cannot be read:',
    },
    ja: {
        sim: 'シミュレーション',
        from: (seq: number) => `セッション #${seq} の BIN から`,
        same: '計算に使った VANOS マップは、読み込んだ BIN と同じ',
        sameShort: 'BIN は同じ', differsShort: 'BIN が違う',
        earlier: (at: string) => `VANOS を書く前の表（${at.slice(0, 10)}）で計算したもの。車もその表と比べる`,
        earlierShort: '書く前の表',
        earlierLost: 'VANOS を書く前の表で計算したもの。その表がこの端末に残っていないので、比べない',
        differs: '読み込んだ BIN の VANOS マップは、この計算に使ったものではない',
        none: 'このセッションには、まだシミュレーションがありません。PC がこのセッションの BIN から計算して実験ノートに足すと、セッションを開いたときと SYNC のときに取り込みます。それまでは BASE だけを描きます。',
        elsewhere: (n: number) => `実験ノートのシミュレーション（${n} 件）は、このセッションの車の BIN ではない BIN で計算したものなので使いません。BASE だけを描きます。`,
        noBinTitle: 'このセッションには、まだ BIN がありません。',
        noBin: 'シミュレーションは、セッションの BIN から計算します。ケーブルをつないで、現車から BIN を読んでください（READ）。SYNC すると、PC がその BIN から計算します。',
        read: '現車から BIN を読む',
        readNeedsLink: '先にケーブルをつないでください。',
        invalid: '実験ノートのシミュレーションが読めません：',
    },
} as const;

/** One line: which simulation, from which session's BIN, when, and whether the BIN on the page is it. */
export function SimSourceLine({ sim, matches, elsewhere = 0, earlier = null }: { sim: LoadedV2 | null; matches: boolean | null; elsewhere?: number; earlier?: { at: string | null } | null }) {
    const t = TEXT[useDialogLang()];
    if (!sim) return <span className={elsewhere ? 'text-amber-400' : 'text-slate-500'}>{elsewhere ? t.elsewhere(elsewhere) : t.none}</span>;
    const id = sim.estimate.identity;
    return (
        <span className="inline-flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <span className="font-bold tracking-widest text-sky-300">{t.sim} v{sim.version}</span>
            {/* A short screen (a head unit, a phone held sideways) keeps the version and the BIN
                check, and gives the session and the date's line to the grid. */}
            {id.session && <span className="text-slate-400 [@media(max-height:560px)]:hidden">{t.from(id.session.seq)}</span>}
            <span className="font-mono text-slate-500 [@media(max-height:560px)]:hidden">{id.made.slice(0, 10)}</span>
            {earlier && (
                <span className={`inline-flex items-center gap-1 ${earlier.at ? 'text-sky-300' : 'text-amber-400'}`}>
                    <span className="[@media(max-height:560px)]:hidden">{earlier.at ? t.earlier(earlier.at) : t.earlierLost}</span>
                    <span className="hidden [@media(max-height:560px)]:inline">{t.earlierShort}</span>
                </span>
            )}
            {!earlier && matches !== null && (
                <span className={`inline-flex items-center gap-1 ${matches ? 'text-emerald-400' : 'text-amber-400'}`}>
                    {matches ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
                    <span className="[@media(max-height:560px)]:hidden">{matches ? t.same : t.differs}</span>
                    <span className="hidden [@media(max-height:560px)]:inline">{matches ? t.sameShort : t.differsShort}</span>
                </span>
            )}
        </span>
    );
}

/** No BIN: what a simulation is computed from, and the READ that gets it. */
export function NoBinNotice({ onRead }: { onRead: (() => void) | null }) {
    const t = TEXT[useDialogLang()];
    return (
        <div className="mx-auto max-w-md space-y-2 p-4 text-[11px]">
            <p className="text-slate-200">{t.noBinTitle}</p>
            <p className="leading-relaxed text-slate-400">{t.noBin}</p>
            <button
                type="button"
                disabled={!onRead}
                className={`${LABEL} flex min-h-[40px] items-center gap-1.5 text-blue-400 transition hover:text-blue-300 disabled:cursor-not-allowed disabled:text-slate-600`}
                onClick={() => onRead?.()}
            >
                <Download className="h-3 w-3" />{t.read}
            </button>
            {!onRead && <p className="text-slate-500">{t.readNeedsLink}</p>}
        </div>
    );
}

/** A simulation in the notebook that did not parse, with the reasons — never silently dropped. */
export function BadEstimates({ list }: { list: readonly SessionEstimate[] }) {
    const t = TEXT[useDialogLang()];
    const bad = list.filter(e => e.kind === 'bad');
    if (!bad.length) return null;
    return (
        <div className="space-y-1 px-3 py-2 text-[11px] text-red-400">
            <div>{t.invalid}</div>
            <ul className="list-disc pl-4 font-mono text-[10px]">
                {bad.flatMap(b => (b.kind === 'bad' ? b.errors.map(x => <li key={b.entryId + x}>v{b.version}: {x}</li>) : []))}
            </ul>
        </div>
    );
}

/**
 * A segmented choice in the VE tabs' manner (RfKorrTable's STOCK / TUNED / CHANGE %): blue when
 * chosen, slate when not. 28px tall on a wide screen, 40px below 900px, where it is pressed with a
 * thumb (tsunagi-m-mobile §9).
 */
export function Segments<T extends string>({ items, value, onChange, label, mono = false }: {
    items: readonly { id: T; label: string; disabled?: boolean }[];
    value: T;
    onChange: (v: T) => void;
    label: string;
    mono?: boolean;
}) {
    return (
        <div role="group" aria-label={label} className="flex gap-1">
            {items.map(b => (
                <button
                    key={b.id}
                    type="button"
                    disabled={b.disabled}
                    aria-pressed={value === b.id}
                    onClick={() => onChange(b.id)}
                    className={`min-h-[28px] max-[899px]:min-h-[40px] max-[899px]:min-w-[40px] rounded px-2 text-[10px] font-bold ${mono ? 'font-mono' : 'tracking-wider'} transition-colors ${value === b.id
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-800 text-slate-400 hover:text-slate-200 disabled:cursor-not-allowed disabled:text-slate-600 disabled:hover:text-slate-600'}`}
                >
                    {b.label}
                </button>
            ))}
        </div>
    );
}

/** The size a box is laid out at, for SVGs drawn in pixels rather than stretched by a viewBox. */
export function useBoxSize<E extends HTMLElement>(): [React.RefCallback<E>, { w: number; h: number }] {
    const [size, setSize] = React.useState({ w: 0, h: 0 });
    const obs = React.useRef<ResizeObserver | null>(null);
    const ref = React.useCallback((el: E | null) => {
        obs.current?.disconnect();
        if (!el) return;
        const read = () => {
            const r = el.getBoundingClientRect();
            setSize(prev => (Math.abs(prev.w - r.width) < 0.5 && Math.abs(prev.h - r.height) < 0.5 ? prev : { w: r.width, h: r.height }));
        };
        obs.current = new ResizeObserver(read);
        obs.current.observe(el);
        read();
    }, []);
    return [ref, size];
}
