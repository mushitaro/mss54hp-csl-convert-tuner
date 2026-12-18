/**
 * Runs left out of VANOS step 0, per session, on this device (Motion design §3.4, §10.3).
 *
 * A mark with the reason as said; the run itself is never touched. The screen (VanosBaseline) and
 * the assistant (mapping_vanos_runs) write the same marks, so a run left out by voice is left out on
 * the screen too: every write announces itself with EXCLUDED_EVENT, and the screen recounts on it.
 */
export const EXCLUDED_EVENT = 'tuner:vanos-excluded';

const key = (sessionId: string) => `tuner.vanos.excluded.${sessionId}`;

export function readExcluded(sessionId: string | null): Record<number, string> {
    if (!sessionId || typeof localStorage === 'undefined') return {};
    try {
        const v: unknown = JSON.parse(localStorage.getItem(key(sessionId)) ?? '{}');
        return v && typeof v === 'object' ? (v as Record<number, string>) : {};
    } catch {
        return {};
    }
}

/** Sets or clears one run's mark. False when it could not be kept (no session, storage refused). */
export function markExcluded(sessionId: string | null, run: number, reason: string | null): boolean {
    if (!sessionId || typeof localStorage === 'undefined') return false;
    const marks = readExcluded(sessionId);
    if (reason === null) delete marks[run];
    else marks[run] = reason;
    try {
        localStorage.setItem(key(sessionId), JSON.stringify(marks));
    } catch {
        return false;
    }
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(EXCLUDED_EVENT, { detail: { sessionId, run } }));
    return true;
}
