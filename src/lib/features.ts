/**
 * Which features a build variant shows — the registry that closes experiments in production.
 *
 * One codebase serves two deployments: production (GitHub Pages, from main, plain `npm run build`)
 * and ACW (Cloudflare Pages, `npm run build:preview`). They are the SAME compiled output —
 * ACW is distinguished only by a `<meta name="app-variant">` the branding script injects, read
 * at runtime by `useIsPreviewBuild()` (build-variant.ts). This registry rides on that: a feature
 * staged `experimental` exists in every bundle and renders only where the variant says `preview`.
 * No compile-time branching, so main and the experiment can never diverge in code — integrating a
 * tested module is a merge plus one word here, not a port.
 *
 * ## Stages
 *
 *   - `stable`        — shown in every variant. What main ships.
 *   - `experimental`  — shown in ACW only. The tab keeps its position and its (EXP.) label;
 *                       production simply does not render it, or its WRITE-manifest rows.
 *   - `preview-only`  — shown in ACW only, like experimental, but NOT awaiting promotion:
 *                       a deliberate decision that production never gets it.
 *
 * ## Promoting a feature (the planned order: rfKorr → idle → inertia)
 *
 *   1. Change its stage below to 'stable' — one word. verify:features pins the production tab set,
 *      so the promotion shows up in that test's diff and cannot happen by accident.
 *   2. Run every verify suite.
 *   3. At main-integration time (a separate, deliberate step — not part of any promotion):
 *      cherry-pick main's own c3db356, merge this branch into main, build the PRODUCTION variant
 *      locally and check the tab set before pushing — the push itself deploys.
 *
 * `sessionSync` is `preview-only` by decision, not by immaturity: production stays local-complete —
 * sessions live in IndexedDB on the device and are sent nowhere — and the production privacy policy
 * says so. Promoting it would falsify that sentence, which is why verify:features asserts the stage.
 */

/** Every tab the app can render. Declared here rather than in page.tsx because the registry below
 *  must name tabs, and the page already imports from lib. The ORDER of tabs is not stated here —
 *  the page owns layout; this file only answers "may this render in this variant". */
export type TabId =
    | 'startup' | 'current' | 'lambda' | 'new' | 'diff' | 'log'
    | 'rfkorr' | 'warmup' | 'inertia' | 'shape' | 'idle' | 'lls' | 'calibration' | 'observe' | 'cowork'
    | 'vanosmap' | 'vanostest' | 'vanosdiff';

export type FeatureStage = 'stable' | 'experimental' | 'preview-only';

export type FeatureName =
    | 've' | 'rfKorr' | 'shape' | 'idle' | 'lls' | 'inertia' | 'calibration' | 'observe' | 'sessionSync' | 'assistantBridge'
    | 'cowork' | 'vanos' | 'bleDongle';

