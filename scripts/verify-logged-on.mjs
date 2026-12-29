/**
 * Moving a PATCH switch over a finished log must not change the tune when the session is reopened.
 *
 * WOT TH rewrites `KF_BZ_WDK_VL`, the table that says which samples were full load. The app filtered
 * a log by the switches at the time it was loaded, saved the switches as they stood at SAVE, and
 * replayed the log by the saved ones. Move WOT TH in between and the reopened session admitted other
 * samples and rebuilt other bytes, with nothing on screen saying so: 14 bytes on this drive, 11 VE
 * cells by up to 3.6 %, in both directions.
 *
 * The four hashes below are the app's own DOWNLOAD TUNED, measured in Chromium from the 2.2.2
 * production build (BASE → CSV → flip WOT TH → DOWNLOAD → SAVE → reload → CONTINUE → DOWNLOAD).
 * `REOPENED_BEFORE` is the defect, kept so this file keeps proving that it is a different BIN.
 * Never paste this script's own output into them.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { BinaryParser } from '../src/lib/binary-engine/parser.ts';
import { BinaryPatcher, readLogicPatches } from '../src/lib/binary-engine/patcher.ts';
import { DEFAULT_FILTER_CONFIG } from '../src/lib/log-engine/filterDefaults.ts';
import { APP_CONFIG } from '../src/config/constants.ts';
import { parseLogFile } from '../src/lib/log-engine/parser.ts';
import { readEgtTables } from '../src/lib/ve-calculator/egtTables.ts';
import { readRfPtKorrCurves } from '../src/lib/ve-calculator/chargeTemp.ts';
import { logicPatchesOf, replayVe, resolveLoggedOn } from '../src/lib/ve-calculator/loggedOn.ts';

const SAVED = {
    thenOn: '2108e834603315caa83be9791a99d12a89e83a3b224cc625f99cbc4307039426',
    thenOff: '22ad8e5cc8a2054924fbaa5368e71ede300c488174e9cad219be4c475ba4b1fc',
};
const REOPENED_BEFORE = {
    thenOn: 'ae6e15ce14c7c34288e7c3d1ee1f45d892a34d88faaaa17824e7ba808771be94',
    thenOff: 'bb6214a8823d94e599b8b5d7bc12dba3243620db94de738d5d60323da1d1302d',
};

let fails = 0;
const check = (n, c, d = '') => { console.log('  ' + (c ? 'PASS' : 'FAIL') + '  ' + n + (c ? '' : ' — ' + d)); if (!c) fails++; };
const at = (p) => new URL(`../${p}`, import.meta.url);

const raw = fs.readFileSync(at('public/mock/csl-0401-community-patch-v1.partial.bin'));
const base = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
const map = new BinaryParser(base).getVETable();
const log = parseLogFile(fs.readFileSync(at('scripts/fixtures/practice-drive.testo.csv'), 'utf8'));
const config = DEFAULT_FILTER_CONFIG;
const table = APP_CONFIG.MSS54HP.INTERPOLATION_TABLE;
const curves = readRfPtKorrCurves(base);
// veCalcOptionsFor(config, egt, false, curves), as in verify-file-workflow.mjs.
const options = {
    rfKorrSource: config.rfKorrSource, rfKorrMode: config.rfKorrMode, applyRfKorr: config.applyRfKorr,
    writeRfKorr: false, veMethod: config.veMethod, directAuthority: config.directAuthority,
    rfKorrSettleSec: config.rfKorrSettleSec,
    minCellSamples: config.minVeCellSamples, minCellWeight: config.minVeCellWeight,
    normaliseTo: config.normaliseChargeTemp ? curves : null,
    rfKorrAir: { curves, assumedPressureMbar: config.assumedAmbientPressure },
    rfKorrThresholds: { minCellSamples: config.rfKorrMinCellSamples, minCellWeight: config.rfKorrMinCellWeight },
    egt: readEgtTables(base),
};
const stock = logicPatchesOf(readLogicPatches(base));
const wotOn = { ...stock, applyWotDisable: true };
const replay = (on) => replayVe({ base, map, log, config, table, on, options });

/** DOWNLOAD TUNED: the VE map, the switches, the checksum. */
const build = (ve, switches) => {
    const p = new BinaryPatcher(base);
    p.setVETableData(ve.data);
    if (switches.applyPatch) p.disableMapCorrection(); else p.enableMapCorrection();
    p.setWOTThreshold(switches.applyWotDisable);
    p.setTankVentDisable(switches.applyTankVentDisable);
    p.setRfKorrGateFloor(!!switches.applyRfKorrGateDrop);
    p.applyChecksumCorrection();
    return crypto.createHash('sha256').update(new Uint8Array(p.getBuffer())).digest('hex');
};

