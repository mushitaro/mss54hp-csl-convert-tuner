/**
 * What the workspace holds that the session's record does not, field by field.
 *
 * Values are compared by identity first, which is what a derivation re-run or a switch changes, and
 * by content when that differs: the calibration edits come back as a new array when the catalog
 * loads behind them, and a map derived twice from one log is the same map.
 */
export function sameValue(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
    return false;
}

/** A map is its cells; its object is new after every derivation. */
const cells = (v: unknown): unknown => (v && typeof v === 'object' && 'data' in v ? (v as { data: unknown }).data : v);

/** The fields of `now` that differ from `then`. Fields only `then` has are not inputs of a save. */
export function changedSince<T extends object>(then: T, now: T): (keyof T)[] {
    return (Object.keys(now) as (keyof T)[]).filter(k => !sameValue(cells(then[k]), cells(now[k])));
}

const SWITCHES: Record<string, string> = {
    patch: 'PATCH', wotThreshold: 'WOT TH', tankVent: 'TANK VENT', kHold: 'K HOLD', ds2Vmax: 'DS2 VMAX',
    warmup: 'WARMUP', restoreWot: 'WOT FUEL', writeVe: 'ALPHA-N', rfKorrArmed: 'RF KORR',
};

/**
 * The unsaved work in words, for the assistant to read out. `changed` is null when there is nothing
 * to compare with (a session never opened from the store nor saved): then all of it is unsaved.
 */
export function describeUnsaved(
    changed: readonly string[] | null,
    has: { hasMap: boolean; edits: readonly string[]; samples: number },
): string[] {
    const moved = (k: string) => !changed || changed.includes(k);
    const items: string[] = [];
    if (has.hasMap && moved('map')) items.push('the tuned map');
    if (moved('calEditsArmed') && (has.edits.length || changed)) {
        const n = has.edits.length;
        items.push(n ? `${n} calibration edit${n > 1 ? 's' : ''} (${has.edits.slice(0, 6).join(', ')}${n > 6 ? ', …' : ''})` : 'calibration edits taken back');
    }
    if (has.samples && moved('logLen')) items.push(`the log (${has.samples} samples)`);
    const switches = changed?.filter(k => k in SWITCHES).map(k => SWITCHES[k]) ?? [];
    if (switches.length) items.push(`switches moved (${switches.join(', ')})`);
    return items.length ? items : ['the changes on the screen'];
}
