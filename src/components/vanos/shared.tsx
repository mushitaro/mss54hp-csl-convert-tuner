'use client';

import React, { useMemo } from 'react';
import { useDialogLang } from '@/hooks/useDialogLang';
import type { VanosEstimate } from '@/lib/vanos/estimate';
import { checkBaseV2 } from '@/lib/vanos/estimateV2';
import { forCarImage, fromEarlierTable, type SessionEstimate } from '@/lib/vanos/notebookEstimate';

/**
 * What the three VANOS tabs (SIMULATION MAP, FIELD TEST, DIFFERENCE) share: which of the session's
 * simulations they read, whether the loaded BIN is the one it was computed on, and what a tab says of
 * a simulation that cannot be read.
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
    en: { invalid: 'A simulation in the notebook cannot be read:' },
    ja: { invalid: '実験ノートのシミュレーションが読めません：' },
} as const;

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
