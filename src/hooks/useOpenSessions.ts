'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { loadCalCatalog } from '@/lib/calibration/catalog';
import { getSessionBinaries, getSessionLogRecord, listSessions } from '@/lib/db/sessionRepository';
import { sessionEntries } from '@/lib/notebook/store';
import type { TuningSession } from '@/lib/db/schema';
import type { LogDataPoint } from '@/lib/types';
import { buildId } from '@/lib/session-sync/client';
import { ancestorsOf, buildPublic, isPracticeSession, runsWith } from '@/lib/open/buildPublic';
import { OpenError, deletePublic, publish as send } from '@/lib/open/openApi';
import { allMine, forgetPublic, mineOf, openConsent, setMine, subscribeOpen, type Mine } from '@/lib/open/openTab';
import type { PublicSession } from '@/lib/open/publicSession';

export type PublishOutcome =
    | { ok: true; sessionId: string; session: PublicSession; code: string; replaced: boolean }
    | { ok: false; sessionId: string; reason: 'practice' | 'nothing' | 'offline' | 'too_large' | 'day_full' | 'off' | 'refused' };

/** The page's run that the store does not hold yet. */
export interface PageRun { run: number; data: readonly LogDataPoint[] }

const NONE: Readonly<Record<string, Mine>> = {};
/** A session as SAVE, a write or a reset changes it; its notebook is watched apart. */
const kept = (s: TuningSession) => [s.baseSha256, s.sha256, s.logPointCount, s.logRuns, s.flashHistory.length, s.adaptationResets?.length, s.status].join('|');
/** A finding written after a session is public goes along by itself, once the assistant has paused. */
const LATER_MS = 15_000;

/**
 * Publishing this device's sessions while the free link stands, and what this device knows of them.
 * One at a time: a stop and a save close together become the one after the other, so the second
 * replaces the first instead of making a second public session.
 *
 * SAVE has several doors (the bar, the menu, the assistant, the idle and VANOS panels, a write), and
 * all of them end in the session's record changing on this device. So that is what is watched while
 * `linked`: a session that changed is published as it now stands. A new session is not a change.
 */
export function useOpenSessions(input: {
    enabled: boolean;
    /** Whether an assistant is connected on the free link, read as a session changes. */
    linked: RefObject<boolean>;
    sessions: readonly TuningSession[];
    /** The run on the page of that session, when it holds one that has ended. */
    pageRun: (sessionId: string) => PageRun | null;
    onPublished: (o: PublishOutcome) => void;
}) {
    const { enabled, linked, sessions, pageRun, onPublished } = input;
    const getMine = useCallback(() => (enabled ? allMine() : NONE), [enabled]);
    const mine = useSyncExternalStore(subscribeOpen, getMine, () => NONE);
    const [busy, setBusy] = useState(false);
    const queue = useRef<Promise<unknown>>(Promise.resolve());
    const later = useRef<ReturnType<typeof setTimeout> | null>(null);
    const told = useRef({ onPublished, pageRun });
    useEffect(() => { told.current = { onPublished, pageRun }; });
    useEffect(() => () => { if (later.current) clearTimeout(later.current); }, []);

    const one = useCallback(async (sessionId: string, given: PageRun | null): Promise<PublishOutcome> => {
        const no = (reason: Exclude<PublishOutcome, { ok: true }>['reason']): PublishOutcome => ({ ok: false, sessionId, reason });
        if (!openConsent()) return no('refused');
        const all = await listSessions();
        const session = all.find(s => s.id === sessionId);
        if (!session) return no('nothing');
        const ancestors = ancestorsOf(session, all);
        if (isPracticeSession(session, ancestors)) return no('practice');
        const [log, binaries, entries] = await Promise.all([getSessionLogRecord(sessionId), getSessionBinaries(sessionId), sessionEntries(sessionId)]);
        // Six megabytes, and needed only where a tune was saved.
        const params = binaries?.tunedBinaryBuffer ? (await loadCalCatalog()).params : [];
        const known = mineOf(sessionId);
        // A log that was stopped and not saved is part of the session until it is dropped: without it,
        // a finding written after the stop would take the log off the public copy again.
        const page = given ?? told.current.pageRun(sessionId);
        const built = buildPublic({
            session, ancestors, runs: runsWith(log, page), binaries, entries, params, symptoms: known?.symptoms ?? [], app: buildId() ?? null,
        });
        if (!built.ok) return no(/^Nothing/.test(built.problem) ? 'nothing' : 'refused');
        // Asked again here: the owner may have switched ACW off while this was being put together.
        if (!openConsent()) return no('refused');
        const at = known?.id && known.code ? { id: known.id, code: known.code } : undefined;
        let r;
        try {
            r = await send(built.session, at);
        } catch (e) {
            // Deleted from another device with its code: that stands, and it is not put back.
            if (e instanceof OpenError && e.kind === 'gone') { setMine(sessionId, { ...known, id: undefined, code: undefined, at: undefined }); return no('refused'); }
            return no(e instanceof OpenError && ['offline', 'too_large', 'day_full', 'off'].includes(e.kind) ? e.kind as 'offline' : 'refused');
        }
        const code = r.code ?? at?.code ?? '';
        setMine(sessionId, { id: r.id, code, at: Date.now() });
        return { ok: true, sessionId, session: built.session, code, replaced: r.replaced };
    }, []);

    /** `quiet`: no dialog for it (a finding that joins a session already public). */
    const publish = useCallback((sessionId: string, page: PageRun | null = null, quiet = false): Promise<PublishOutcome> => {
        const run = queue.current.then(async () => {
            setBusy(true);
            try {
                const o = await one(sessionId, page).catch((): PublishOutcome => ({ ok: false, sessionId, reason: 'refused' }));
                if (!quiet) told.current.onPublished(o);
                return o;
            } finally { setBusy(false); }
        });
        queue.current = run;
        return run;
    }, [one]);

    const publishLater = useCallback((sessionId: string) => {
        if (!openConsent() || !mineOf(sessionId)?.id) return;
        if (later.current) clearTimeout(later.current);
        later.current = setTimeout(() => { later.current = null; void publish(sessionId, null, true); }, LATER_MS);
    }, [publish]);

    const seen = useRef<Map<string, { kept: string; notebook: number }> | null>(null);
    useEffect(() => {
        const before = seen.current;
        seen.current = new Map(sessions.map(s => [s.id, { kept: kept(s), notebook: s.notebookAt ?? 0 }]));
        if (!before || !linked.current) return;
        for (const s of sessions) {
            const was = before.get(s.id);
            if (!was) continue;
            if (was.kept !== kept(s)) void publish(s.id);
            else if (was.notebook !== (s.notebookAt ?? 0)) publishLater(s.id);
        }
    }, [sessions, linked, publish, publishLater]);

    /** Takes a public session down for good. By its code, so it works from any device. */
    const remove = useCallback(async (code: string): Promise<string> => {
        const { deleted } = await deletePublic(code);
        for (const [id, m] of Object.entries(allMine())) if (m.id === deleted) forgetPublic(id);
        return deleted;
    }, []);

    return { mine, busy, publish, publishLater, remove };
}
