'use client';

import React from 'react';
import { Check, ChevronRight, Zap } from 'lucide-react';
import { DialogFrame } from '@/components/DialogFrame';
import { useDialogLang } from '@/hooks/useDialogLang';
import type { Cam } from '@/lib/vanos/camCommand';
import { signed } from './fieldTestCells';
import { DIFFERENCE_TEXT } from './differenceText';
import { FIELD_TEST_TEXT } from './fieldTestText';
import { LABEL } from './shared';
import type { WriteSummary } from './differenceCells';

/**
 * What a VANOS write is about to do, before the erase: which map, how many cells, how far, what
 * stays as it is; then what the person has to do. A person presses it, never the assistant.
 */

export interface WriteRequest {
    summary: WriteSummary;
    /** Measured cells the write is made from. Two can stand on one cell of the map. */
    measured: number;
    /** Measured cells of the same cam that are not in the write. */
    left: number;
    /** The other cam has cells to write too: not in this write. */
    later: Cam | null;
    verifyMode: 'full' | 'quick';
    /** PATCH and the switches that go with it stay in the car after this write. */
    patchOn: boolean;
    /** Anything else that is armed, by the name of its row. */
    also: readonly string[];
    boostBaud: number | null;
    android: boolean;
}
export type WriteAnswer = 'write' | 'cancel' | 'cells';

const Rule = () => <div className="h-px shrink-0 bg-slate-800" />;

export function VanosWriteDialog({ ask, onAnswer }: { ask: WriteRequest; onAnswer: (a: WriteAnswer) => void }) {
    const lang = useDialogLang();
    const t = DIFFERENCE_TEXT[lang].write, f = FIELD_TEST_TEXT[lang];
    const { summary: s } = ask;
    const list = lang === 'ja' ? '、' : ', ';
    const range = s.ve.hi - s.ve.lo < 0.5 ? signed(s.ve.hi, 1) : `${signed(s.ve.lo)}〜${signed(s.ve.hi)}`;
    const cams = (['intake', 'exhaust'] as const);
    const one = cams.filter(c => s.cams[c].cells > 0).length === 1;
    const rows: [string, string][] = [
        ...cams.filter(c => s.cams[c].cells > 0).map((c): [string, string] => [t.vanos[c], t.camCells(s.cams[c].cells, s.cams[c].max, one && s.kind === 'change' && ask.measured !== s.cams[c].cells ? ask.measured : null)]),
        ...cams.filter(c => s.cams[c].rpmOut.length > 0).map((c): [string, string] => [`${f.cam[c]} ${t.axis}`, t.axisOf(s.cams[c].rpmOut.map(v => v.toLocaleString('en-US')).join(list), s.cams[c].rpmIn.map(v => v.toLocaleString('en-US')).join(list))]),
        ...(s.ve.cells > 0 ? [[t.ve, s.kind === 'change' ? t.sameRange(range) : t.veCells(s.ve.cells, range)] as [string, string]] : []),
        ...(ask.also.length ? [[t.also, ask.also.join(list)] as [string, string]] : []),
        [t.unchanged, [...cams.filter(c => !s.cams[c].cells).map(c => t.vanos[c]), ...(s.kind === 'change' ? [t.full] : []), ...(s.kind === 'change' && ask.left ? [t.few(ask.left)] : [])].join(list)],
    ];
    const lines = [t.key, t.time[ask.verifyMode], t.then, ...(ask.android ? [t.android] : []), ...(ask.patchOn ? [t.patch] : []), ...(ask.boostBaud ? [t.boost(ask.boostBaud)] : [])];
    const back = s.kind === 'previous' || s.kind === 'beforeTest';
    return (
        <DialogFrame autoHeight closeLabel={t.cancel} icon={<Zap className="size-3.5 text-red-400" />} title={back ? t.titleRestore : t.title}>
            <div className="flex min-h-0 flex-col gap-2 overflow-y-auto min-[900px]:gap-4">
                <p className="text-xs font-bold text-slate-100">{t[s.kind]}</p>
                <dl className="flex flex-col gap-px min-[900px]:gap-1.5">
                    {rows.filter(([, v]) => v).map(([k, v]) => (
                        <div key={k} className="flex gap-3 text-xs leading-[18px] min-[900px]:leading-5">
                            <dt className="w-[92px] shrink-0 text-slate-400">{k}</dt>
                            <dd className="text-slate-200">{v}</dd>
                        </div>
                    ))}
                </dl>
                {s.kind === 'change' && ask.later && <p className="text-xs leading-[18px] min-[900px]:leading-5 text-slate-200">{t.later(f.cam[ask.later])}</p>}
                {back && <p className="text-xs leading-[18px] min-[900px]:leading-5 text-slate-200">{t.restoreNote}</p>}
                <Rule />
                <div className="flex flex-col gap-0.5 text-xs leading-[18px] min-[900px]:leading-5 text-slate-200 min-[900px]:gap-1">{lines.map(x => <p key={x}>{x}</p>)}</div>
                <p className="text-xs text-slate-400">{t.undo}</p>
            </div>
            <div className="mt-3 flex shrink-0 items-center gap-2 border-t border-slate-800 pt-3">
                {s.kind !== 'alphaN' && (
                    <button type="button" onClick={() => onAnswer('cells')} className={`${LABEL} flex items-center gap-1.5 whitespace-nowrap py-3 text-blue-400 transition-colors hover:text-blue-300`}>{t.cells}<ChevronRight className="size-3" /></button>
                )}
                <span className="flex-1" />
                <button type="button" onClick={() => onAnswer('cancel')} className={`${LABEL} rounded px-4 py-3 text-slate-400 transition-colors hover:text-slate-200`}>{t.cancel}</button>
                <button type="button" onClick={() => onAnswer('write')} className={`${LABEL} rounded bg-red-500/15 px-4 py-3 text-red-300 transition-colors hover:bg-red-500/25`}>{t.go}</button>
            </div>
        </DialogFrame>
    );
}

/** The write is in the car: the key, and who connects again. It goes by itself once the link is back. */
export function VanosWrittenDialog({ onClose }: { onClose: () => void }) {
    const t = DIFFERENCE_TEXT[useDialogLang()].done;
    return (
        <DialogFrame autoHeight closeLabel={t.ok} icon={<Check className="size-3.5 text-emerald-400" />} title={t.title}>
            <div className="flex min-h-0 flex-col gap-2.5 overflow-y-auto min-[900px]:gap-4">
                <p className="text-xs font-bold text-slate-100">{t.body}</p>
                <Rule />
                <ol className="flex flex-col gap-1.5 text-xs text-slate-100">{t.steps.map((x, i) => <li key={x} className="flex gap-3 leading-5"><span className="font-mono text-slate-400">{i + 1}</span>{x}</li>)}</ol>
                <Rule />
                <div className="text-xs leading-6"><p className="text-slate-200">{t.voice}</p><p className="text-slate-400">{t.screen}</p></div>
            </div>
            <div className="mt-3 flex shrink-0 justify-end border-t border-slate-800 pt-3">
                <button type="button" onClick={onClose} className={`${LABEL} rounded bg-blue-500/15 px-4 py-3 text-blue-300 transition-colors hover:bg-blue-500/25`}>{t.ok}</button>
            </div>
        </DialogFrame>
    );
}
