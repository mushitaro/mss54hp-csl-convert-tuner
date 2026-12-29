'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DisclaimerDialog } from '@/components/DisclaimerDialog';
import { useDialogLang } from '@/hooks/useDialogLang';
import { useDisclaimer } from '@/hooks/useDisclaimer';
import { useGateStatus } from '@/hooks/useGateStatus';
import { useIsPreviewBuild } from '@/lib/build-variant';
import { addressesFromGraph, setAddresses } from '@/lib/material/addresses';
import { DefinitionsMissing, loadGraph } from '@/lib/material/load';
import { syncOwnDevices } from '@/lib/material/ownDevices';
import { reauthHref } from '@/lib/session-sync/owner-sync';
import { DefinitionSetup } from './DefinitionSetup';

/**
 * Opens the app once this device holds the definitions. Only in a build that carries none.
 *
 * In front of the whole app rather than each control: reading an image, writing one and PRACTICE
 * all go through the same addresses, so without them there is no part that works by itself, and a
 * half-working screen would only move the question to the garage. It is answered once per device.
 *
 * The first-run dialog comes up here when it is due, because an account's own copy may not be asked
 * for until the notice has been confirmed (lib/session-sync/preview-notice.ts).
 */
const TEXT = {
    ja: { signIn: '端末どうしで定義を揃える設定のアカウントなら、サインインすると届きます。', failed: (m: string) => `定義を読めませんでした：${m}` },
    en: { signIn: 'If your account is set to keep its devices alike, signing in brings the definitions here.', failed: (m: string) => `The definitions could not be read: ${m}` },
};

type State = { is: 'reading' } | { is: 'missing' } | { is: 'ready' } | { is: 'failed'; why: string };

export function DefinitionsGate({ children }: { children: (guideDue: boolean) => React.ReactNode }) {
    const t = TEXT[useDialogLang()];
    const [state, setState] = useState<State>({ is: 'reading' });
    const [guideDue, setGuideDue] = useState(false);
    const disclaimer = useDisclaimer();
    const gate = useGateStatus(useIsPreviewBuild());

    const read = useCallback(async () => {
        try {
            setAddresses(addressesFromGraph(await loadGraph()));
            setState({ is: 'ready' });
        } catch (e) {
            setState(e instanceof DefinitionsMissing ? { is: 'missing' } : { is: 'failed', why: (e as Error).message });
        }
    }, []);
    useEffect(() => { void Promise.resolve().then(read); }, [read]);

    const asked = useRef(false);
    useEffect(() => {
        if (state.is !== 'missing' || gate.state !== 'active' || disclaimer.open || asked.current) return;
        asked.current = true;
        void syncOwnDevices().then(result => {
            if (result === 'unreachable') asked.current = false;
            if (result === 'updated') void read();
        });
    }, [state.is, gate.state, disclaimer.open, read]);

    if (state.is === 'ready') return <>{children(guideDue)}</>;

    return (
        <main className="fixed inset-0 flex flex-col bg-slate-950 text-slate-300">
            {state.is === 'reading' && (
                <p className="m-auto text-[10px] font-bold tracking-widest text-slate-500">LOADING…</p>
            )}
            {state.is === 'failed' && (
                <div className="m-auto flex flex-col items-center gap-4 px-6 text-center">
                    <p className="max-w-[420px] text-[11px] leading-relaxed text-red-400">{t.failed(state.why)}</p>
                    <button
                        onClick={() => { void read(); }}
                        className="h-[32px] px-5 rounded bg-slate-800 text-[10px] font-bold tracking-widest text-blue-400 hover:text-blue-300 transition-colors"
                    >
                        RETRY
                    </button>
                </div>
            )}
            {state.is === 'missing' && (
                <>
                    <div className="flex-1 min-h-0"><DefinitionSetup onSet={() => { void read(); }} /></div>
                    {gate.state === 'expired' && (
                        <div className="shrink-0 pb-10 px-6 flex flex-col items-center gap-2 text-center">
                            <p className="max-w-[420px] text-[11px] leading-relaxed text-slate-500">{t.signIn}</p>
                            <a href={reauthHref()} className="text-[10px] font-bold tracking-widest text-blue-400 hover:text-blue-300 transition-colors">
                                SIGN IN
                            </a>
                        </div>
                    )}
                </>
            )}
            {disclaimer.open && (
                <DisclaimerDialog onAccept={(dontShowAgain) => { disclaimer.accept(dontShowAgain); setGuideDue(true); }} />
            )}
        </main>
    );
}
