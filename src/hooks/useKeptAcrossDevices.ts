'use client';

import { useEffect, useRef } from 'react';
import type { GateInfo } from '@/hooks/useGateStatus';
import { keptChangedHere, syncKept } from '@/lib/own-devices/syncKept';

/** How soon something kept here is sent on. Only a change makes a request. */
const LOOK_MS = 30_000;

/**
 * Keeps one person's devices alike in what the app holds in the browser: when signed in, when the
 * page comes back to the front or the signal returns, and soon after something changes here.
 *
 * `busy` holds it off while the DME is being logged, read or written: a result arriving from another
 * device may open or close a step, and that must not happen under a run.
 */
export function useKeptAcrossDevices(gate: GateInfo['state'], online: boolean, busy: boolean) {
    const named = useRef(true);
    useEffect(() => {
        if (gate !== 'active' || !online || busy) return;
        let running = false, stopped = false;
        const run = async (onlyIfChanged: boolean) => {
            if (running || stopped || !named.current || document.visibilityState !== 'visible') return;
            running = true;
            try {
                if (!onlyIfChanged || await keptChangedHere()) {
                    if (await syncKept() === 'not-named') named.current = false;
                }
            } catch { /* storage refused: asked again on the next look */ } finally { running = false; }
        };
        const front = () => { void run(false); };
        front();
        const timer = setInterval(() => { void run(true); }, LOOK_MS);
        document.addEventListener('visibilitychange', front);
        return () => { stopped = true; clearInterval(timer); document.removeEventListener('visibilitychange', front); };
    }, [gate, online, busy]);
}
