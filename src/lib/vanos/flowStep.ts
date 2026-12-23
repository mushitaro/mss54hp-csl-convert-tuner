/**
 * What the VANOS work does next on this car, as a pure function of what is known.
 *
 * One answer for two readers: the FIELD TEST tab (which screen, which word on the hub's ring) and the
 * assistant (what it proposes when the driver says "let's start tuning"; owner, 2026-12-23). Kept
 * apart from both so the screen and the voice cannot name different steps.
 *
 *     no BIN                         -> bin            READ
 *     no simulation for this car     -> simulation     the PC computes one
 *     the simulation is not this car -> mismatch       nothing can be measured
 *     no driving recorded yet        -> record         LOG, no angle changed
 *     parked test not passed         -> idleTest       CHECK
 *       slow the first way           -> idleRetry      CHECK again, letting go the other way
 *       slow both ways               -> releaseSlow    no road test; SAVE and look at it at the desk
 *       lets go only when the        -> unplugCheck    the cable is pulled once while the cam is held
 *       diagnostic mode is ended                       (useCamTest `needsUnplugCheck`)
 *       held on after the pull       -> unplugFailed   no road test: nothing lets go of the cam when
 *                                                      the cable falls out
 *     first road run not passed      -> followCheck    START, no angle changed
 *     cells of this driving          -> measure        START
 *     none                           -> nothingToday   drive and record more
 */

export type FlowStep =
    | 'bin' | 'simulation' | 'mismatch' | 'record'
    | 'idleTest' | 'idleRetry' | 'releaseSlow' | 'unplugCheck' | 'unplugFailed'
    | 'followCheck' | 'measure' | 'nothingToday';

export interface FlowFacts {
    hasBin: boolean;
    hasSimulation: boolean;
    /** The simulation is this car's: the VANOS maps, the VE table and the VIN. Null: not known yet. */
    matches: boolean | null;
    /** The recorded driving has been read and crossed with the simulation. */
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
    /** Test cells this driving reaches. */
    cells: number;
}

export function flowStep(f: FlowFacts): FlowStep {
    if (!f.hasBin) return 'bin';
    if (!f.hasSimulation) return 'simulation';
    if (f.matches === false) return 'mismatch';
    if (!f.hasDriving) return 'record';
    if (f.idle === 'todo') return 'idleTest';
    if (f.idle === 'slowOnce') return 'idleRetry';
    if (f.idle === 'slowTwice') return 'releaseSlow';
    if (f.unplugFailed) return 'unplugFailed';
    if (f.unplugOwed) return 'unplugCheck';
    if (f.cells === 0) return 'nothingToday';
    return f.followChecked ? 'measure' : 'followCheck';
}
