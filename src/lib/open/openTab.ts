/**
 * What this device remembers of the free link.
 *
 * For the tab (sessionStorage, gone when it closes): its key to the relay, made here at random, and
 * that the owner agreed to publishing — the two are one record, so there is no link without consent.
 * It ends after twelve hours, as the relay's end of it does; this side counts too, because the relay
 * forgets an ended link and would take the key for a new one.
 *
 * For the device (localStorage): which of its sessions are public, with the code that deletes each, and
 * the trouble chosen for a session. Read and written by the ACW build only.
 */
import { isSymptom, type SymptomId } from './symptoms';

export const OPEN_TAB_KEY = 'open-link:v1';
export const OPEN_MINE_KEY = 'open-sessions:v1';
export const OPEN_LASTS_MS = 12 * 3_600_000;

export interface OpenTab { key: string; since: number; url: string; mcp: string }
const listeners = new Set<() => void>();
export const subscribeOpen = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
const changed = () => { for (const cb of listeners) cb(); };

/** This page's copy, for a browser that refuses storage: the link then lasts as long as the page. */
let memory: OpenTab | null = null;
let read: { text: string | null; tab: OpenTab | null } = { text: null, tab: null };

/** The tab's link while it stands, else null. The same object until it changes (useSyncExternalStore). */
export function openTab(now = Date.now()): OpenTab | null {
    let text: string | null = null;
    try { text = sessionStorage.getItem(OPEN_TAB_KEY); } catch { /* storage refused */ }
    if (text !== read.text) {
        let tab: OpenTab | null = null;
        try {
            const v = JSON.parse(text ?? 'null') as OpenTab | null;
            if (v && /^[A-Za-z0-9_-]{43}$/.test(v.key) && Number.isFinite(v.since) && /^wss?:\/\//.test(v.url)) tab = v;
        } catch { /* not ours */ }
        read = { text, tab };
    }
    const tab = read.tab ?? memory;
    return tab && now - tab.since < OPEN_LASTS_MS && now >= tab.since - 60_000 ? tab : null;
}
export const openConsent = (): boolean => openTab() !== null;

/** The owner agreed: this tab gets a key. */
export function beginOpen(at: { tab: string; mcp: string }, now = Date.now()): OpenTab {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const key = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const tab: OpenTab = { key, since: now, url: at.tab, mcp: at.mcp };
    memory = tab;
    try { sessionStorage.setItem(OPEN_TAB_KEY, JSON.stringify(tab)); } catch { /* memory holds it */ }
    changed();
    return tab;
}
export function endOpen(): void {
    memory = null;
    try { sessionStorage.removeItem(OPEN_TAB_KEY); } catch { /* nothing was kept */ }
    changed();
}

/** By local session id. `id` and `code` once it is public; `symptoms` from when they are chosen. */
export interface Mine { symptoms?: SymptomId[]; id?: string; code?: string; at?: number }
let mineRead: { text: string | null; all: Record<string, Mine> } = { text: null, all: {} };
export function allMine(): Readonly<Record<string, Mine>> {
    let text: string | null = null;
    try { text = localStorage.getItem(OPEN_MINE_KEY); } catch { return mineRead.all; }
    if (text !== mineRead.text) {
        let all: Record<string, Mine> = {};
        try {
            const v = JSON.parse(text ?? '{}') as Record<string, Mine>;
            all = v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, m]) => [k, { ...m, symptoms: (m.symptoms ?? []).filter(isSymptom) }])) : {};
        } catch { /* not ours */ }
        mineRead = { text, all };
    }
    return mineRead.all;
}
export const mineOf = (sessionId: string): Mine | null => allMine()[sessionId] ?? null;
export function setMine(sessionId: string, patch: Mine | null): void {
    const all = { ...allMine() };
    if (patch === null) delete all[sessionId]; else all[sessionId] = { ...all[sessionId], ...patch };
    const text = JSON.stringify(all);
    // Kept for this page when storage refuses: the code has just been shown, and can still be copied.
    try { localStorage.setItem(OPEN_MINE_KEY, text); } catch { mineRead = { ...mineRead, all }; }
    changed();
}
/** The public copy is gone (deleted here or elsewhere); the trouble stays chosen. */
export function forgetPublic(sessionId: string): void {
    const m = mineOf(sessionId);
    if (m) setMine(sessionId, { ...m, id: undefined, code: undefined, at: undefined });
}
