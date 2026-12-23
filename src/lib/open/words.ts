/**
 * The words of the free link and the public sessions, both languages (operator's wording, 2026-12-23).
 * What they say is published is what publicSession.ts copies and what the privacy policy lists
 * (m3 `#open-sessions`); the three change together.
 */
import type { DialogLang } from '@/lib/dialog-text';
import { LOG_CHANNELS, RAW_CHANNELS } from './publicSession';

const JA = {
    close: '閉じる', cancel: 'やめる', copy: 'コピー', copied: 'コピーしました', back: '戻る',
    choose: {
        title: 'ASSISTANT',
        intro: 'お使いの AI（Claude など）から、この TUNER を操作できます。測定、原因の仮説、キャリブレーションの変更案まで、AI ができることはどちらも同じです。',
        free: 'サインインせずに使う（無料）', freeBody: '保存したセッションは、全員に公開されます。',
        checking: '確認しています…', offline: '通信できないため、いまは始められません。', off: 'いまはご利用いただけません。',
    },
    consent: {
        title: 'サインインせずに使う',
        lead: '接続中に記録を停止したとき、または保存したときに、セッションが公開されます。誰でも閲覧し、利用できます。同じ症状で困っている方の参考になります。',
        yes: '公開するもの',
        yesList: ['走行とアイドリングの記録（回転数、負荷、車速、温度など）', 'AI が選んだ測定項目と、その値', '変更した項目と変更後の値、計算の設定、車への書き込みの有無', '学習値（リセットの前と後）', '症状の種類、AI の計画と仮説', 'DME のソフトウェア番号、アプリのバージョン、記録した年月'],
        no: '公開しないもの',
        noList: ['車台番号（VIN）', 'DME から読み出したファイル', '位置情報、日付、時刻', 'AI との会話、あなたが残したメモ、セッションの名前', 'PRACTICE の記録'],
        before: '以前に作ったセッションも、接続中に開いて保存すると、それまでの記録ごと公開されます。',
        service: 'セッションの内容は、TSUNAGI の中継を通って、お使いの AI サービスにも送信されます。公開したセッションは後から削除できますが、すでにコピーされたものは削除できません。',
        policy: 'プライバシーポリシー', go: '公開に同意して始める',
    },
    code: {
        title: 'AI と接続する', note: '接続コード　10 分間有効・1 回限り',
        one: '1　初回のみ、AI の設定の「コネクタ」に次の URL を追加します。',
        two: '2　AI に次のように送信します。',
        say: (code: string) => `TUNER に接続してください。接続コードは ${code} です。`,
        waiting: 'AI からの接続を待っています…', asking: '接続コードを発行しています…',
        expired: '接続コードの有効期限が切れました。', again: '新しいコード',
        refused: { off: 'いまはご利用いただけません。', tab: 'このタブで発行できるコードの数を超えました。タブを開き直してください。', day: '本日の利用上限に達しました。日付が変わってから、もう一度お試しください。' },
    },
    run: { publishes: '停止すると公開されます', practice: 'PRACTICE の記録は公開されません' },
    done: {
        title: 'セッションを公開しました', titleAgain: '公開中のセッションを更新しました',
        trouble: '症状', noTrouble: '未設定（AI に伝えると設定されます）', measured: '測定項目', seconds: '記録時間', changes: '変更した項目', software: 'ソフトウェア', month: '記録した年月',
        more: 'この後に保存した変更と AI の仮説も、このセッションに加わります。',
        code: '削除コード', codeNote: 'この端末では、STARTUP の PUBLIC SESSIONS からいつでも削除できます。別の端末から削除するときは、このコードを入力します。',
        remove: '公開をやめる',
    },
    notDone: {
        title: '公開していません',
        practice: 'PRACTICE の記録は公開されません。',
        nothing: 'このセッションには、公開する記録も変更もありません。',
        offline: '通信できないため、公開できませんでした。セッションはこの端末に残っています。次に保存したときに、もう一度公開します。',
        too_large: 'セッションが大きすぎるため、公開できませんでした。セッションはこの端末に残っています。',
        day_full: '本日の公開の上限に達しました。セッションはこの端末に残っています。',
        off: 'いまは公開できません。セッションはこの端末に残っています。',
        refused: '公開できませんでした。セッションはこの端末に残っています。',
    },
    list: {
        intro: 'TUNER を使うオーナーが公開したセッションです。誰でも閲覧できます。',
        show: '表示する', loading: '取得中…', all: 'すべて', none: '該当するセッションはありません。', more: 'さらに表示',
        mine: 'あなたのセッション', open: '開く', remove: '削除',
        changes: (n: number) => (n ? `変更 ${n} 項目` : '変更なし'), others: (n: number) => `ほか ${n}`,
        byCode: '削除コードで削除', codeHolder: '例：8H2K-RV6D-3NWT', deleted: '公開したセッションを削除しました。', badCode: 'この削除コードのセッションは見つかりません。',
        offline: '通信できません。', failed: '取得できませんでした。', off: '公開セッションは、いまはご利用いただけません。',
    },
    confirmRemove: 'このセッションの公開をやめます。サーバーから削除され、元に戻せません。この端末のセッションは残ります。',
    view: {
        log: 'ログ', drive: '記録', changes: '変更した項目と、変更後の値', noChanges: '変更はありません。', ve: 'VE マップ', calculated: '計算のみ。BIN には入っていません', cells: (n: number, of: number) => `${n} / ${of} セル`, range: (a: string, b: string) => `${a} 〜 ${b}`,
        written: '車への書き込み', yes: 'あり', no: 'なし',
        plan: 'AI の計画', purpose: '目的', hypothesis: '仮説', criteria: '判断の基準', steps: '手順',
        findings: 'AI の仮説（正しいとは限りません）', fact: '記録から分かったこと', noFindings: 'まだありません。',
        note: '変更した値は、公開した方の車に合わせたものです。', showLog: 'ログを見る', run: (n: number) => `ログ ${n}`, gone: 'このセッションは、公開が終了しています。',
    },
    sync: { chip: '公開', title: '無料で AI と接続中', body: '接続中に停止・保存したセッションは、全員に公開されます。別の端末への取り込みは、サインインした方の機能です。', end: '接続を終える' },
    switchTitle: { off: 'ASSISTANT：オフ。押すと、AI との接続方法を選べます', waiting: 'ASSISTANT：AI からの接続を待っています。押すと接続を終えます', on: 'ASSISTANT：AI と接続中（公開）。押すと接続を終えます' },
};
export type OpenWords = typeof JA;