export const FEATURES: Record<FeatureName, { stage: FeatureStage; tabs: readonly TabId[] }> = {
    // The trunk. WARMUP is inside it, not beside it: the warmup table is generated from the VE
    // result (`generateWarmupMap(newMap)`), so there is no state of the world where warmup is
    // promoted and VE is not. main ships exactly these tabs today.
    ve: { stage: 'stable', tabs: ['current', 'lambda', 'new', 'diff', 'log', 'warmup'] },
    // Promotion order when each is proven on the car: rfKorr first, then idle, then inertia.
    rfKorr: { stage: 'experimental', tabs: ['rfkorr'] },
    /**
     * SHIPPED, and still marked experimental where the reader sees it (operator, 2026-08-26).
     *
     * The two are not in conflict. This stage decides whether the surfaces RENDER; the tab's own
     * label — `SHAPE (EXP.)` — is what tells the reader how much to trust them, and it stays.
     * Promoting it out of turn is deliberate: the SHAPE write is a MODE on the ALPHA-N write rather
     * than a table of its own, so it cannot reach the flash without the stable feature beside it
     * being armed first, and the manifest now locks it that way.
     *
     * The tab and the SHAPE row of the WRITE manifest travel together, because one stage decides
     * both. Shipping half of it would put a tab in front of a contribution the WRITE menu could
     * not name.
     */
    shape: { stage: 'stable', tabs: ['shape'] },
    idle: { stage: 'experimental', tabs: ['idle'] },
    /**
     * The micro-throttle ring. Experimental because the thing it claims — that flattening the ring
     * lifts the phase margin from 39 to 46 degrees — is COMPUTED and has never been read back off
     * the car. The direction was confirmed by feel on a hand-applied table; the number was not.
     *
     * It shares `KF_LLS_TV` with `idle`, and `composeLlsTv` is what keeps one owner per cell.
     */
    lls: { stage: 'experimental', tabs: ['lls'] },
    inertia: { stage: 'experimental', tabs: ['inertia'] },
    calibration: { stage: 'experimental', tabs: ['calibration'] },
    /**
     * OBSERVE — a run that records up to four RAM addresses the operator names, as raw bytes,
     * beside block 3. For the moment a tune runs into a symbol nobody has named yet: stop tuning,
     * watch the address while the owner does what the plan asks, name it from what moved, go back.
     *
     * Experimental, and it is a research instrument rather than a tune: what it reads is whatever
     * the operator points it at, so it stays out of production until there is a reason for a
     * production owner to point it anywhere.
     */
    observe: { stage: 'experimental', tabs: ['observe'] },
    // Never promoted — see the header. Owns no tab; its surfaces (SYNC, the store panel) are
    // gated where they render, on the same variant bit this registry reads.
    sessionSync: { stage: 'preview-only', tabs: [] },
    /**
     * ASSISTANT — the owner's assistant reaching this tab through the bridge (TSUNAGI///Matrix,
     * matrix-tsunagi/bridge): read the state and the log, start a log, stop it on a spoken yes.
     * Never connect, write or flash; there is no tool for them.
     *
     * `preview-only` by decision, like sessionSync and for the same reason twice over: it needs a
     * backend production does not have (`/api/bridge/ticket`), and it sends what the assistant asks
     * for off the device — production's privacy policy says that build sends nothing. Owns no tab;
     * its surfaces (the ASSISTANT section of the store panel, the header chip) are gated where they
     * render.
     */
    assistantBridge: { stage: 'preview-only', tabs: [] },
    /**
     * CO-WORK — the session's record with the assistant (src/lib/notebook): the plan for a drive, the
     * driver's own words on the log's clock, and what was found, as the car and the desk wrote them.
     * Its surfaces are the tab, the DASH strip, the marks on the log chart and the M menu's line.
     *
     * `preview-only` by decision, for the reason the two above are: it travels with SYNC and the
     * assistant, and the privacy policy describes it as an ACW feature (§10). A production build
     * never opens its database (store.ts).
     */
    cowork: { stage: 'preview-only', tabs: ['cowork'] },
    /**
     * VANOS — the cam work (Motion, OpenWAM `CSL_Simulator/docs/MOTION_DESIGN.md`; operator,
     * 2026-12-18). Drive the usual road, see where the car can be held, compare the air at the cam
     * angles the OpenWAM calculation estimated, then write the VANOS maps and kf_rf_soll together and
     * settle them with the VE run. The calculation stays in OpenWAM; this tab reads its estimate file
     * (src/lib/vanos/estimate.ts).
     *
     * Experimental: ACW only, and in ACW open to anyone from the start (D6) — the safety lives in the
     * code and its checks, not in an account. M1 is the shell: the mode, the record shape, the tab,
     * and the estimate file read and checked against the loaded binary. The cam command (M5) and the
     * writes (M6) are not here yet, so the mode owns no WRITE row.
     *
     * Three tabs, in the VE mode's manner (owner, 2026-12-19, design canvas "VANOS タブの画面設計"):
     * SIMULATION MAP (intake, exhaust, overlap and VE as a grid and a surface: BASE, SIMULATION and
     * the change between them), FIELD TEST (the drive that checks the simulation, drawn as it runs,
     * and the cam test that holds it) and DIFFERENCE (BASE, SIMULATION and what the car did, two at a
     * time; RESULT and CHANGE, the write's plan, sit under it).
     */
    vanos: { stage: 'experimental', tabs: ['vanosmap', 'vanostest', 'vanosdiff'] },
    /**
     * BLE DONGLE — the K-line over TSUNAGI's own Bluetooth dongle (`dongle/`), for the iPhone.
     *
     * Experimental because neither the board nor the radio has met a car yet. It also adds a browser
     * permission the production privacy policy does not mention, so promoting it is a change to that
     * page as well as to this word. Owns no tab: it is one more answer from `detectTransportKind`.
     *
     * Separate from `BLE_HAZARDS_PROVEN` (webBleTransport.ts), which decides what the link may do once
     * it is offered. Promoting this one opens nothing that erases.
     */
    bleDongle: { stage: 'experimental', tabs: [] },
};

/**
 * The dev server counts as ACW. The meta is injected post-build, so `next dev` never carries
 * it — and a dev session with the experiments hidden would be a dev session on the wrong app.
 * NODE_ENV is inlined by Next at compile time: 'production' in BOTH deployed variants (they come
 * out of the same `next build`), 'development' only under `next dev`. The same discrimination
 * OfflineCache already uses to skip the service worker in dev.
 */
export const DEV_VARIANT_IS_PREVIEW = process.env.NODE_ENV !== 'production';

