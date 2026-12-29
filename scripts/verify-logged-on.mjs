/**
 * Moving a PATCH switch over a finished log must not change the tune when the session is reopened.
 *
 * Two switches rewrite a table the log is read by: WOT TH (`KF_BZ_WDK_VL`, which samples were full
 * load) and K HOLD (`kl_rf_korr_rf_min`, which samples the DME was correcting). The app read a log
 * by the switches at the time it was loaded, saved the switches as they stood at SAVE, and replayed
 * the log by the saved ones. Move one in between and the reopened session rebuilt other bytes, with
 * nothing on screen saying so: 3 bytes here for WOT TH and 8 for K HOLD, in both directions.
 *
 * The hashes below are the app's own DOWNLOAD TUNED, measured in Chromium from the ACW build before
 * the fix (BASE → CSV → ALPHA-N on → flip the switch → DOWNLOAD → SAVE → reload → CONTINUE →
 * DOWNLOAD). `before` is the defect, kept so this file keeps proving that it is a different BIN.
 * Never paste this script's own output into them.
 *
 * The BASE is the community partial with PATCH and TANK VENT in, and the drive has its long-term
 * trims at 1.00, which is what such a car records: with learned trims ALPHA-N stays locked.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { BinaryParser } from '../src/lib/binary-engine/parser.ts';
import { BinaryPatcher, patchOnImage } from '../src/lib/binary-engine/patcher.ts';
import { DEFAULT_FILTER_CONFIG } from '../src/lib/log-engine/filterDefaults.ts';
import { APP_CONFIG } from '../src/config/constants.ts';
import { parseLogFile } from '../src/lib/log-engine/parser.ts';
import { readRfPtKorrCurves } from '../src/lib/ve-calculator/chargeTemp.ts';
import { recordedPatches, replayVe, resolveLoggedOn } from '../src/lib/ve-calculator/loggedOn.ts';
import {
    asLogRecord, fromBase64, fromWireBinaries, gunzipJson, gzipJson, toBase64, toWireBinaries,
} from '../src/lib/session-sync/client.ts';

const CASES = [
    {
        name: 'WOT TH: log on the stock threshold, then on', patch: 'applyWotDisable', from: false,
        saved: '204455001e345545309a2fbff9eb595e7412c082a8af29671d1120d5debf59f7',
        before: 'a5aaadcae2a74726e1b819e3ac4b2e45191aa9862673710db9ec479b6d153abf',
    }, {
        name: 'WOT TH: in the car for the log, then off for the road BIN', patch: 'applyWotDisable', from: true,
        saved: 'f0cade9b156f9d5161cb9e8c3002ab09f4b5dac1b16a9db14bf9e64fbb3589a7',
        before: '7e2481a47ce805d6fa44641d021185c1427fe2fbc9f510fabf560348cfe8e0a7',
    }, {
        name: 'K HOLD: log on the stock floor, then on', patch: 'applyRfKorrHold', from: false,
        saved: '2ae5f60083fdb9386a20747df860e4127e1bc3f18e716aac906b254478c9900c',
        before: '3da11a21a6a7486c57919aa9c5744ab9d5bfbb2e448853d0b801b53526940cc0',
    }, {
        name: 'K HOLD: in the car for the log, then off', patch: 'applyRfKorrHold', from: true,
        saved: 'e0570d811a4b554cc86be94af376cce905cb9c626e167507e9ea63a279f7ec28',
        before: '7e2481a47ce805d6fa44641d021185c1427fe2fbc9f510fabf560348cfe8e0a7',
    },
];

let fails = 0;
const check = (n, c, d = '') => { console.log('  ' + (c ? 'PASS' : 'FAIL') + '  ' + n + (c ? '' : ' — ' + d)); if (!c) fails++; };
const at = (p) => new URL(`../${p}`, import.meta.url);

const raw = fs.readFileSync(at('public/mock/csl-0401-community-patch-v1.partial.bin'));
const base = patchOnImage(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength),
    { applyPatch: true, applyWotDisable: false, applyTankVentDisable: true });
const map = new BinaryParser(base).getVETable();
const log = parseLogFile(fs.readFileSync(at('scripts/fixtures/practice-drive.testo.csv'), 'utf8'))
    .map(p => ({ ...p, ltft1: 1, ltft2: 1 }));
const config = DEFAULT_FILTER_CONFIG;
const table = APP_CONFIG.MSS54HP.INTERPOLATION_TABLE;
const curves = readRfPtKorrCurves(base);
// veCalcOptionsFor(config, egt, curves, table, null), as in verify-file-workflow.mjs.
const optionsFor = (egt) => ({
    rfKorrSource: config.rfKorrSource, rfKorrMode: config.rfKorrMode, applyRfKorr: config.applyRfKorr,
    veMethod: config.veMethod, directAuthority: config.directAuthority,
    minCellSamples: config.minVeCellSamples, minCellWeight: config.minVeCellWeight,
    normaliseTo: config.normaliseChargeTemp ? curves : null,
    rfKorrAir: {
        curves, assumedPressureMbar: config.assumedAmbientPressure,
        loadTable: config.enableCorrection === false ? null : table,
    },
    rfKorrThresholds: {
        minCellSamples: config.rfKorrMinCellSamples, minCellWeight: config.rfKorrMinCellWeight, highDeltaGuard: null,
    },
    egt,
});
const stock = recordedPatches(base, undefined);
const wotOn = { ...stock, applyWotDisable: true };
const replayOf = (stored, on) => replayVe({
    base: stored.base, map: new BinaryParser(stored.base).getVETable(), log: stored.log, config, table, on, optionsFor,
});
const replay = (on) => replayOf({ base, log }, on);

/** A session as another device gets it: the three parts syncSession sends, packed and unpacked by the
 *  functions the sync itself uses. The store keeps the packed text as it came. */
