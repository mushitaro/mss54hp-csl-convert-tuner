'use client';

import { useCallback, useMemo, useState } from 'react';
import type { TuningSession } from '@/lib/db/schema';
import { markSessionSynced } from '@/lib/db/sessionRepository';
import { SyncError, needsSync, sessionFingerprint, syncSession } from '@/lib/session-sync/client';
import { dialogText } from '@/lib/dialog-text';
import { flushDiagnostics } from '@/lib/session-sync/diagnostics';
import type { SyncStatus } from '@/lib/session-sync/status';
import type { UploadState } from '@/components/SessionList';
import type { GateInfo } from '@/hooks/useGateStatus';
import { signedInBefore } from '@/lib/session-sync/ownerApi';

/**
 * Sending sessions to the deployment's store, and what the controls that do it say.
 *
 * There are three of those controls — the desktop session bar, the mobile menu row, and the send
 * inside the store panel — and they must not be able to disagree. `session-sync/status.ts` already
 * guarantees that for the wording; this guarantees it for the state behind the wording, which used
 * to be six pieces of `useState` in the middle of a 4,000-line component.
 *
 * `uploadState` is per session id because "did that land?" is a question about one row, not about
 * the app. `busy`/`error` are the app-level half, for the one control that acts on all of them at
 * once.
 */
/** Why one session did not go. `stale`: the store holds a newer copy sent from another device. */
export interface SyncFailure { message: string; stale: boolean; storeSyncedAt?: number }

