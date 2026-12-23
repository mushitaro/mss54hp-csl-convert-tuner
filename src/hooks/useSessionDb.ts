import type { ProcessId } from '@/lib/log-engine/logProfile';
import { useCallback, useEffect, useState } from 'react';
import { LogDataPoint, VEMap } from '@/lib/types';
import { TuningSession, BaseOrigin, TuneSettings, FlashRecord, AdaptationResetRecord, FlashCounterResetRecord, SessionBinariesRecord } from '@/lib/db/schema';
import {
    createDraft,
    setSessionBase,
    saveTune,
    renameSession,
    archiveSession, markPracticeLog,
    setSessionProcess,
    saveResearchRun,
    appendFlashRecord,
    appendAdaptationReset,
    appendFlashCounterReset,
    listSessions,
    getSessionLog,
    getSessionLogRecord,
    getSessionBinaries,
    deleteSession,
    touchNotebook,
} from '@/lib/db/sessionRepository';
import type { InertiaSample, IdleSample } from '@/lib/dme-link/types';
import { addEntries, deleteSessionEntries } from '@/lib/notebook/store';
import type { NotebookEntry } from '@/lib/notebook/rules';

export function useSessionDb() {
    const [sessions, setSessions] = useState<TuningSession[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const refresh = useCallback(async () => {
        setLoading(true);
        try {
            setSessions(await listSessions());
            setError(null);
        } catch (e) {
            // Surfaced rather than swallowed: a blocked v2 upgrade lands here, and silently showing
            // an empty list would look like "my sessions are gone".
            console.error('Failed to load session DB', e);
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { refresh(); }, [refresh]);

    const newDraft = useCallback(async (label?: string) => {
        const s = await createDraft({ label });
        await refresh();
        return s;
    }, [refresh]);

    const setBase = useCallback(async (params: {
        sessionId: string; baseOrigin: BaseOrigin; baseBinaryBuffer: ArrayBuffer; baseFileName: string;
        carBinaryBuffer?: ArrayBuffer | null; tuneSettings?: TuneSettings;
    }) => {
        const s = await setSessionBase(params);
        await refresh();
        return s;
    }, [refresh]);

    const saveSessionTune = useCallback(async (params: {
        sessionId: string; binaryFileName: string; tunedBinaryBuffer: ArrayBuffer;
        veMapSnapshot?: VEMap; tuneSettings: TuneSettings; log: LogDataPoint[] | null;
        runId?: string; settingsAt?: number;
    }) => {
        const s = await saveTune(params);
        await refresh();
        return s;
    }, [refresh]);

    const rename = useCallback(async (id: string, label: string) => {
        await renameSession(id, label);
        await refresh();
    }, [refresh]);

    const saveResearch = useCallback(async (params: {
        sessionId: string; process: ProcessId; log: LogDataPoint[];
        inertia?: InertiaSample[]; idle?: IdleSample[]; runId?: string;
    }) => {
        const s = await saveResearchRun(params);
        await refresh();
        return s;
    }, [refresh]);

    const setProcess = useCallback(async (id: string, process: ProcessId) => {
        await setSessionProcess(id, process);
        await refresh();
    }, [refresh]);

    const markPractice = useCallback(async (id: string) => {
        await markPracticeLog(id);
        await refresh();
    }, [refresh]);

    const archive = useCallback(async (id: string) => {
        await archiveSession(id);
        await refresh();
    }, [refresh]);

    /** `carImage` is the bytes just sent; kept as the session's car image when the flash was real.
     *  See appendFlashRecord. */
    const recordFlash = useCallback(async (id: string, record: FlashRecord, carImage?: ArrayBuffer | null) => {
        await appendFlashRecord(id, record, carImage);
        await refresh();
    }, [refresh]);

    const recordAdaptationReset = useCallback(async (id: string, record: AdaptationResetRecord) => {
        await appendAdaptationReset(id, record);
        await refresh();
    }, [refresh]);

    const recordFlashCounterReset = useCallback(async (id: string, record: FlashCounterResetRecord) => {
        await appendFlashCounterReset(id, record);
        await refresh();
    }, [refresh]);

    const remove = useCallback(async (id: string) => {
        await deleteSession(id);
        // Its notebook too. Its own database, so not in the same transaction; an entry left behind
        // belongs to no session and is never read.
        await deleteSessionEntries(id).catch(() => { /* see above */ });
        await refresh();
    }, [refresh]);

    /**
     * Adds entries this device wrote to the session's notebook and marks the session outstanding
     * for SYNC. Refused — with the rule's own sentence — when an entry breaks the notebook's rules.
     */
    const writeNotebook = useCallback(async (sessionId: string, entries: NotebookEntry[]) => {
        const added = await addEntries(entries, { sent: false });
        if (added.length) {
            await touchNotebook(sessionId, Math.max(...added.map(e => e.at)));
            await refresh();
        }
        return added;
    }, [refresh]);

    const loadLog = useCallback((id: string) => getSessionLog(id), []);
    /** The whole stored log — the current run with its `runId`, and the earlier `runs`. */
    const loadLogRecord = useCallback((id: string) => getSessionLogRecord(id), []);
    /**
     * The raw idle samples of a stored run, or null.
     *
     * Separate from `loadLog` because that one returns the PROJECTION — `LogDataPoint[]`, which has
     * no field for `md_llri` and therefore cannot carry the measurement. Reading the record instead
     * is the whole point: a reopened idle session used to show an empty CORRECTED LOG tab while its
     * samples sat in the database.
     */
    const loadIdleRun = useCallback(
        async (id: string) => (await getSessionLogRecord(id))?.idle ?? null, []);
    const loadBinaries = useCallback((id: string): Promise<SessionBinariesRecord | null> => getSessionBinaries(id), []);

    return {
        sessions, loading, error, refresh,
        newDraft, setBase, saveSessionTune, rename, archive, setProcess, markPractice, saveResearch, recordFlash, recordAdaptationReset,
        recordFlashCounterReset, remove, writeNotebook,
        loadLog, loadLogRecord, loadIdleRun, loadBinaries,
    };
}