const EN: OpenWords = {
    close: 'Close', cancel: 'Cancel', copy: 'Copy', copied: 'Copied', back: 'Back',
    choose: {
        title: 'ASSISTANT',
        intro: 'Your own AI (Claude and others) can operate this TUNER: measuring, working out the cause, proposing calibration changes. It can do the same either way.',
        free: 'Use it without signing in (free)', freeBody: 'The sessions you save are public, for everyone.',
        checking: 'Checking…', offline: 'There is no network, so it cannot start now.', off: 'Not available at the moment.',
    },
    consent: {
        title: 'Use it without signing in',
        lead: 'While connected, a session is published when you stop a log and when you save. Anyone can read and use it. It helps others with the same trouble.',
        yes: 'Published',
        yesList: ['Drive and idle logs (rpm, load, road speed, temperatures and so on)', 'What the AI chose to measure, and the values', 'Each item changed with its new value, the calculation settings, and whether it was written to the car', 'What the DME had learned (before and after a reset)', 'The kind of trouble, the AI\'s plan and its hypotheses', 'The DME software number, the app version, and the year and month'],
        no: 'Never published',
        noList: ['The VIN', 'The file read from the DME', 'Location, date and time', 'Your conversation with the AI, notes you kept, the session\'s name', 'PRACTICE logs'],
        before: 'A session you made earlier is published too, with the logs it already holds, if you open and save it while connected.',
        service: 'The contents of the session also go, through TSUNAGI\'s relay, to the AI service you use. You can delete a published session later, but not copies others have already made.',
        policy: 'Privacy policy', go: 'Agree and start',
    },
    code: {
        title: 'Connect your AI', note: 'Connection code · valid for 10 minutes, once',
        one: '1  The first time only: add this URL under Connectors in your AI\'s settings.',
        two: '2  Send your AI this message.',
        say: code => `Connect to TUNER. The connection code is ${code}.`,
        waiting: 'Waiting for your AI to connect…', asking: 'Getting a connection code…',
        expired: 'The connection code has expired.', again: 'New code',
        refused: { off: 'Not available at the moment.', tab: 'This tab has used all its codes. Open the app in a new tab.', day: 'Today\'s limit has been reached. Please try again tomorrow.' },
    },
    run: { publishes: 'Published when you stop', practice: 'PRACTICE logs are not published' },
    done: {
        title: 'Session published', titleAgain: 'Public session updated',
        trouble: 'Trouble', noTrouble: 'Not set (tell your AI and it will set it)', measured: 'Measured', seconds: 'Length', changes: 'Items changed', software: 'Software', month: 'Recorded',
        more: 'Changes you save after this, and the AI\'s hypotheses, join this session.',
        code: 'Deletion code', codeNote: 'On this device you can delete it at any time from PUBLIC SESSIONS on STARTUP. To delete it from another device, enter this code.',
        remove: 'Stop publishing',
    },
    notDone: {
        title: 'Not published',
        practice: 'PRACTICE logs are not published.',
        nothing: 'This session has no log and no change to publish.',
        offline: 'It could not be published because there is no network. The session is still on this device, and is published the next time you save.',
        too_large: 'The session is too large to publish. It is still on this device.',
        day_full: 'Today\'s limit for publishing has been reached. The session is still on this device.',
        off: 'Publishing is not available now. The session is still on this device.',
        refused: 'It could not be published. The session is still on this device.',
    },
    list: {
        intro: 'Sessions published by owners who use TUNER. Anyone can read them.',
        show: 'Show', loading: 'Loading…', all: 'All', none: 'No session matches.', more: 'Show more',
        mine: 'Yours', open: 'Open', remove: 'Delete',
        changes: n => (n ? `${n} change${n > 1 ? 's' : ''}` : 'No change'), others: n => `+${n}`,
        byCode: 'Delete with a code', codeHolder: 'e.g. 8H2K-RV6D-3NWT', deleted: 'The public session was deleted.', badCode: 'No public session has this code.',
        offline: 'No network.', failed: 'It could not be loaded.', off: 'Public sessions are not available at the moment.',
    },
    confirmRemove: 'This stops publishing the session. It is deleted from the server and cannot be brought back. The session on this device stays.',
    view: {
        log: 'Log', drive: 'Recorded', changes: 'Items changed, with the new values', noChanges: 'No change.', ve: 'VE map', calculated: 'Calculated only, not in the BIN', cells: (n, of) => `${n} of ${of} cells`, range: (a, b) => `${a} to ${b}`,
        written: 'Written to the car', yes: 'Yes', no: 'No',
        plan: 'The AI\'s plan', purpose: 'Purpose', hypothesis: 'Hypothesis', criteria: 'How to judge', steps: 'Steps',
        findings: 'The AI\'s hypotheses (may be wrong)', fact: 'Seen in the log', noFindings: 'None yet.',
        note: 'The changed values were made for the car of the person who published them.', showLog: 'See the log', run: n => `Log ${n}`, gone: 'This session is no longer public.',
    },
    sync: { chip: 'Public', title: 'Connected to AI for free', body: 'Sessions you stop or save while connected are public. Bringing sessions to another device is for those who sign in.', end: 'End the connection' },
    switchTitle: { off: 'ASSISTANT: off — press to choose how to connect your AI', waiting: 'ASSISTANT: waiting for your AI — press to end', on: 'ASSISTANT: connected to your AI (public) — press to end' },
};
export const OPEN_WORDS: Record<DialogLang, OpenWords> = { ja: JA, en: EN };

