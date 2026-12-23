import type { StepComparison } from '@/lib/vanos/estimateV2';
import type { WhyNot } from './differenceCells';

/**
 * DIFFERENCE's words and the write's, as the owner approved them on 2026-12-23. The same rules as
 * fieldTestText.ts: what was measured, what will be changed, what the person does next.
 */

/** The simulation's parameters by name. One that is not here is shown as the file writes it. */
const SETTING_JA: Record<string, string> = { Tw_export: '排気管の壁の温度', Tw_prim: '排気管の壁の温度', Tw_col: '排気管の壁の温度', ex_delay: '排気カムの遅れ', port_ex_len: '排気ポートの長さ' };
const SETTING_EN: Record<string, string> = { Tw_export: 'the exhaust wall temperature', Tw_prim: 'the exhaust wall temperature', Tw_col: 'the exhaust wall temperature', ex_delay: 'the exhaust cam delay', port_ex_len: 'the exhaust port length' };
const names = (map: Record<string, string>, xs: readonly string[]) => [...new Set(xs.map(x => map[x] ?? x))];

const ja = {
    bin: { over: '準備', title: '車のデータを読み込みます', sub: 'READ で DME のデータを読み込むか、保存した BIN を開きます。' },
    simulation: { over: '準備', title: 'シミュレーションがありません', sub: '家の PC で、この車のシミュレーションを行います。' },
    written: { over: '書き込み後の走行', title: 'まだ走っていません', sub: '書き込んだ範囲を走って保存すると、空気量の変化がここに出ます。' },
    fewData: { over: '書き込み後の走行', title: '走行データが足りません', sub: '書き込んだ範囲を、もう一度走って保存してください。' },
    nothing: { over: '測定の結果', title: 'まだ測定していません', sub: 'FIELD TEST で測定すると、書き込めるセルがここに出ます。' },

    title: (n: number) => `${n} セルを DME に書き込めます`,
    none: '書き込めるセルは、まだありません',
    noneOf: (cam: string) => `${cam}は、まだ測定していません`,
    fullTitle: '全開は、シミュレーションと比べるだけです',
    legendGo: '書き込めるセルと、空気量の変化（実測、%）',
    legendNot: '書き込めない',
    not: (n: number) => `書き込めない ${n} セル`,
    notLegend: '書き込めないセル',
    goLegend: '書き込めるセル',
    close: '閉じる',
    why: {
        runs: { label: '測定回数が足りない', short: '回数が足りない', how: 'もう一度同じところを走って測定すると、書き込めます。' },
        noGain: { label: '空気量が増えない', short: '増えない', how: 'どの角度でも空気量が増えなかったので、いまの角度のままにします。' },
        simulation: { label: 'シミュレーションと合わない', short: '合わない', how: '実測がシミュレーションと合いません。家の PC でシミュレーションをやり直します。' },
        spread: { label: '測定ごとの差が大きい', short: '差が大きい', how: '測定するたびに結果が違います。もう一度測定すると、書き込めることがあります。' },
        banks: { label: '左右のバンクで違う', short: '左右で違う', how: '左右のバンクで空気量の増減が違うか、片方のデータがありません。もう一度測定します。' },
        offMap: { label: 'マップに点がない', short: '点がない', how: 'VANOS マップに、この回転数と RO の点がありません。書き込めるのは、マップの点にあるセルだけです。' },
        fullLoad: { label: '全開', short: '全開', how: '全開の測定結果は、シミュレーションと比べるだけで、書き込みには使いません。' },
        oldTable: { label: '書き込み前の測定', short: '書き込み前', how: '書き込み前のマップで測定した結果です。いまのマップで、もう一度測定します。' },
    } satisfies Record<WhyNot, { label: string; short: string; how: string }>,

    canWrite: '書き込めます', cannotWrite: '書き込めません',
    col: { change: '変更量', sim: 'シミュレーション', measured: '実測', runs: '測定回数' },
    now: '現在値',
    times: (n: number) => `${n} 回`,
    verdict: {
        inside: '実測値は、シミュレーションの範囲に入っています。',
        above: '実測値は、シミュレーションより大きく増えています。',
        below: '実測値は、シミュレーションより小さい値です。',
        reversed: '実測値は、シミュレーションと増減が逆です。',
        noExpectation: 'この角度は、シミュレーションで計算していません。',
        noMeasurement: '',
    } satisfies Record<StepComparison['verdict'], string>,

    plan: {
        title: '変更するカム角', titleVe: '変更する ALPHA-N',
        legend: 'カム角の変更量（°）。押すと、変更前と変更後の角度', legendVe: 'ALPHA-N の変更量（%）。押すと、変更前と変更後の値',
        none: 'このマップは変更しません',
        before: '変更前', after: '変更後',
    },

    after: {
        over: '書き込み後の走行',
        title: (v: number) => (Math.abs(v) < 0.05 ? '空気量は変わりませんでした' : `空気量が平均 ${Math.abs(v).toFixed(1)} % ${v > 0 ? '増えました' : '減りました'}`),
        sub: (v: string) => `シミュレーションは ${v} % でした。`,
        legend: '書き込み前からの空気量の変化（実測、%）',
        ring: 'ALPHA-N の補正を書き込みます。',
    },

    versions: {
        over: 'シミュレーションをやり直した結果',
        closer: 'シミュレーションが、実測に近づきました', farther: 'シミュレーションが、実測から離れました', same: '実測との差は、変わりませんでした',
        changed: (xs: readonly string[]) => (xs.length ? `変更したのは、${names(SETTING_JA, xs).join('と')}だけです。` : ''),
        version: (n: number) => `第 ${n} 版`,
        off: '実測との差（平均）', rise: '空気量が増え始める回転数', riseMeasured: '同、実測',
        toCells: '書き込めるセル', back: '前の版と比べる',
        ring: (n: number) => `第 ${n} 版を、車のナビに送ります。`,
    },

    write: {
        title: 'DME に書き込む', titleRestore: '書き込み前に戻す',
        change: 'VANOS マップと ALPHA-N を、DME に書き込みます。',
        alphaN: 'ALPHA-N の補正を、DME に書き込みます。',
        previous: 'VANOS マップと ALPHA-N を、前回の書き込みの前に戻します。',
        beforeTest: 'VANOS マップと ALPHA-N を、最初の書き込みの前に戻します。',
        restoreNote: 'そのあとに書き込んだ ALPHA-N の補正も、一緒に戻ります。',
        vanos: { intake: '吸気 VANOS', exhaust: '排気 VANOS' },
        camCells: (n: number, deg: number, from: number | null) => (from ? `測定した ${from} セルから、マップの ${n} セルを、最大 ${deg}° 変更` : `${n} セルを、最大 ${deg}° 変更`),
        axis: '回転数の列', axisOf: (out: string, into: string) => `${out} rpm を ${into} rpm に変更`,
        ve: 'ALPHA-N',
        sameRange: (range: string) => `同じ範囲を ${range} % 変更`, veCells: (n: number, range: string) => `${n} セルを ${range} % 変更`,
        unchanged: '変更なし', full: '全開', few: (n: number) => `書き込めない ${n} セル`,
        later: (cam: string) => `${cam}は、この書き込みのあとに、もう一度測定してから書き込みます。`,
        also: 'ほかの変更',
        key: 'エンジンを止め、キーを ON にしてください。',
        time: { full: '約 4 分半かかります。電源とケーブルを抜かず、このタブを閉じないでください。', quick: '約 2 分半かかります。電源とケーブルを抜かず、このタブを閉じないでください。' },
        then: '書き込み後に、キーの OFF / ON と学習値のリセットが必要です。',
        android: '書き込み中は、画面をつけたままにして、ほかのアプリに切り替えないでください。',
        patch: 'PATCH を ON のまま書き込みます。測定が終わったら、OFF にして書き込みます。',
        boost: (n: number) => `通信速度を ${n.toLocaleString('en-US')} に上げて書き込みます（実験中）。DME が応答しなくなったら、キーを OFF にして 10 秒待ち、ON に戻して接続し、もう一度書き込みます。`,
        undo: '書き込む前の状態には、RESTORE で戻せます。',
        cells: '変更するセル',
        cancel: 'キャンセル', go: '書き込む',
        failed: 'VANOS の確認に失敗しました',
        failedBody: '書き込むデータが、変更するはずの値と違います。DME には何も書き込んでいません。',
        noPlan: '書き込むデータを作れませんでした。',
    },
    done: {
        title: '書き込み完了', body: '書き込んだデータの照合まで、完了しました。',
        steps: ['キーを OFF にする', '10 秒待つ', 'キーを ON に戻す'],
        voice: 'ON に戻したら、AI に伝えてください。AI が接続し直します。', screen: '画面の CONNECTION でも接続できます。',
        ok: 'OK',
    },
    restoreRow: {
        previous: '前回の書き込みの前に戻す', beforeTest: '最初の書き込みの前に戻す',
        none: 'この車には、まだ VANOS を書き込んでいません。',
    },
    reset: '学習値をリセットします。',
};

