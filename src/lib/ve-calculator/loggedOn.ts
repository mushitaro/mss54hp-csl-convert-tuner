/**
 * Which logic patches a drive was RECORDED on, kept apart from the ones the next BIN will carry.
 *
 * The PATCH switches say what the next write puts into the DME. The filter needs a different fact:
 * what the DME was running while the loaded log was being recorded, because one of the tables WOT TH
 * rewrites (`KF_BZ_WDK_VL`) is the table that says which samples were full load, and the one K HOLD
 * rewrites (`kl_rf_korr_rf_min`) says which samples the DME was correcting. The two are the same
 * thing right up to the moment somebody moves a switch over a finished log, and then they are not: a
 * drive that has already happened cannot have been recorded on a switch moved afterwards.
 *
 * One bag used to answer both. The screen kept the map it had derived, the saved session recorded
 * the switches, and reopening it read those switches back as "what the drive ran": other samples
 * were admitted, and the rebuilt BIN was not the BIN that had been saved. See
 * scripts/verify-logged-on.mjs.
 */
import { BinaryParser } from '../binary-engine/parser';
import { bytesAsRun, readLogicPatches, type LogicPatches } from '../binary-engine/patcher';
import { processLogData, timeScaleSeconds } from '../log-engine/filter';
import type { LambdaLimits } from '../log-engine/lambdaGates';
import type { InterpolationPoint, LogDataPoint, LogFilterConfig, VEMap } from '../types';
import { VECalculator, type VeCalcOptions } from './calculator';
import { readEgtTables, type EgtTables } from './egtTables';

/** Just the logic patches out of a larger bag, with every absence read as off. */
export const logicPatchesOf = (bag: Partial<LogicPatches> | null | undefined): LogicPatches => ({
    applyPatch: !!bag?.applyPatch,
    applyWotDisable: !!bag?.applyWotDisable,
    applyTankVentDisable: !!bag?.applyTankVentDisable,
    applyRfKorrHold: !!bag?.applyRfKorrHold,
    // Kept as said: no log is read by it, and absent has to stay "not said" (setDs2Vmax).
    ...(bag?.applyDs2Vmax === undefined ? {} : { applyDs2Vmax: bag.applyDs2Vmax }),
    applyRfKorrGateDrop: !!bag?.applyRfKorrGateDrop,
});

/** What a record says was armed, with a patch it is silent on read off the BASE and never coerced to
 *  off: the same rule as `bytesAsRecorded`, as flags rather than as bytes. */
export const recordedPatches = (base: ArrayBuffer, recorded: Partial<LogicPatches> | undefined): LogicPatches => {
    const det = readLogicPatches(base);
    return logicPatchesOf({
        applyPatch: recorded?.applyPatch ?? det.applyPatch,
        applyWotDisable: recorded?.applyWotDisable ?? det.applyWotDisable,
        applyTankVentDisable: recorded?.applyTankVentDisable ?? det.applyTankVentDisable,
        applyRfKorrHold: recorded?.applyRfKorrHold ?? det.applyRfKorrHold,
        applyRfKorrGateDrop: recorded?.applyRfKorrGateDrop ?? det.applyRfKorrGateDrop,
    });
};

/** The two things a log is read by that a patch rewrites, from the calibration it was recorded on:
 *  the full-load limits, and the EGT tables with the rf_korr floor K HOLD moves. */
export const calibrationOn = (
    base: ArrayBuffer, on: LogicPatches,
): { limits: LambdaLimits | null; egt: EgtTables | null } => {
    const ran = bytesAsRun(base, on);
    return { limits: new BinaryParser(ran).readLambdaLimits(), egt: readEgtTables(ran) };
};

/**
 * The VE map a stored drive derives to, computed and thrown away.
 *
 * The same steps `useVeCalculation.runCalculation` takes to its `newMap`, without the state.
 * Only used to ask which reading reproduces a map that is already stored.
 */
export function replayVe(input: {
    base: ArrayBuffer; map: VEMap; log: LogDataPoint[];
    config: LogFilterConfig; table: InterpolationPoint[];
    on: LogicPatches; optionsFor: (egt: EgtTables | null) => VeCalcOptions;
}): VEMap | null {
    const { map } = input;
    const { limits, egt: asRun } = calibrationOn(input.base, input.on);
    const options = input.optionsFor(asRun);
    const processed = processLogData(
        input.log, 'replay.csv', input.config, input.table, limits);
    const calc = new VECalculator();
    // A held floor the car did not have is read on the stock one, as runCalculation does.
    const egt = options.egt
        ? calc.resolveKHold(map, options.egt, options.rfKorrAir, processed.rawData).egt : null;
    const annotated = calc.annotateRfKorr(map, processed.data, egt, options.rfKorrAir, processed.rawData);
    return calc.calculateNewVEMap(map, annotated,
        { ...options, egt, secondsPerUnit: timeScaleSeconds(processed.rawData) }).newMap;
}

const sameCells = (a: VEMap | null, b: VEMap): boolean => !!a
    && a.data.length === b.data.length
    && a.data.every((row, y) => row.length === b.data[y].length && row.every((v, x) => v === b.data[y][x]));

/**
 * What a stored drive was recorded on.
 *
 * `recorded` settles it: sessions saved since the field exists say so themselves. An older session
 * has only the switches it was saved with, which are right unless WOT TH or K HOLD was moved over
 * the finished log. Its stored map can tell: it was derived before the save, so the reading that
 * reproduces it cell for cell is the one the drive was derived with. Another reading is taken ONLY
 * on an exact match. When none matches (the map was derived under older rules), nothing has been learned and
 * the saved switches stand, as they always did.
 */
export function resolveLoggedOn(input: {
    recorded: LogicPatches | undefined;
    saved: LogicPatches;
    storedMap: VEMap | undefined;
    replay: (on: LogicPatches) => VEMap | null;
}): LogicPatches {
    const { recorded, saved, storedMap, replay } = input;
    if (recorded) return logicPatchesOf(recorded);
    if (!storedMap || sameCells(replay(saved), storedMap)) return saved;
    const flip = (wot: boolean, hold: boolean): LogicPatches => ({
        ...saved,
        applyWotDisable: saved.applyWotDisable !== wot, applyRfKorrHold: !!saved.applyRfKorrHold !== hold,
    });
    return [flip(true, false), flip(false, true), flip(true, true)]
        .find(on => sameCells(replay(on), storedMap)) ?? saved;
}
