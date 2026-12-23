'use client';

import React, { useState } from 'react';
import { Crosshair } from 'lucide-react';
import { DialogFrame } from '@/components/DialogFrame';
import { useDialogLang } from '@/hooks/useDialogLang';
import type { VanosFlow } from '@/hooks/useVanosFlow';
import { FIELD_TEST_TEXT } from './fieldTestText';
import { planChanges } from './fieldTestCells';
import { LABEL } from './shared';

/**
 * What is about to happen, before the app moves a cam: which cam, where, when, and what ends it.
 *
 * The assistant puts it up, reads it out and asks; the driver's "yes" starts it (owner, 2026-12-23:
 * 「音声で確認できるようにして。運転中にボタン押す回数増えるのは危ない。」). START is the same
 * call for a person at the screen. Two answers, so no X and no backdrop close.
 */
export function VanosStartDialog({ flow }: { flow: VanosFlow }) {
    const t = FIELD_TEST_TEXT[useDialogLang()];
    const [refused, setRefused] = useState<string | null>(null);
    const p = flow.prepared;
    if (!p) return null;

    const d = t.dialog;
    const full = !!p.fullLoad;
    const cam = t.cam[p.cam];
    const rows: [string, string][] = ((): [string, string][] => {
        switch (p.kind) {
            case 'idleTest': return [
                ...(p.clearsAdaptations ? [[d.before, d.clears] as [string, string]] : []),
                [d.cam, d.idleMove],
                ...(p.way === 'diagnosticEnded' ? [[d.release, d.releaseDiag] as [string, string]] : []),
                [d.check, d.idleCheck], [d.where, d.idleWhere]];
            case 'unplugCheck': return [[d.cam, d.unplugMove], [d.steps, d.unplugSteps], [d.check, d.unplugCheck], [d.where, d.idleWhere]];
            case 'followCheck': return [[d.cam, d.only(cam) + d.sameAngle], [d.check, d.followCheck], [d.how, d.followHow]];
            case 'measure': return [
                [d.cam, d.only(cam) + (p.plan ? planChanges(p.plan).map(c => c ?? t.now).join(' → ') : '')],
                [d.cells, full ? d.fullCells((p.plan?.steps[0]?.at?.rpm ?? 0).toLocaleString('en-US')) : d.cellsOf(p.cells)],
                [d.timing, full ? d.timingFull : d.timingOf]];
        }
    })();
    const title = { idleTest: d.idleTitle, unplugCheck: d.unplugTitle, followCheck: d.followTitle, measure: d.measureTitle }[p.kind];
    // Pulling the cable is this check, so the lost connection (the last of the list) does not end it.
    const stopsOf = (all: readonly string[]) => (p.kind === 'unplugCheck' ? all.slice(0, -1) : all);
    // The dialog goes as soon as the test is on its way (the screen under it says so); it stays only
    // for a refusal that can be put right here, such as a cable that is not connected.
    const start = async () => {
        const r = await flow.start();
        if (!r.ok) setRefused(r.message);
    };

    return (
        <DialogFrame autoHeight closeLabel={d.cancel} icon={<Crosshair className="size-3.5 text-blue-400" />}
            title={title}>
            <div className="flex min-h-0 flex-col gap-2 overflow-y-auto min-[900px]:gap-4">
                <dl className="flex flex-col gap-px min-[900px]:gap-1.5">
                    {rows.map(([k, v]) => (
                        <div key={k} className="flex gap-3 text-xs leading-5">
                            <dt className="w-[92px] shrink-0 text-slate-400">{k}</dt>
                            <dd className="text-slate-200">{v}</dd>
                        </div>
                    ))}
                </dl>
                <div className="h-px shrink-0 bg-slate-800" />
                <div className="flex flex-col gap-1 min-[900px]:gap-1.5">
                    <span className={`${LABEL} text-slate-300`}>{p.kind === 'measure' ? d.stopHead : d.stopHeadCheck}</span>
                    <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs leading-5 text-slate-300 max-[899px]:hidden">{stopsOf(d.stops).map(x => <li key={x}>{x}</li>)}</ul>
                    <ul className="grid grid-cols-3 gap-x-4 text-xs leading-5 text-slate-300 max-[560px]:grid-cols-1 min-[900px]:hidden">{stopsOf(d.stopsShort).map(x => <li key={x}>{x}</li>)}</ul>
                </div>
                {p.kind === 'measure' && (p.plan?.leftOut?.length ?? 0) > 0 && (
                    <details className="text-xs leading-5 text-slate-400">
                        <summary className="cursor-pointer">{d.leftOut}（{p.plan!.leftOut!.length}）</summary>
                        {p.plan!.leftOut!.map(x => <p key={x}>{x}</p>)}
                    </details>
                )}
                <p className="text-xs text-slate-400">{d.gauges}</p>
            </div>
            <div className="mt-3 flex shrink-0 items-center gap-2 border-t border-slate-800 pt-3">
                <p className={`flex-1 text-xs ${refused ? 'text-red-300' : 'text-slate-200'}`} role={refused ? 'alert' : undefined}>{refused ?? d.voice}</p>
                <button type="button" onClick={flow.cancel} className={`${LABEL} rounded px-4 py-3 text-slate-400 transition-colors hover:text-slate-200`}>{d.cancel}</button>
                <button type="button" onClick={() => void start()} className={`${LABEL} rounded bg-blue-500/15 px-4 py-3 text-blue-300 transition-colors hover:bg-blue-500/25`}>{d.start}</button>
            </div>
        </DialogFrame>
    );
}