const en: typeof ja = {
    bin: { over: 'Setup', title: 'Load the car\'s data', sub: 'READ the DME, or open a BIN you saved.' },
    simulation: { over: 'Setup', title: 'No simulation yet', sub: 'The PC at home simulates this car.' },
    written: { over: 'The drive after the write', title: 'Not driven yet', sub: 'Drive over what was written and save: the change in air appears here.' },
    fewData: { over: 'The drive after the write', title: 'Not enough driving data', sub: 'Drive over what was written once more, and save.' },
    nothing: { over: 'Result', title: 'Nothing measured yet', sub: 'Measure in FIELD TEST and the cells you can write appear here.' },

    title: (n: number) => `${n} cells can be written`,
    none: 'No cell can be written yet',
    noneOf: (cam: string) => `${cam} has not been measured yet`,
    fullTitle: 'Full load is only compared with the simulation',
    legendGo: 'Can be written, measured air change (%)',
    legendNot: 'Cannot be written',
    not: (n: number) => `${n} cells that cannot be written`,
    notLegend: 'Cannot be written',
    goLegend: 'Can be written',
    close: 'Close',
    why: {
        runs: { label: 'Too few runs', short: 'Too few runs', how: 'Drive the same place again to measure it once more.' },
        noGain: { label: 'No more air', short: 'No gain', how: 'No angle gave more air, so the current angle stays.' },
        simulation: { label: 'Not as simulated', short: 'Not as simulated', how: 'The measurement does not match. Run the simulation again on the PC at home.' },
        spread: { label: 'Runs differ', short: 'Runs differ', how: 'Each run gave another result. Measuring again may settle it.' },
        banks: { label: 'Banks differ', short: 'Banks differ', how: 'The two banks changed differently, or one has no data. Measure again.' },
        offMap: { label: 'Not on the map', short: 'No point', how: 'The VANOS map has no point at this rpm and RO. Only cells on a point of the map can be written.' },
        fullLoad: { label: 'Full load', short: 'Full load', how: 'Full-load results are compared with the simulation and not written.' },
        oldTable: { label: 'Before the write', short: 'Before the write', how: 'Measured on the map before the write. Measure again on the current one.' },
    },

    canWrite: 'Can be written', cannotWrite: 'Cannot be written',
    col: { change: 'Change', sim: 'Simulation', measured: 'Measured', runs: 'Runs' },
    now: 'Current',
    times: (n: number) => `${n}`,
    verdict: {
        inside: 'The measurement is inside the simulated range.',
        above: 'The measured gain is larger than simulated.',
        below: 'The measurement is smaller than simulated.',
        reversed: 'The measurement went the other way.',
        noExpectation: 'This angle was not simulated.',
        noMeasurement: '',
    },

    plan: {
        title: 'Cam angles to change', titleVe: 'ALPHA-N to change',
        legend: 'Cam angle change (°). Press for before and after', legendVe: 'ALPHA-N change (%). Press for before and after',
        none: 'This map is not changed',
        before: 'Before', after: 'After',
    },

    after: {
        over: 'Drive after the write',
        title: (v: number) => (Math.abs(v) < 0.05 ? 'The air did not change' : `${Math.abs(v).toFixed(1)} % ${v > 0 ? 'more' : 'less'} air on average`),
        sub: (v: string) => `The simulation said ${v} %.`,
        legend: 'Air change since before the write (measured, %)',
        ring: 'Writes the ALPHA-N correction.',
    },

    versions: {
        over: 'The simulation, run again',
        closer: 'The simulation is closer to the car', farther: 'The simulation is further from the car', same: 'The difference did not change',
        changed: (xs: readonly string[]) => (xs.length ? `Only ${names(SETTING_EN, xs).join(' and ')} was changed.` : ''),
        version: (n: number) => `Version ${n}`,
        off: 'Off the measurement (mean)', rise: 'Air starts to rise at', riseMeasured: 'as measured',
        toCells: 'Cells to write', back: 'Compare the versions',
        ring: (n: number) => `Sends version ${n} to the car.`,
    },

    write: {
        title: 'Write to the DME', titleRestore: 'Put back what was before',
        change: 'Writes the VANOS map and ALPHA-N to the DME.',
        alphaN: 'Writes the ALPHA-N correction to the DME.',
        previous: 'Puts the VANOS maps and ALPHA-N back to before the last write.',
        beforeTest: 'Puts the VANOS maps and ALPHA-N back to before the first write.',
        restoreNote: 'ALPHA-N corrections written since then go back too.',
        vanos: { intake: 'Intake VANOS', exhaust: 'Exhaust VANOS' },
        camCells: (n: number, deg: number, from: number | null) => (from ? `${n} map cells from ${from} measured, by up to ${deg}°` : `${n} cells, by up to ${deg}°`),
        axis: 'rpm column', axisOf: (out: string, into: string) => `${out} rpm becomes ${into} rpm`,
        ve: 'ALPHA-N',
        sameRange: (range: string) => `The same area by ${range} %`, veCells: (n: number, range: string) => `${n} cells by ${range} %`,
        unchanged: 'Not changed', full: 'full load', few: (n: number) => `${n} cells that cannot be written`,
        later: (cam: string) => `${cam} is measured again after this write, then written.`,
        also: 'Also written',
        key: 'Stop the engine and turn the key ON.',
        time: { full: 'It takes about 4.5 minutes. Keep the power and the cable connected and this tab open.', quick: 'It takes about 2.5 minutes. Keep the power and the cable connected and this tab open.' },
        then: 'Afterwards the key goes OFF and ON, and the adaptations are reset.',
        android: 'Keep the screen on and do not switch to another app while it writes.',
        patch: 'PATCH stays ON in this write. Turn it OFF and write once more when the measuring is done.',
        boost: (n: number) => `Writes at ${n.toLocaleString('en-US')} baud (experimental). If the DME stops answering: key OFF, 10 seconds, key ON, connect, and write again.`,
        undo: 'RESTORE puts back what was there before.',
        cells: 'Cells to change',
        cancel: 'Cancel', go: 'Write',
        failed: 'The VANOS check failed',
        failedBody: 'The data to write is not what was planned. Nothing was written to the DME.',
        noPlan: 'The data to write could not be made.',
    },
    done: {
        title: 'Written', body: 'The data was written and checked.',
        steps: ['Turn the key OFF', 'Wait 10 seconds', 'Turn the key ON'],
        voice: 'Tell the assistant when it is ON, and it reconnects.', screen: 'CONNECTION on the screen does the same.',
        ok: 'OK',
    },
    restoreRow: {
        previous: 'back to before the last write', beforeTest: 'back to before the first write',
        none: 'VANOS has not been written to this car yet.',
    },
    reset: 'Resets the adaptations.',
};

export const DIFFERENCE_TEXT = { ja, en };
export type DifferenceText = typeof ja;
