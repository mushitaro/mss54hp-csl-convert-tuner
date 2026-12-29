/**
 * What this app keeps in a browser's localStorage and one person's devices should agree on, as a
 * flat list of items, and how two devices' lists become one.
 *
 * Merged item by item against what both last agreed on, so that "taken away here" and "never seen
 * here" are different things: a result taken back on the phone does not return from the desk. Where
 * both changed the same item, a rule per kind picks one the same way on every device, and the other
 * is kept under `aside`.
 *
 * Not here, on purpose: zoom, the guide's "seen" mark, a device's name and id, consent. Those are
 * about the device or were answered on it.
 */

export type Items = Record<string, unknown>;

/** Told after another device's items were written into this browser. */
export const KEPT_ARRIVED = 'tuner:kept-arrived';

/** Calls `f` when the kept items may have changed under a screen: from another device or another tab. */
export function onKeptArrived(f: () => void): () => void {
    if (typeof window === 'undefined') return () => { };
    window.addEventListener(KEPT_ARRIVED, f);
    window.addEventListener('storage', f);
    return () => { window.removeEventListener(KEPT_ARRIVED, f); window.removeEventListener('storage', f); };
}

const RESTORE = 'tuner.vanos.restore.v2';
const IDLE = 'tuner.vanos.idleTest.v3';
const PASSES = 'tuner.vanos.passResults.v1';
const FOLLOW = 'tuner.vanos.followCheck.v1';
const VERIFY = 'mss54hp.verifyPolicy.v1';
const ASIDE = 'tuner.kept.aside.v1';
const EXCLUDED = 'tuner.vanos.excluded.';
const MEASURED = 'tuner.vanos.measured.';
/** useVanosChange.ts keeps this many tables to go back to. */
const HISTORY_MAX = 5;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);

// An item's name is a JSON array, [storage key, …path], so no part of it can be mistaken for another.
const name = (...path: (string | number)[]) => JSON.stringify(path);
const pathOf = (item: string) => JSON.parse(item) as string[];

const snapId = (s: Obj) => `${s.at}|${s.fingerprint}|${s.after ?? ''}`;
const passId = (r: Obj) => {
    const cam = String((r.pass as Obj | undefined)?.cam);
    return [r.table ?? '', cam, r.rpm, r.ro, Math.round(Number(r[cam]) * 10) / 10].join('|');
};
const followedId = (f: Obj) => [f.table ?? '', f.cam, f.rpm, f.ro, Math.round(Number(f.angle) * 10) / 10].join('|');

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

/**
 * The items in this browser, and which storage keys were there to read. A key that is missing or
 * unreadable says nothing about its items: a cleared browser must not empty the other devices.
 */
export function readItems(store: Store): { items: Items; read: Set<string> } {
    const items: Items = {};
    const read = new Set<string>();
    for (let i = 0; i < store.length; i++) {
        const key = store.key(i)!;
        const session = key.startsWith(EXCLUDED), measured = key.startsWith(MEASURED);
        if (!session && !measured && ![RESTORE, IDLE, PASSES, FOLLOW, VERIFY, ASIDE].includes(key)) continue;
        const text = store.getItem(key) ?? '';
        if (measured) { items[name(key)] = text; read.add(key); continue; }
        let value: unknown;
        try { value = JSON.parse(text); } catch { continue; }
        if (key === VERIFY) {
            if (!Array.isArray(value)) continue;
            for (const vin of value) if (typeof vin === 'string') items[name(key, vin)] = true;
        } else {
            if (!isObj(value)) continue;
            for (const [id, v] of Object.entries(value)) {
                if (key === RESTORE && isObj(v)) {
                    if (isObj(v.beforeTest)) items[name(key, id, 'beforeTest')] = v.beforeTest;
                    for (const s of list(v.history)) items[name(key, id, 'history', snapId(s))] = s;
                } else if (key === PASSES && isObj(v)) {
                    for (const r of list(v.results)) items[name(key, id, 'results', passId(r))] = r;
                    for (const f of list(v.followed)) items[name(key, id, 'followed', followedId(f))] = f;
                } else items[name(key, id)] = v;
            }
        }
        read.add(key);
    }
    return { items, read };
}

const at = (v: unknown) => (isObj(v) && typeof v.at === 'string' ? v.at : '');