const onAnotherDevice = async (tuneSettings, veMapSnapshot) => {
    const sent = async (part) => gunzipJson(fromBase64(toBase64(await gzipJson(part))));
    const session = await sent({ id: 's', tuneSettings, veMapSnapshot });
    const record = asLogRecord(await sent({ sessionId: 's', data: log }), 's');
    const binaries = fromWireBinaries(await sent(toWireBinaries({ sessionId: 's', baseBinaryBuffer: base, tunedBinaryBuffer: null })), 's');
    return { session, log: record.data, base: binaries.baseBinaryBuffer };
};

/** DOWNLOAD TUNED: the VE map into the BASE, then the switches and the checksum. */
const build = (ve, switches, on = base) => {
    const p = new BinaryPatcher(on);
    p.setVETableData(ve.data);
    return crypto.createHash('sha256').update(new Uint8Array(patchOnImage(p.getBuffer(), switches))).digest('hex');
};

for (const { name, patch, from, saved, before } of CASES) {
    const recordedOn = { ...stock, [patch]: from };
    const savedWith = { ...stock, [patch]: !from };
    console.log(`\n[${name}]`);
    const storedMap = replay(recordedOn);   // what the screen derived, and SAVE stored
    check('the saved BIN is the one the app downloaded', build(storedMap, savedWith) === saved, build(storedMap, savedWith));
    check('replaying by the saved switches gives another BIN (the defect)',
        build(replay(savedWith), savedWith) === before && saved !== before);

    let replays = 0;
    const counted = (on) => { replays++; return replay(on); };
    const fresh = resolveLoggedOn({ recorded: recordedOn, saved: savedWith, storedMap, replay: counted });
    check('a session that recorded its drive reopens to the saved BIN', build(replay(fresh), savedWith) === saved);
    check('  and is believed without a replay', replays === 0, `${replays} replays`);

    const old = resolveLoggedOn({ recorded: undefined, saved: savedWith, storedMap, replay });
    check('a session saved before that reopens to the saved BIN too', build(replay(old), savedWith) === saved);

    for (const [what, loggedOn] of [['a session', recordedOn], ['a session saved before that', undefined]]) {
        const got = await onAnotherDevice({ ...savedWith, loggedOn }, storedMap);
        const { loggedOn: recorded, ...switches } = got.session.tuneSettings;
        const on = resolveLoggedOn({
            recorded, saved: recordedPatches(got.base, switches),
            storedMap: got.session.veMapSnapshot, replay: (candidate) => replayOf(got, candidate),
        });
        check(`${what}, synced to another device, opens there to the saved BIN`,
            build(replayOf(got, on), switches, got.base) === saved);
    }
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
    check('both readers come from loggedOn first', page.includes('calibrationOn(binaryBuffer, loggedOn ?? togglesNow)'));
    check('SAVE records it', /const buildSettings[\s\S]*?loggedOn: logFileState\.rawLogData\?\.length \? loggedOn/.test(page));
    check('reopening resolves it', /const handleOpenSession[\s\S]*?resolveLoggedOn\(\{\s*recorded: session\.tuneSettings\?\.loggedOn/.test(page));
    check('a run records it when it starts', /liveRun\.start\(\{[^}]*loggedOn: togglesNow/.test(page));
    check('recovery reads it back', page.includes('restoreRun(run.runId, run.sessionId, run.loggedOn)'));
    const clears = page.match(/logFileState\.clear\(\);\n\s*setLoggedOn\(null\);/g) ?? [];
    check('and every path that drops the log drops it', clears.length === (page.match(/logFileState\.clear\(\);/g) ?? []).length, `${clears.length}`);
}

console.log(fails ? `\n${fails} FAILED\n` : '\nall passed\n');
process.exit(fails ? 1 : 0);