export function useSessionSync(input: {
    sessions: TuningSession[];
    /** Re-reads the local database after a sync, so a row's synced state reflects the record. */
    refresh: () => Promise<unknown> | unknown;
    /** Whether this build has an `/api` behind it at all. See `status` below. */
    isPreviewBuild: boolean;
    /** Where this browser stands with the owner gate (useGateStatus). `expired`: nothing can land
     *  until the owner signs in again. `unknown`: the gate could not confirm anybody. Either way the
     *  control should say so rather than fail at every press. */
    gate: GateInfo['state'];
    /** Asks the gate again, now. A SYNC press calls it before anything is sent. */
    recheckGate: () => Promise<GateInfo>;
    /** From `useOnline`. Reliable in the negative direction only, which is why it outranks the
     *  error but nothing outranks it. */
    online: boolean;
}) {
    const { sessions, refresh, isPreviewBuild, gate, recheckGate, online } = input;

    const [uploadState, setUploadState] = useState<Record<string, UploadState>>({});
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    /**
     * Sends a whole session to the store, and says on the row whether it landed.
     *
     * The session goes as the local database holds it — the record, its log and its binaries — so it
     * can come back the same way. It syncs under its own id, which is what makes a retry after a
     * dropped connection replace rather than duplicate; a phone in a garage drops uploads often
     * enough that this is the normal path, not the exceptional one. Nothing local is touched.
     */
    const syncOne = useCallback(async (session: TuningSession, opts: { force?: boolean } = {}): Promise<SyncFailure | null> => {
        // Taken BEFORE the upload, not after. A run that finishes recording while a slow upload is
        // in flight must leave the session outstanding — see markSessionSynced.
        const fingerprint = sessionFingerprint(session);
        setUploadState(prev => ({ ...prev, [session.id]: 'busy' }));
        try {
            const sent = await syncSession(session, opts);
            await markSessionSynced(session.id, fingerprint, sent.syncedAt);
            setUploadState(prev => ({ ...prev, [session.id]: 'done' }));
            // The route is open right now, which is exactly when diagnostics kept from a garage
            // with no signal should go.
            void flushDiagnostics();
            return null;
        } catch (e) {
            // Kept on the row rather than raised in an alert: an alert has to be dismissed before
            // the driver can retry, and the message is most useful next to the thing that failed.
            const message = (e as Error).message;
            setUploadState(prev => ({ ...prev, [session.id]: { error: message } }));
            const stale = e instanceof SyncError && e.kind === 'stale';
            return { message, stale, storeSyncedAt: stale ? (e as SyncError).storeSyncedAt : undefined };
        }
    }, []);

    /** One row's send, from the session list. A newer copy from another device is asked about here,
     *  where a person is looking at that row: replacing it is the one send that loses something. */
    const syncSessionRow = useCallback(async (session: TuningSession) => {
        const failure = await syncOne(session);
        if (failure?.stale && confirm(dialogText().syncOverwriteNewer(session.label, failure.storeSyncedAt))) {
            await syncOne(session, { force: true });
        }
        await refresh();   // the row's synced state is now on the record
    }, [syncOne, refresh]);

    /** Sessions worth sending that are not up there as they now stand. Also what the menu's sync row
     *  counts, so the number on the button and the rows it would act on are the same list. */
    const pending = useMemo(() => sessions.filter(needsSync), [sessions]);

    /**
     * Sends everything outstanding, one at a time.
     *
     * Sequential rather than `Promise.all`. Each session carries its BASE and TUNED images — around
     * 128 KB before gzip, and the API caps a part at 900 KB — so this is a handful of large uploads
     * over whatever signal a garage has, not a fan-out that finishes sooner for being parallel. It
     * also means a failure is attributable: the row that failed is the one that stopped, and the
     * rest still went.
     *
     * Nothing is skipped on failure. A phone that loses signal for one session usually has it back
     * for the next, and stopping the loop would strand later sessions behind an earlier one's bad
     * luck. The count of failures is what the button reports.
     */
    const syncAll = useCallback(async (force?: readonly string[]) => {
        const outstanding = pending;
        // Cleared before the early return, not after it, and that order is the whole point.
        //
        // The control reads "Sync failed — retry" and is pressable while an error is held. If
        // nothing is outstanding by then — the session that failed was deleted, or the upload
        // landed and only the response was lost, so its fingerprint now matches the stored copy —
        // this returned here without touching the error. The cell stayed red for ever, and the
        // retry it offered did nothing at all, silently. Pressing it is the user saying "again",
        // and the honest answer when there is nothing left to send is `clean`, not a failure with
        // no way out of it.
        setError(null);
        setBusy(true);
        // The gate is asked at the press rather than trusted from its last answer, which can be
        // hours old on a phone that slept in a garage. A send the gate will refuse is told so here,
        // in the control's own words, instead of after the first upload in the gate's.
        const { state } = await recheckGate();
        if (state !== 'active' || !outstanding.length) {
            setBusy(false);
            return { skipped: state !== 'active' ? 'signed-out' : 'nothing' } as const;
        }
        const failures: string[] = [];
        // Not sent because another device sent a newer copy since: kept apart from the failures, so
        // the answer can say which, and nothing is overwritten by a press that did not ask to.
        const stale: { session: TuningSession; storeSyncedAt?: number }[] = [];
        for (const session of outstanding) {
            const failure = force?.includes(session.id)
                ? await syncOne(session, { force: true })
                : await syncOne(session);
            if (failure?.stale) stale.push({ session, storeSyncedAt: failure.storeSyncedAt });
            else if (failure) failures.push(failure.message);
        }
        await refresh();
        setBusy(false);
        // The first message, with a count — not all of them concatenated. A dropped connection
        // produces N copies of one sentence, and the button has one line to say it in.
        setError(failures.length
            ? `${failures[0]}${failures.length > 1 ? ` (and ${failures.length - 1} more)` : ''}`
            : null);
        // Said back to whoever pressed it — the controls read the state above; the assistant bridge
        // reads this, because by the time it could read the state the press has moved on.
        return {
            sent: outstanding.length - failures.length - stale.length, failed: failures.length, firstError: failures[0] ?? null,
            stale: stale.map(x => ({ id: x.session.id, seq: x.session.seq, label: x.session.label, storeSyncedAt: x.storeSyncedAt })),
        };
    }, [pending, recheckGate, syncOne, refresh]);

    /**
     * What the sync controls say, or null when this build has no store behind them.
     *
     * Null on production, and that is not a styling choice. Production is served statically from
     * GitHub Pages: there are no Pages Functions, no D1 and no `/api` at any path. A permanently
     * greyed "Sync — not set up" row there would describe a feature that build does not contain,
     * and the honest rendering of a feature that does not exist is nothing at all.
     *
     * Keyed on the ACW marker, which is also what `canSync` reads: the marker is the one thing
     * that means "this deployment has functions", and there is no token any more to disagree with
     * it.
     */
    const status: SyncStatus | null = useMemo(() => !isPreviewBuild ? null : ({
        phase: busy ? 'busy'
            // Offline outranks the error: "no network" is the actionable half of a failure that
            // happened because there was no network, and it is the one that says what to do
            // about it. Signed out and unreachable outrank it for the same reason.
            : !online ? 'offline'
                // The gate says `expired` for a lapsed sign-in and for nobody at all (open gate):
                // only a device that was signed in before has a sign-in that lapsed.
                : gate === 'expired' ? (signedInBefore() ? 'signedOut' : 'signIn')
                    : gate === 'unknown' ? 'unreachable'
                        : error ? 'error'
                            : pending.length > 0 ? 'ready'
                                : 'clean',
        pending: pending.length,
        error: error ?? undefined,
    }), [isPreviewBuild, gate, busy, online, error, pending.length]);

    return {
        uploadState, pending, status,
        syncOne, syncSessionRow, syncAll,
    };
}