/** Writes `items` back in the shapes the hooks read. Keys with no items left are written empty. */
export function writeItems(store: Store, items: Items, read: ReadonlySet<string>): void {
    const docs: Record<string, Obj> = {};
    for (const key of read) if (!key.startsWith(MEASURED)) docs[key] = {};
    for (const [item, value] of Object.entries(items)) {
        const [key, id, part] = pathOf(item);
        if (key.startsWith(MEASURED)) { store.setItem(key, String(value)); continue; }
        docs[key] ??= {};
        if (key === RESTORE) {
            const car = (docs[key][id] ??= { beforeTest: null, history: [] }) as Obj;
            if (part === 'beforeTest') car.beforeTest = value;
            else (car.history as unknown[]).push(value);
        } else if (key === PASSES) {
            const car = (docs[key][id] ??= { results: [], followed: [] }) as Obj;
            (car[part] as unknown[]).push(value);
        } else docs[key][id] = value;
    }
    for (const car of Object.values(docs[RESTORE] ?? {}) as Obj[]) {
        car.history = (car.history as unknown[]).sort((a, b) => (at(a) < at(b) ? -1 : 1)).slice(-HISTORY_MAX);
    }
    for (const [key, doc] of Object.entries(docs)) {
        store.setItem(key, JSON.stringify(key === VERIFY ? Object.keys(doc) : doc));
    }
}

/** The same text for the same value, whatever order its fields were written in. */
export function canonical(v: unknown): string {
    if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
    if (isObj(v)) return `{${Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
    return JSON.stringify(v) ?? 'null';
}

/** When a parked test was last touched: its latest try, or the cable pull after it. */
const idleAt = (v: unknown) => (isObj(v) ? [...list(v.tries).map(at), at(v.unplug)].sort().at(-1) ?? '' : '');

/**
 * Which of two versions of one item stays: negative for `a`. Every rule reads only the two values,
 * so each device comes to the same answer whichever it calls its own.
 */
function prefer(item: string, a: unknown, b: unknown): number {
    const [key, , part] = pathOf(item);
    const newer = (x: string, y: string) => (x === y ? 0 : x > y ? -1 : 1);
    let r = 0;
    if (key === RESTORE && part === 'beforeTest') {
        // Marked by hand is the person's choice, the latest one. Otherwise "before the test" is the
        // first write anywhere: a later one already holds a changed table.
        const marked = (v: unknown) => (isObj(v) && v.from === 'marked' ? 1 : 0);
        r = marked(b) - marked(a) || (marked(a) ? newer(at(a), at(b)) : -newer(at(a), at(b)));
    } else if (key === FOLLOW) {
        // As on one device: a pass is not taken away by a later run that fell short.
        const passed = (v: unknown) => (isObj(v) && v.passed === true ? 1 : 0);
        r = passed(b) - passed(a) || newer(at(a), at(b));
    } else if (key === IDLE) {
        r = newer(idleAt(a), idleAt(b));
    } else if (key === PASSES) {
        const visits = (v: unknown) => (isObj(v) && isObj(v.pass) && Array.isArray(v.pass.visits) ? v.pass.visits.length : 0);
        r = visits(b) - visits(a) || Number((b as Obj).heldN ?? 0) - Number((a as Obj).heldN ?? 0);
    }
    return r || (canonical(a) < canonical(b) ? -1 : 1);
}

/** `mine` and `theirs`, each changed or not since `base`, as one list. */
export function mergeItems(base: Items, mine: Items, theirs: Items): Items {
    const out: Items = {};
    for (const item of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
        const [b, m, t] = [base[item], mine[item], theirs[item]].map(v => (v === undefined ? undefined : canonical(v)));
        if (m === t || t === b) { if (m !== undefined) out[item] = mine[item]; continue; }
        if (m === b) { if (t !== undefined) out[item] = theirs[item]; continue; }
        // Both changed it. Taken away on one side and changed on the other: the change stays.
        if (m === undefined) { out[item] = theirs[item]; continue; }
        if (t === undefined) { out[item] = mine[item]; continue; }
        const first = prefer(item, mine[item], theirs[item]) < 0;
        out[item] = first ? mine[item] : theirs[item];
        const other = first ? theirs[item] : mine[item];
        out[name(ASIDE, `${item} ${canonical(other)}`)] = { item, value: other };
    }
    return out;
}

/** What this browser holds, where items under a key it could not read count as unchanged. */
export function mineOf(base: Items, now: { items: Items; read: ReadonlySet<string> }): Items {
    const out = { ...now.items };
    for (const [item, value] of Object.entries(base)) {
        // A "measured" mark is a key of its own and is never taken away by the app.
        if (!now.read.has(pathOf(item)[0])) out[item] ??= value;
    }
    return out;
}

export const sameItems = (a: Items, b: Items) => canonical(a) === canonical(b);