/** Whether a feature may render in this variant. `startup` belongs to no feature and always shows. */
export function featureEnabled(name: FeatureName, isPreview: boolean): boolean {
    const stage = FEATURES[name].stage;
    return stage === 'stable' || isPreview;
}

/**
 * MODE — which of the three runs a session can be started as, and who owns each.
 *
 * A surface this registry has to speak for beyond tabs: a tab is not the only thing a feature
 * owns. MODE hides tabs, so a variant that offered IDLE while the IDLE tab was closed would
 * collapse the strip to STARTUP alone and
 * leave no way back except finding the corner again — which is exactly the trap the removed IDLE
 * MODE switch sprang, and it would have shipped to production.
 *
 * Keyed by `ProcessId`, deliberately not typed as one: `ProcessId` lives in log-engine, this file
 * imports nothing, and the page asserts the two agree by using this map to filter that union. What
 * `satisfies` pins here is the other half — every value is a real FeatureName, so renaming a
 * feature stops this compiling rather than silently opening a mode.
 */
export const MODE_FEATURES = {
    VE: 've',
    IDLE: 'idle',
    LLS: 'lls',
    INERTIA: 'inertia',
    OBSERVE: 'observe',
    VANOS: 'vanos',
} as const satisfies Record<string, FeatureName>;

/** The MODE ids, as this registry knows them. */
export type ModeId = keyof typeof MODE_FEATURES;

/** Which modes this variant may offer, in declaration order. Never empty — `ve` is the trunk. */
export function enabledModes(isPreview: boolean): ModeId[] {
    return (Object.keys(MODE_FEATURES) as ModeId[])
        .filter(id => featureEnabled(MODE_FEATURES[id], isPreview));
}

/**
 * Which tabs each MODE stands up, IN THE ORDER IT STANDS THEM UP.
 *
 * The order is here and not in the page, which reverses what the note on `TabId` above says, and
 * the reversal is the point: there is no longer ONE reading order to be the page's. VE reads
 * current → measured → derived; an idle run reads run → evidence → bytes, and putting the run's own
 * panel fourth because that is where it sits in the VE list makes the mode's first screen the
 * hardest one to find. The page still owns LAYOUT — where the strip is, how it scrolls, what a tab
 * looks like — it just no longer owns the sequence.
 *
 * VE is listed rather than left as "everything", which it was for one build and which was wrong in
 * the obvious way: it stood up the IDLE and INERTIA tabs inside the VE workflow, where they belong
 * to no step of it (operator, 2026-09-03).
 *
 * `calibration` is in all three: the item browser is where any of these ends up when the question
 * becomes "what does the byte actually say". `log` is in two, wearing a different name in each —
 * see the tab's label.
 *
 * Typed against `string` rather than `ProcessId`, because that type lives in log-engine and this
 * file imports nothing. The real check is at the call site: the page indexes this with a
 * `ProcessId`, so a profile added without an entry here stops the page compiling. verify:features
 * covers the other direction — every tab must be reachable from at least one mode, or adding one
 * makes it invisible everywhere.
 */
// CO-WORK last in every mode. Not second, though a drive starts there: second is the run's own
// panel, by the rule below, and the notebook does not displace it. The DASH strip and the M menu
// open it from anywhere.
const VE_TABS = [
    'startup', 'current', 'lambda', 'new', 'diff', 'log', 'shape', 'warmup', 'rfkorr', 'calibration', 'cowork',
] as const;

export const MODE_TABS = {
    VE: VE_TABS,
    // Retired, and reopened sessions still name it. An EGT log feeds the VE surfaces, so it reads
    // the VE workflow; what it cannot do is be started — see LogProfile.runnable.
    EGT: VE_TABS,
    // The run first. Standing beside a car with the bonnet up, IDLE is the screen; IDLE LOG is the
    // evidence behind what it just said, and CALIBRATION is the bytes every threshold came from.
    IDLE: ['startup', 'idle', 'log', 'calibration', 'cowork'],
    // Same shape as IDLE, for the same reason: the run is the screen, LOG is the evidence behind
    // it, CALIBRATION is the bytes. Unlike IDLE this one is driven, so the log tab is not optional
    // — Td and the operating band come out of the samples, not out of the map.
    LLS: ['startup', 'lls', 'log', 'calibration', 'cowork'],
    // No log tab: an inertia run has no per-sample view yet. The estimate and its regression are
    // the panel's, and a tab that opened on nothing would be a destination that does nothing.
    INERTIA: ['startup', 'inertia', 'calibration', 'cowork'],
    // The plan and the watched bytes first; LOG is the run behind them; CALIBRATION is where the
    // unnamed symbol was met, and where the name it earns is checked against the code.
    OBSERVE: ['startup', 'observe', 'log', 'calibration', 'cowork'],
    // The drive is the screen, as in IDLE and LLS: the three VANOS tabs second, in the order the work
    // takes them (look at the simulation, drive the test, compare), LOG the evidence behind it,
    // CALIBRATION the bytes (the two VANOS maps live in its catalog). Step 3 is not here — it is a
    // VE run, and runs in the VE mode with the VE tabs.
    VANOS: ['startup', 'vanosmap', 'vanostest', 'vanosdiff', 'log', 'calibration', 'cowork'],
} as const satisfies Record<string, readonly TabId[]>;

