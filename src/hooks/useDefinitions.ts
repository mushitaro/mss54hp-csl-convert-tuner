import { useCallback, useEffect, useRef, useState } from 'react';
import { addressesFromGraph, haveAddresses, setAddresses } from '@/lib/material/addresses';
import { DefinitionsMissing, loadGraph } from '@/lib/material/load';

/**
 * The calibration definitions, asked for by the first press that needs them.
 *
 * The published build carries none, and nothing in it can read an image without them. The app used to
 * stay closed until the file was set, which put the question in front of somebody who had only come
 * to look (operator, 2026-12-30). So the app opens, and the press that reads bytes — READ, a BIN, a
 * stored session — asks, and goes on by itself once the file is there.
 *
 * Whatever puts bytes into the workspace calls `need()` first and stops when it says false. Past that
 * point nothing has to ask again: every screen that uses an address has bytes in front of it.
 */
type Reading = 'ready' | 'missing' | { failed: string };

export interface DefinitionsAskState {
    /** Why this device's copy could not be read, or null when it holds none. */
    failed: string | null;
    /** Reads again: after a file was set, or because the person pressed RETRY. */
    retry: () => void;
    close: () => void;
}

const read = async (): Promise<Reading> => {
    if (haveAddresses()) return 'ready';
    try {
        setAddresses(addressesFromGraph(await loadGraph()));
        return 'ready';
    } catch (e) {
        return e instanceof DefinitionsMissing ? 'missing' : { failed: (e as Error).message };
    }
};

export function useDefinitions() {
    /** The read that started when the app opened, so that a press seldom waits for it. */
    const reading = useRef<Promise<Reading> | null>(null);
    const waiting = useRef<((ready: boolean) => void)[]>([]);
    const [asked, setAsked] = useState<Exclude<Reading, 'ready'> | null>(null);

    useEffect(() => { reading.current ??= read(); }, []);

    const settle = useCallback((ready: boolean) => {
        setAsked(null);
        waiting.current.splice(0).forEach(answer => answer(ready));
    }, []);

    /** Whether this device holds them, without asking for them. */
    const have = useCallback(async () => (await (reading.current ??= read())) === 'ready', []);

    /** True once they are here. Asks when they are not, and says false when that was closed. */
    const need = useCallback(async (): Promise<boolean> => {
        const now = await (reading.current ??= read());
        if (now === 'ready') return true;
        setAsked(now);
        return new Promise<boolean>(answer => { waiting.current.push(answer); });
    }, []);

    const retry = useCallback(() => {
        reading.current = read();
        void reading.current.then(now => { if (now === 'ready') settle(true); else setAsked(now); });
    }, [settle]);
    const close = useCallback(() => settle(false), [settle]);

    const ask: DefinitionsAskState | null = asked && {
        failed: asked === 'missing' ? null : asked.failed, retry, close,
    };
    return { need, have, ask };
}