/** What a channel is called: [ja, en, unit]. A watched address carries its own label. */
const NAMES: Partial<Record<string, readonly [string, string, string]>> = {
    rpm: ['回転数', 'Engine speed', 'rpm'], rawLoad: ['負荷（補正前）', 'Load, raw', '%'], correctedLoad: ['負荷（補正後）', 'Load, corrected', '%'],
    stft1: ['短期燃料補正 1', 'Short-term trim 1', ''], stft2: ['短期燃料補正 2', 'Short-term trim 2', ''], ltft1: ['長期燃料補正 1', 'Long-term trim 1', ''], ltft2: ['長期燃料補正 2', 'Long-term trim 2', ''],
    coolantTemp: ['水温', 'Coolant', '°C'], exhaustTemp: ['排気温', 'Exhaust temperature', '°C'], rf: ['充填率', 'Air charge (rf)', '%'], wdk1: ['スロットル開度', 'Throttle', '%'], throttlePct: ['スロットル開度', 'Throttle', '%'],
    pwg1: ['アクセル開度', 'Pedal', '%'], edkSoll: ['スロットルの目標', 'Throttle target', '%'], tankVent: ['タンク換気', 'Tank vent', ''], tankVentCheckState: ['タンク換気の点検', 'Tank vent check', ''], tankVentDiag: ['タンク換気の診断', 'Tank vent diagnosis', ''],
    lambdaFreeze: ['ラムダの凍結', 'Lambda freeze', ''], intakeTemp: ['吸気温', 'Intake temperature', '°C'], chargeTemp: ['充填の温度', 'Charge temperature', '°C'], ambientPressure: ['大気圧', 'Ambient pressure', 'mbar'], ambientTemp: ['外気温', 'Outside temperature', '°C'],
    evan1Ist: ['吸気カムの角度', 'Intake cam', '°'], evanSoll: ['吸気カムの目標', 'Intake cam target', '°'], avan1Ist: ['排気カムの角度', 'Exhaust cam', '°'], avanSoll: ['排気カムの目標', 'Exhaust cam target', '°'],
    vehicleSpeed: ['車速', 'Road speed', 'km/h'], speedKmH: ['車速', 'Road speed', 'km/h'], gear: ['ギア', 'Gear', ''], frRegler: ['空燃比の補正', 'Lambda control', ''],
    llsTv: ['アイドル制御弁のデューティ', 'Idle valve duty', '%'], llsTvPct: ['アイドル制御弁のデューティ', 'Idle valve duty', '%'], llsSt: ['アイドル制御弁の状態', 'Idle valve state', ''],
    mlSoll: ['目標空気量', 'Target air mass', 'kg/h'], mlSollLls: ['アイドル制御弁の目標空気量', 'Idle valve target air', 'kg/h'], mlSollLlsKgH: ['アイドル制御弁の目標空気量', 'Idle valve target air', 'kg/h'], mlSollMaxLls: ['アイドル制御弁の最大空気量', 'Idle valve maximum air', 'kg/h'],
    nSoll: ['目標アイドル回転数', 'Target idle speed', 'rpm'], ub: ['電圧', 'Battery', 'V'], mdLlri: ['アイドル制御の補正トルク', 'Idle control torque', 'Nm'], mdLlra: ['アイドル制御の学習トルク', 'Idle learned torque', 'Nm'], mdLlraKo: ['アイドル制御の学習トルク（エアコン）', 'Idle learned torque (A/C)', 'Nm'],
    llrQvs: ['アイドル制御の損失空気量', 'Idle loss air', ''], llrQsoll: ['アイドル制御の目標空気量', 'Idle target air', ''], engineState: ['エンジンの状態', 'Engine state', ''], kkosSt: ['エアコンの状態', 'A/C state', ''],
    aqRelPct: ['負荷', 'Load', '%'], rfKorr: ['充填率の補正', 'rf correction', ''], rfKorrDme: ['充填率の補正（DME）', 'rf correction (DME)', ''], rfSoll: ['目標充填率', 'Target air charge', '%'], rfPSaug: ['吸気圧からの充填率', 'Air charge from pressure', '%'], pSaug: ['吸気管の圧力', 'Manifold pressure', 'mbar'], pSaugM: ['吸気管の圧力（モデル）', 'Manifold pressure, model', 'mbar'],
    krDtzSum: ['ノックによる点火遅角', 'Knock retard', '°'], krDtzSum1: ['ノックによる点火遅角 1', 'Knock retard 1', '°'], kaDtzSum: ['ノックの学習遅角', 'Knock learned retard', '°'], kaDtzSum1: ['ノックの学習遅角 1', 'Knock learned retard 1', '°'],
    mdIndWunsch: ['要求トルク', 'Requested torque', 'Nm'], mdIndWunschRedKorr: ['要求トルク（補正後）', 'Requested torque, corrected', 'Nm'], mdIndNe: ['実トルク', 'Actual torque', 'Nm'], baFTi: ['加速時の増量', 'Acceleration enrichment', ''], linkGapS: ['通信の途切れ', 'Link gap', 's'],
    usv1: ['O2 センサー前 1', 'O2 before cat 1', 'V'], usv2: ['O2 センサー前 2', 'O2 before cat 2', 'V'], usn1: ['O2 センサー後 1', 'O2 after cat 1', 'V'], usn2: ['O2 センサー後 2', 'O2 after cat 2', 'V'],
};
const numbered = (c: string, lang: DialogLang): string | null => {
    const m = /^(ignitionAngle|knockAge)(\d)$/.exec(c);
    return !m ? null : m[1] === 'ignitionAngle' ? (lang === 'ja' ? `点火角 ${m[2]} 番` : `Ignition angle, cyl. ${m[2]}`) : (lang === 'ja' ? `ノックからの時間 ${m[2]} 番` : `Time since knock, cyl. ${m[2]}`);
};
export const channelName = (c: string, lang: DialogLang): string => numbered(c, lang) ?? NAMES[c]?.[lang === 'ja' ? 0 : 1] ?? c;
export const channelUnit = (c: string): string => (/^ignitionAngle/.test(c) ? '°' : NAMES[c]?.[2] ?? '');

/** What every ordinary log holds; a session is told apart by the rest. */
const ORDINARY = new Set<string>(['rpm', 'rawLoad', 'correctedLoad', 'stft1', 'stft2', 'ltft1', 'ltft2', 'coolantTemp', 'exhaustTemp', 'rf', 'wdk1', 'linkGapS', 'tankVent', 'tankVentCheckState', 'tankVentDiag', 'lambdaFreeze', 'llsSt', 'gear', 'noiseSt', 'evan1St', 'avan1St', 'vanEdSt', 'vanAdapSt', 'mdDynSt', 'laStEin1', 'laStEin2']);
/** The telling measurements of a session, by name, the ordinary ones only when there is nothing else. */
export function tellingNames(measured: readonly string[], lang: DialogLang): string[] {
    const known = new Set<string>([...LOG_CHANNELS, ...Object.values(RAW_CHANNELS).flat()]);
    const own = measured.filter(m => !known.has(m));
    const rest = measured.filter(m => known.has(m) && !ORDINARY.has(m));
    const some = [...own, ...rest];
    return [...new Set((some.length ? some : measured).map(m => (known.has(m) ? channelName(m, lang) : m)))];
}
export const minutes = (s: number): string => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;