/**
 * WHICH WRITE-MANIFEST ROWS EACH MODE OFFERS — the fourth surface this registry has had to speak
 * for, and it arrived by exactly the route the two above it did.
 *
 * `MODE_TABS` hides the tabs a mode does not use. It had nothing to say about the WRITE menu, so an
 * IDLE session was still offered ALPHA-N, SHAPE, WARMUP and RF KORR: four derivations of
 * `kf_rf_soll` that a stationary idle run produces no evidence for, listed above the one row that
 * session can actually arm (operator, 2026-09-03).
 *
 * The line is WHAT THE SESSION PRODUCES. A WRITE row is a derivation — the mode decides which
 * derivation this run is making, so the mode owns the row. RESTORE and PATCH are not derivations:
 * putting a drifted table back to stock, or turning the MAP diagnostic off, is repair and
 * configuration, true whichever run you are on. Those groups are not filtered, and
 * `MODE_FREE_WRITE_ROWS` says so out loud rather than leaving it to the absence of an entry.
 *
 * Row ids, not features, because the mapping is not one-to-one in either direction: `shape` belongs
 * to the `shape` feature and to the VE mode, and `cal:*` rows belong to `calibration` — a feature
 * whose tab every mode stands up, because "what does the byte actually say" is a question from all
 * three.
 */
export const MODE_WRITES = {
    VE: ['alphan', 'shape', 'warmup', 'rfkorr'],
    // Retired, and reads the VE workflow — see MODE_TABS.
    EGT: ['alphan', 'shape', 'warmup', 'rfkorr'],
    IDLE: ['idle'],
    LLS: ['lls'],
    INERTIA: ['inertia'],
    // Nothing. An observation run names a symbol; it never derives a value to write.
    OBSERVE: [],
    // One row for three tables: the two VANOS maps and the kf_rf_soll cells their change reaches,
    // written together (design §3.6, M6) through CALIBRATION edits and the ALPHA-N composition.
    VANOS: ['vanos'],
} as const satisfies Record<string, readonly string[]>;

/**
 * Rows in the WRITE group that no mode owns.
 *
 * `cal:*` is a value the operator typed on the CALIBRATION tab. It is not derived from a run, so no
 * run's mode can be its owner, and the tab it comes from is open in every mode.
 */
export const MODE_FREE_WRITE_ROWS = (id: string): boolean => id.startsWith('cal:');

/**
 * Whether a WRITE-group row belongs on screen in this mode.
 *
 * An unknown mode shows everything: a reopened session naming a profile this registry has not heard
 * of must not silently hide the row that would write it.
 */
export function writeRowInMode(rowId: string, mode: string): boolean {
    if (MODE_FREE_WRITE_ROWS(rowId)) return true;
    const owned = (MODE_WRITES as Record<string, readonly string[]>)[mode];
    if (!owned) return true;
    // A row no mode claims is a row this function must not hide — it would vanish everywhere.
    const claimed = Object.values(MODE_WRITES).some(rows => (rows as readonly string[]).includes(rowId));
    return claimed ? owned.includes(rowId) : true;
}

/**
 * Tabs a mode stands up WITHOUT owning, declared rather than tolerated.
 *
 * `log` is the evidence viewer, and both the driving run and the stationary one have evidence. It
 * wears a different name in each arrangement (CORRECTED LOG / IDLE LOG) and draws a different
 * table, but it is one tab in one slot, so it has one owner: `ve`, which is the trunk and always
 * stable, so the tab is open wherever any mode asks for it. Owning it twice is what the registry
 * forbids; sharing it is what this says out loud.
 *
 * `startup` needs no entry (it belongs to no feature) and neither does `calibration` (its owner is
 * not any mode's own feature, so no mode is borrowing another's).
 */
export const SHARED_TABS: readonly TabId[] = ['log'];

/** The tabs this variant may render, in no particular order — layout belongs to the page. */
export function enabledTabs(isPreview: boolean): ReadonlySet<TabId> {
    const out = new Set<TabId>(['startup']);
    for (const name of Object.keys(FEATURES) as FeatureName[]) {
        if (featureEnabled(name, isPreview)) FEATURES[name].tabs.forEach(t => out.add(t));
    }
    return out;
}
