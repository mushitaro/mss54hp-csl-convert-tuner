/**
 * What the VANOS work does next on this car, as a pure function of what is known.
 *
 * One answer for two readers: the FIELD TEST tab (which screen, which word on the hub's ring) and the
 * assistant (what it proposes when the driver says "let's start tuning"; owner, 2026-12-23). Kept
 * apart from both so the screen and the voice cannot name different steps.
 *
 *     no BIN                         -> bin            READ
 *     the simulation is not this car -> mismatch       nothing can be measured
 *     a patch the log needs is not   -> patch          the assistant says which, turns them on when
 *       in the car (PATCH, TANK VENT)                  asked and shows WRITE; a person presses it
 *     no driving recorded yet        -> record         LOG, no angle changed
 *     parked test not passed         -> idleTest       CHECK
 *       slow the first way           -> idleRetry      CHECK again, letting go the other way
 *       slow both ways               -> releaseSlow    no road test; SAVE and look at it at the desk
 *       lets go only when the        -> unplugCheck    the cable is pulled once while the cam is held
 *       diagnostic mode is ended                       (useCamTest `needsUnplugCheck`)
 *       held on after the pull       -> unplugFailed   no road test: nothing lets go of the cam when
 *                                                      the cable falls out
 *     first road run not passed      -> followCheck    START, no angle changed
 *       (WOT TH or DS2 VMAX not in the car: patch first, one WRITE before the road; the parked
 *       test needs neither)
 *     cells of this driving          -> measure        START
 *     none                           -> nothingToday   drive and record more
 *
 * A car with no simulation is not stopped (design D8, built 2026-12-26; until then `simulation`
 * was a step of its own and nothing came after it): its cells are the points of its own map where
 * it was driven, searched 5 degrees at a time (drivenCells.ts). A simulation, when the PC has made
 * one, adds its cells, their order and their steps.
 *
 * The patch step is the design's own (§3.9.1: the assistant reads out which patches are missing
 * before anything else) and was not built: on the first car's drive (2026-12-26) WOT TH was not in
 * the car and nobody was told. The design also starts no test until all of them are in (§3.11); here
 * the two that only the road test uses are named at the start and written before the road, because
 * that rule kept a car without WOT TH from its parked test (2026-12-31).
 */

export type FlowStep =
    | 'bin' | 'mismatch' | 'patch' | 'record'
    | 'idleTest' | 'idleRetry' | 'releaseSlow' | 'unplugCheck' | 'unplugFailed'
    | 'followCheck' | 'measure' | 'nothingToday';

export interface FlowFacts {
    hasBin: boolean;
    hasSimulation: boolean;
    /** The simulation is this car's: the VANOS maps, the VE table and the VIN. Null: not known yet. */
    matches: boolean | null;
    /** The patches the next step needs that the car's BIN does not carry, in the manifest's names
     *  (useVanosFlow `patchesMissing`). Empty when all are in, or when no BIN is read. */
    patchesMissing: string[];
    /** The recorded driving has been read (and crossed with the simulation, when there is one). */
    hasDriving: boolean;
    /** The parked test: passed only when the cam was back within the limit. */
    idle: 'todo' | 'passed' | 'slowOnce' | 'slowTwice';
    /** The pulled-cable check is still owed on this car (only where the parked test passed by
     *  ending the diagnostic mode). */
    unplugOwed: boolean;
    /** The cable was pulled and the DME had not let go of the cam when the app looked again. */
    unplugFailed: boolean;
    /** The first road run (no angle changed) passed on this car. */
    followChecked: boolean;
    /** Test cells this driving reaches: the simulation's, and the driven ones it has none for. */
    cells: number;
}

export function flowStep(f: FlowFacts): FlowStep {
    if (!f.hasBin) return 'bin';
    if (f.hasSimulation && f.matches === false) return 'mismatch';
    if (f.patchesMissing.length) return 'patch';
    if (!f.hasDriving) return 'record';
    if (f.idle === 'todo') return 'idleTest';
    if (f.idle === 'slowOnce') return 'idleRetry';
    if (f.idle === 'slowTwice') return 'releaseSlow';
    if (f.unplugFailed) return 'unplugFailed';
    if (f.unplugOwed) return 'unplugCheck';
    if (f.cells === 0) return 'nothingToday';
    return f.followChecked ? 'measure' : 'followCheck';
}
