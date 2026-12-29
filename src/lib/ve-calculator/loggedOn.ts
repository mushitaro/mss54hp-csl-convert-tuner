/**
 * Which logic patches a drive was RECORDED on, kept apart from the ones the next BIN will carry.
 *
 * The PATCH switches say what the next write puts into the DME. The filter needs a different fact:
 * what the DME was running while the loaded log was being recorded, because one of the tables WOT TH
 * rewrites (`KF_BZ_WDK_VL`) is the table that says which samples were full load. The two are the same
 * thing right up to the moment somebody moves a switch over a finished log, and then they are not: a
 * drive that has already happened cannot have been recorded on a switch moved afterwards.
 *
 * One bag used to answer both. The screen kept the map it had derived, the saved session recorded
 * the switches, and reopening it read those switches back as "what the drive ran": other samples
 * were admitted, and the rebuilt BIN was not the BIN that had been saved. See
 * scripts/verify-logged-on.mjs.
 */
import { BinaryParser } from '../binary-engine/parser';
import { bytesAsRun, type LogicPatches } from '../binary-engine/patcher';
import { processLogData } from '../log-engine/filter';
import type { LambdaLimits } from '../log-engine/lambdaGates';
import type { InterpolationPoint, LogDataPoint, LogFilterConfig, VEMap } from '../types';
import { APP_CONFIG } from '../../config/constants';
import { VECalculator, type VeCalcOptions } from './calculator';
import { tuneRfKorrTable } from './rfKorrTuner';

/** Just the logic patches out of a larger bag, with every absence read as off. */
export const logicPatchesOf = (bag: Partial<LogicPatches> | null | undefined): LogicPatches => ({
    applyPatch: !!bag?.applyPatch,
    applyWotDisable: !!bag?.applyWotDisable,
    applyTankVentDisable: !!bag?.applyTankVentDisable,
    applyRfKorrGateDrop: !!bag?.applyRfKorrGateDrop,
});

/** The full-load limits of the calibration a drive was recorded on. */
export const lambdaLimitsOn = (base: ArrayBuffer, on: LogicPatches): LambdaLimits | null =>
    new BinaryParser(bytesAsRun(base, on)).readLambdaLimits();

/**
 * The VE map a stored drive derives to, computed and thrown away.
 *
 * The same four steps `useVeCalculation.runCalculation` takes to its `newMap`, without the state.
 * Only used to ask which of two readings reproduces a map that is already stored.
 */
export function replayVe(input: {
    base: ArrayBuffer; map: VEMap; log: LogDataPoint[];
    config: LogFilterConfig; table: InterpolationPoint[];
    on: LogicPatches; options: VeCalcOptions;
}): VEMap | null {
    const { map, options } = input;
    const processed = processLogData(
        input.log, 'replay.csv', input.config, input.table, lambdaLimitsOn(input.base, input.on));
    const calc = new VECalculator();
    const annotate = (points: LogDataPoint[]) =>
        calc.annotateRfKorr(map, points, options.egt, options.rfKorrAir, processed.rawData);
    const tunedRfKorr = options.egt
        ? tuneRfKorrTable(map, annotate(processed.rfKorrData), options.egt,
            { rpm: APP_CONFIG.MSS54HP.AXIS_RPM, load: APP_CONFIG.MSS54HP.AXIS_LOAD },
            options.rfKorrThresholds ?? {})
        : null;
    return calc.calculateNewVEMap(map, annotate(processed.data), { ...options, tunedRfKorr }).newMap;
}

const sameCells = (a: VEMap | null, b: VEMap): boolean => !!a
    && a.data.length === b.data.length
    && a.data.every((row, y) => row.length === b.data[y].length && row.every((v, x) => v === b.data[y][x]));

/**
 * What a stored drive was recorded on.
 *
 * `recorded` settles it: sessions saved since the field exists say so themselves. An older session
 * has only the switches it was saved with, which are right unless WOT TH was moved over the finished
 * log. Its stored map can tell: it was derived before the save, so the reading that reproduces it
 * cell for cell is the one the drive was derived with. The other reading is taken ONLY on an exact
 * match. When neither matches (the map was derived under older rules), nothing has been learned and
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
    const other = { ...saved, applyWotDisable: !saved.applyWotDisable };
    return sameCells(replay(other), storedMap) ? other : saved;
}