for (const [name, key, recordedOn, savedWith] of [
    ['log on the stock threshold, then WOT TH on', 'thenOn', stock, wotOn],
    ['log with WOT TH in the car, then off for the road BIN', 'thenOff', wotOn, stock],
]) {
    console.log(`\n[${name}]`);
    const storedMap = replay(recordedOn);   // what the screen derived, and SAVE stored
    check('the saved BIN is the one the app downloaded', build(storedMap, savedWith) === SAVED[key], build(storedMap, savedWith));
    check('replaying by the saved switches gives another BIN (the defect)',
        build(replay(savedWith), savedWith) === REOPENED_BEFORE[key] && SAVED[key] !== REOPENED_BEFORE[key]);

    let replays = 0;
    const counted = (on) => { replays++; return replay(on); };
    const fresh = resolveLoggedOn({ recorded: recordedOn, saved: savedWith, storedMap, replay: counted });
    check('a session that recorded its drive reopens to the saved BIN', build(replay(fresh), savedWith) === SAVED[key]);
    check('  and is believed without a replay', replays === 0, `${replays} replays`);

    const old = resolveLoggedOn({ recorded: undefined, saved: savedWith, storedMap, replay });
    check('a session saved before that reopens to the saved BIN too', build(replay(old), savedWith) === SAVED[key]);
}

console.log('\n[an older session is only re-read when its own map proves the other reading]');
{
    const untouched = resolveLoggedOn({ recorded: undefined, saved: wotOn, storedMap: replay(wotOn), replay });
    check('no switch moved: the saved switches stand', untouched.applyWotDisable === true);
    const foreign = { ...map, data: map.data.map(r => r.map(v => v * 1.5)) };
    const unknown = resolveLoggedOn({ recorded: undefined, saved: wotOn, storedMap: foreign, replay });
    check('neither reading reproduces the map: the saved switches stand', unknown.applyWotDisable === true);
    const noMap = resolveLoggedOn({ recorded: undefined, saved: wotOn, storedMap: undefined, replay });
    check('no stored map: the saved switches stand', noMap.applyWotDisable === true);
}

console.log('\n[the page asks the log, not the switches]');
{
    // The page has no seam to call from here, so the wiring is read out of its text.
    const page = fs.readFileSync(at('src/app/page.tsx'), 'utf8');
    check('the live filter limits come from loggedOn first', page.includes('lambdaLimitsOn(binaryBuffer, loggedOn ?? togglesNow)'));
    check('SAVE records it', /const buildSettings[\s\S]*?loggedOn: logFileState\.rawLogData\?\.length \? loggedOn/.test(page));
    check('reopening resolves it', /const handleOpenSession[\s\S]*?resolveLoggedOn\(\{\s*recorded: session\.tuneSettings\?\.loggedOn/.test(page));
    check('a run records it when it starts', /liveRun\.start\(\{[^}]*loggedOn: togglesNow/.test(page));
    check('recovery reads it back', page.includes('restoreRun(run.runId, run.sessionId, run.loggedOn)'));
    const clears = page.match(/logFileState\.clear\(\);\n\s*setLoggedOn\(null\);/g) ?? [];
    check('and every path that drops the log drops it', clears.length === (page.match(/logFileState\.clear\(\);/g) ?? []).length, `${clears.length}`);
}

console.log(fails ? `\n${fails} FAILED\n` : '\nall passed\n');
process.exit(fails ? 1 : 0);
