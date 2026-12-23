'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { BridgeClient, type BridgeStatus } from '@/lib/bridge/bridgeClient';
import type { TabFacade } from '@/lib/bridge/tools';
import { OPEN_TOOL_NAMES, openHandlers, type OpenFacade } from '@/lib/open/openTools';
import { OPEN_LASTS_MS, beginOpen, endOpen, openTab, subscribeOpen } from '@/lib/open/openTab';

export interface OpenCode { code: string; until: number }

/**
 * The free link: an assistant on this tab without a sign-in, in exchange for the sessions being public
 * (lib/open). It exists only between the owner's consent on this tab and its end — ACW switched off,
 * the tab closed, twelve hours, or a sign-in — and then the key is forgotten.
 *
 * `signedIn`: that owner has a link of their own, so a free one that stood is ended.
 */
export function useOpenLink(input: {
    offered: boolean;
    signedIn: boolean;
    facade: TabFacade;
    open: OpenFacade;
    hello: { build: string | null; variant: string | null };
}) {
    const { offered, signedIn, facade, open, hello } = input;
    const getTab = useCallback(() => (offered && !signedIn ? openTab() : null), [offered, signedIn]);
    const tab = useSyncExternalStore(subscribeOpen, getTab, () => null);
    const [status, setStatus] = useState<BridgeStatus>({ state: 'off', detail: null, calls: 0 });
    /** Null until the relay has said: a reload must not show a code to somebody who is connected. */
    const [linked, setLinked] = useState<boolean | null>(null);
    /** Started just now on this page: the code dialog stands before the relay has answered. */
    const [fresh, setFresh] = useState(false);
    const [code, setCode] = useState<OpenCode | null>(null);
    /** Why there is no code: the relay's reason. */
    const [refused, setRefused] = useState<'off' | 'tab' | 'day' | null>(null);
    const clientRef = useRef<BridgeClient | null>(null);
    const latest = useRef({ facade, open, hello });
    useEffect(() => { latest.current = { facade, open, hello }; });

    useEffect(() => {
        if (!tab) return;
        const client: BridgeClient = new BridgeClient({
            ticketUrl: null,
            open: {
                url: tab.url, key: tab.key,
                onMessage: m => {
                    if (m.type === 'open') {
                        setLinked(m.linked);
                        // Nobody has used a code yet, so one is wanted: at the start, and after a reload.
                        if (!m.linked) client.requestCode();
                    } else if (m.type === 'code') {
                        setRefused(null);
                        setCode({ code: m.code, until: Date.now() + m.ttlS * 1000 });
                    } else if (m.type === 'code_refused') setRefused(m.reason);
                    else { setLinked(true); setCode(null); }
                },
                onEnded: endOpen,
            },
            handlers: () => openHandlers(latest.current.facade, () => latest.current.facade, () => latest.current.open),
            // No name of the device's: the owner may have given it one of their own.
            hello: () => ({ ...latest.current.hello, tools: OPEN_TOOL_NAMES }),
            onStatus: setStatus,
        });
        clientRef.current = client;
        client.start();
        const over = setTimeout(endOpen, Math.max(0, tab.since + OPEN_LASTS_MS - Date.now()));
        return () => {
            clearTimeout(over);
            client.stop();
            clientRef.current = null;
            setLinked(null); setCode(null); setRefused(null);
        };
    }, [tab]);

    // Signed in while a free link stood: that one is over, and nothing more is published.
    useEffect(() => { if (signedIn && openTab()) endOpen(); }, [signedIn]);

    /** Consent given: this tab gets its key, and asks for a code when connected. */
    const start = useCallback((at: { tab: string; mcp: string }) => { setFresh(true); beginOpen(at); }, []);
    /** Another code; the one shown, and any link made before, stop working when it is used. */
    const newCode = useCallback(() => { setRefused(null); clientRef.current?.requestCode(); }, []);
    const end = useCallback(() => { clientRef.current?.end(); setFresh(false); endOpen(); }, []);

    return { on: tab !== null, mcp: tab?.mcp ?? null, linked: tab !== null && linked === true, waiting: tab !== null && (linked === false || (linked === null && fresh)), status, code, refused, start, newCode, end };
}
