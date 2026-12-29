/**
 * Which backup may be written into which DME.
 *
 * Two ways to be wrong, and both are checked: hiding the right backup from an owner whose DME has
 * lost its VIN, and letting another car's backup through.
 */
import { healthyPair, aifEntry, AIF_POINTER } from './sim/sim-dme.mjs';
import {
    refuseRestore, compareBlocks, blocksIntact, backupHoldsVin, vinInBlocks, vinReadable, maskVin,
    vinTailMatches, describeCandidate,
} from '../src/lib/dme-link/serviceRecovery.ts';

let fails = 0;
const check = (n, c, d = '') => { console.log('  ' + (c ? 'PASS' : 'FAIL') + '  ' + n + (c ? '' : ' — ' + d)); if (!c) fails++; };

const MINE = 'TESTVIN0000000001', OTHER = 'TESTVIN0000000002';
const rec = (vin, pair, extra = {}) => ({ at: 1, vin, mock: false, buffer: pair.slice().buffer, ...extra });
const mine = healthyPair(MINE), other = healthyPair(OTHER, { filler: 0x22 });
const blank = new Uint8Array(16384).fill(0xFF);
/** The first `n` bytes back, the rest still erased: a restore cut short. */
const partly = (pair, n) => { const d = blank.slice(); d.set(pair.subarray(0, n)); return d; };
const dme = (over) => ({ vin: 'UNKNOWN', mock: false, blocks: blank, ...over });

console.log('\n[the DME still reports its VIN]');
check('the same VIN is allowed, nothing typed', refuseRestore(dme({ vin: MINE }), rec(MINE, mine), '') === null);
check('another VIN is refused, whatever is typed', refuseRestore(dme({ vin: MINE }), rec(OTHER, other), OTHER.slice(-7)) === 'otherVin');

console.log('\n[the DME has lost its VIN]');
check('a fully erased DME is offered the backup', refuseRestore(dme(), rec(MINE, mine), null) === null);
check('but not written without the VIN tail', refuseRestore(dme(), rec(MINE, mine), '') === 'vinTail');
check('nor with another car\'s tail', refuseRestore(dme(), rec(MINE, mine), OTHER.slice(-7)) === 'vinTail');
check('and is written with the right one', refuseRestore(dme(), rec(MINE, mine), MINE.slice(-7)) === null);
check('not offered before the sector has been read', refuseRestore(dme({ blocks: null }), rec(MINE, mine), null) === 'notRead');
for (const n of [0x120, 0x900, 0x1D60, 0x2100]) {
    check(`restored up to 0x${n.toString(16)}: own backup fits`, refuseRestore(dme({ blocks: partly(mine, n) }), rec(MINE, mine), null) === null);
    check(`restored up to 0x${n.toString(16)}: another car's does not, even with its own tail`,
        refuseRestore(dme({ blocks: partly(mine, n) }), rec(OTHER, other), OTHER.slice(-7)) === 'otherContents');
}
{
    const d = partly(mine, 0x1D54); d[0x1D54] = mine[0x1D54] | 0x03;
    check('a half-programmed byte counts as missing, not as different', compareBlocks(d, mine, true).contradicting === 0);
}
{
    const older = healthyPair(MINE, { used: 2 });
    const now = healthyPair(MINE, { used: 6, records: 2 }); now.fill(0xFF, AIF_POINTER, AIF_POINTER + 46);
    check('an older backup of the same car is offered', refuseRestore(dme({ blocks: now }), rec(MINE, older), null) === null);
    check('and says it is older', describeCandidate(dme({ blocks: now }), rec(MINE, older)).comparison.newerOnDme > 0);
}

console.log('\n[a backup that is not one]');
{
    const damaged = mine.slice(); damaged.fill(0xFF, AIF_POINTER, AIF_POINTER + 46);
    check('filed under a VIN it does not hold: known VIN', refuseRestore(dme({ vin: MINE }), rec(MINE, damaged), '') === 'incomplete');
    check('filed under a VIN it does not hold: lost VIN', refuseRestore(dme(), rec(MINE, damaged), MINE.slice(-7)) === 'incomplete');
    check('no VIN at all', refuseRestore(dme(), rec(undefined, mine), MINE.slice(-7)) === 'incomplete');
    check('the wrong size', !backupHoldsVin(mine.subarray(0, 8192), MINE));
}
check('PRACTICE into a real DME', refuseRestore(dme({ vin: MINE }), rec(MINE, mine, { mock: true }), '') === 'origin');
check('a real backup into PRACTICE', refuseRestore(dme({ vin: MINE, mock: true }), rec(MINE, mine), '') === 'origin');
check('PRACTICE into PRACTICE, which holds no records', refuseRestore(dme({ vin: MINE, mock: true }), rec(MINE, blank, { mock: true }), '') === null);

console.log('\n[is anything missing at all]');
check('whole', blocksIntact(mine, mine));
check('one byte short', (() => { const d = mine.slice(); d[AIF_POINTER + 3] = 0xFF; return !blocksIntact(d, mine); })());
check('a second AIF record short', !blocksIntact(healthyPair(MINE), healthyPair(MINE, { records: 2 })));
check('a flash slot used since is not a loss', blocksIntact(healthyPair(MINE, { used: 6 }), mine));

console.log('\n[reading and hiding the VIN]');
check('found through the DME\'s pointer', vinInBlocks(mine, AIF_POINTER) === MINE);
check('null on an erased sector', vinInBlocks(blank, AIF_POINTER) === null);
check('null when the DME gave no pointer', vinInBlocks(mine, null) === null);
check('a half-written record is not a VIN', (() => { const d = blank.slice(); d.set(aifEntry(MINE).subarray(0, 6), AIF_POINTER); return vinInBlocks(d, AIF_POINTER) === null; })());
check('UNKNOWN is not a VIN', !vinReadable('UNKNOWN') && !vinReadable(null) && !vinReadable('AB?DEFGHJKLMNPRST'));
check('the list does not show what must be typed', !maskVin(MINE).includes(MINE.slice(-7)) && describeCandidate(dme(), rec(MINE, mine)).vinLabel === maskVin(MINE));
check('case and spaces are forgiven, length is not', vinTailMatches('TESTVINN00ABCD', ' n00abcd ') && !vinTailMatches(MINE, '1') && !vinTailMatches(MINE, ''));

console.log(`\n${fails ? `${fails} FAILED` : 'all passed'}`);
process.exit(fails ? 1 : 0);
