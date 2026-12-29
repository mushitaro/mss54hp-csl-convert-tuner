import React, { useCallback, useEffect, useState } from 'react';
import { Eraser, Loader2, AlertTriangle } from 'lucide-react';
import { AdaptationSnapshot, AdaptationReading, isClearedByTuneReset } from '@/ported/ds2-tool/adaptationBlocks';
import { DmeErrorKind } from '@/lib/dme-link/types';
import { useDialogLang } from '@/hooks/useDialogLang';
import { DialogFrame, PhaseStack, PhaseLayer, DialogActions } from './DialogFrame';

interface Props {
    /** dmeLink.readAdaptations — resolves null on failure (the reason lands in `error`). */
    onRead: () => Promise<AdaptationSnapshot | null>;
    /** dmeLink.resetAdaptations — clears, settles, re-reads. Null on failure. */
    onReset: () => Promise<AdaptationSnapshot | null>;
    onClose: () => void;
    /** Fired once, only after a clear and its verifying re-read have both succeeded. */
    onResetComplete: (before: AdaptationSnapshot, after: AdaptationSnapshot) => void;
    error: string | null;
    /** What kind of failure `error` is, when the link could classify it. 'electrical' swaps the retry
     *  advice for the physical checklist — see the failed phase below. Other kinds are ignored here:
     *  they belong to operations this dialog does not perform. */
    errorKind: DmeErrorKind | null;
}

/**
 * 'clearing' deliberately spans the 0x43, the DME's settle wait and the re-read as one step: once
 * the DME acknowledges, the values are gone, so there is no honest way to cancel partway. That phase
 * therefore renders no cancel affordance at all — no X, no backdrop dismiss.
 */
type Phase = 'reading' | 'viewing' | 'confirming' | 'clearing' | 'result' | 'failed';

// 表示言語ごとの文言。強調を含む一部は span 付き JSX で保持する。表示言語は useDialogLang で全ダイアログ共有。
const TEXT = {
    ja: {
        title: 'RESET ADAPT — DME学習値',
        close: '閉じる',
        failLead: '学習値の読み出し/リセットに失敗しました。',
        failHint: 'リセットは何度実行しても同じ結果になります。接続を確認して、そのまま再試行できます。',
        // 電気的な破損と判定されたときは「再試行」を勧めない。送信中に K-line が引き下げられている
        // ので、何度試しても同じ結果になる — 直すべきは配線側。
        failHintElectrical: (<>
            通信線（K-line）が<span className="text-slate-100 font-bold">送信中に電気的に乱されて</span>います。再試行では直りません。
            <br />1. まずエンジン停止（IG ON）と始動中で発生頻度を比べる — 始動中だけなら点火系ノイズ
            <br />2. OBDプラグを挿し直し、接続したまま軽く動かして再現するか確認
            <br />3. USBポートを変える（ハブを介さない）
            <br />4. OBDポートのグラウンドと KL15 電源を確認
        </>),
        retry: '再試行',
        loading: '現在の学習値を読み込み中…',
        colItem: '項目',
        colCurrent: '現在値',
        colExpected: '期待値',
        expectedNote: (<>期待値: ラムダ学習係数は<span className="text-slate-500">乗算</span>のため中立は 1(0ではありません)。他は加算のため 0。</>),
        confirmQuestion: 'リセットしていいですか？',
        reset: 'リセット',
        warn: (<>上の<span className="text-slate-100 font-bold">10項目</span>をDMEから消去します。取り消せません。<span className="text-slate-500">{' '}VANOS・スロットル/ペダル・SMGクラッチ・検出装備の学習値は消えません。</span></>),
        vanosNote: 'VANOS はクリアしません。このチューニング手順は VANOS 学習値に影響せず、消すと DME が再学習を始めてカム位相が動く — 充填を測っている最中に測定対象が動くことになるため。',
        cancel: 'やめる',
        runReset: 'リセット実行',
        clearing: '学習値をクリア中… DMEの反映を待っています(約2秒)',
        // Says what happened, not what to do next. It used to end "…so you can START TUNE now",
        // which was true only while this dialog was reachable exclusively from the pre-START-TUNE
        // moment. It is now also offered on the STARTUP tab whenever the link is connected — after a
        // write, after a cancel, or with nothing loaded at all — where naming a next step that the
        // hub is not offering would just be wrong.
        done: '✅ リセット完了。ラムダとノックの学習値が初期状態に戻りました（VANOS は対象外）。',
    },
    en: {
        title: 'RESET ADAPT — DME Adaptations',
        close: 'Close',
        failLead: 'Failed to read / reset the adaptation values.',
        failHint: 'The reset is idempotent — repeating it changes nothing. Check the connection and retry.',
        // Retrying is the wrong advice for an electrical fault: something is pulling the line low
        // while we transmit, and it will do it again. Point at the wiring instead.
        failHintElectrical: (<>
            The K-line was <span className="text-slate-100 font-bold">electrically disturbed during transmission</span>. Retrying will not fix this.
            <br />1. Compare failure rates engine-off (ignition on) vs engine-running — running only means ignition EMI
            <br />2. Reseat the OBD plug; wiggle-test it while connected
            <br />3. Try a different USB port, with no hub
            <br />4. Check the OBD port&apos;s ground and KL15 supply
        </>),
        retry: 'Retry',
        loading: 'Reading the current adaptations…',
        colItem: 'Item',
        colCurrent: 'Current',
        colExpected: 'Expected',
        expectedNote: (<>Expected: the lambda factors are <span className="text-slate-500">multiplicative</span>, so neutral is 1 (not 0). The others are additive, so 0.</>),
        confirmQuestion: 'Reset these values?',
        reset: 'Reset',
        warn: (<>This erases the <span className="text-slate-100 font-bold">10 items</span> above from the DME. It cannot be undone.<span className="text-slate-500">{' '}VANOS, throttle/pedal, SMG clutch, and detected-equipment adaptations are not cleared.</span></>),
        vanosNote: 'VANOS is not cleared. Nothing in this tuning process affects it, and clearing it makes the DME re-learn cam phase — which moves filling, the quantity the log exists to measure.',
        cancel: 'Cancel',
        runReset: 'Run Reset',
        clearing: 'Clearing adaptations… waiting for the DME to apply (~2s).',
        done: '✅ Reset complete. Lambda and knock adaptations are back to their unlearned state. VANOS was not touched.',
    },
};

/** Mirrors the reference's DmeAdaptationDecoder.FormatNumber: integers plain, everything else to at
 *  most 5 decimals with trailing zeros dropped. */
function formatValue(value: number | null): string {
    if (value === null) return '—'; // the DME's response was too short for this field — not a zero
    if (Math.abs(value - Math.round(value)) < 1e-7) return String(Math.round(value));
    return String(Number(value.toFixed(5)));
}

function groupReadings(readings: AdaptationReading[]): { name: string; rows: AdaptationReading[] }[] {
    const groups: { name: string; rows: AdaptationReading[] }[] = [];
    for (const reading of readings) {
        let group = groups.find(g => g.name === reading.group);
        if (!group) { group = { name: reading.group, rows: [] }; groups.push(group); }
        group.rows.push(reading);
    }
    return groups;
}

export const AdaptationResetDialog: React.FC<Props> = ({ onRead, onReset, onClose, onResetComplete, error, errorKind }) => {
    const [phase, setPhase] = useState<Phase>('reading');
    const [before, setBefore] = useState<AdaptationSnapshot | null>(null);
    const [after, setAfter] = useState<AdaptationSnapshot | null>(null);
    const lang = useDialogLang();
    const t = TEXT[lang];

    // No setState before the first await: `phase` already starts at 'reading', so the mount effect
    // has nothing to synchronise, and retry() sets it back itself.
    const load = useCallback(async () => {
        const snapshot = await onRead();
        if (!snapshot) { setPhase('failed'); return; }
        setBefore(snapshot);
        setPhase('viewing');
    }, [onRead]);

    // The lint here is a false positive that is worth keeping suppressed rather than worked around:
    // `load` is async and its first statement is `await onRead()`, so nothing it does is synchronous
    // with this effect. The rule cannot see through the call. Restructuring to satisfy it would mean
    // moving an await out of a function whose whole shape is "read the DME, then show what it said".
    // eslint-disable-next-line react-hooks/set-state-in-effect
    useEffect(() => { void load(); }, [load]);

    /** Retry always re-reads, never re-clears — a failed clear leaves a stale `before` on screen,
     *  and the honest next step is to go look at the DME again and decide from what it says now. */
    const retry = () => {
        setBefore(null);
        setAfter(null);
        setPhase('reading');
        void load();
    };

    const handleReset = async () => {
        if (!before) return;
        setPhase('clearing');
        const snapshot = await onReset();
        if (!snapshot) { setPhase('failed'); return; }
        setAfter(snapshot);
        setPhase('result');
        onResetComplete(before, snapshot);
    };

    const busy = phase === 'reading' || phase === 'clearing';
    const dismissable = !busy;
    /** Which snapshot supplies the row set. Null only while the first read is still in flight —
     *  every phase that renders the table has one — so the spinner branch below doubles as the
     *  null check, and the table branch gets a non-null `shown` from narrowing rather than an
     *  assertion. Should that invariant ever break, the cost is a stuck spinner over a modal, not
     *  a crash. */
    const shown = after ?? before;
    const afterBySymbol = new Map((after?.readings ?? []).map(r => [r.symbol, r.value]));

    return (
        <DialogFrame
            icon={<Eraser className="w-3 h-3" />}
            title={t.title}
            closeLabel={t.close}
            onClose={dismissable ? onClose : undefined}
        >
            <>
                {phase === 'failed' ? (
                    /* Also a column, so its Close/Retry land in the same band as every other phase's
                       buttons instead of directly under however long the error text ran. */
                    <div className="flex-1 flex flex-col space-y-4">
                        <p className="text-[11px] font-mono text-red-400 leading-relaxed">
                            {error ?? t.failLead}
                        </p>
                        {/* The link classifies an echo mismatch by bit direction — only a pull-down can
                            turn 1s into 0s on an open-collector K-line — so when it says 'electrical'
                            we know retrying cannot help and say what will. */}
                        <p className="text-[10px] font-mono text-slate-500 leading-relaxed">
                            {errorKind === 'electrical' ? t.failHintElectrical : t.failHint}
                        </p>
                        <DialogActions>
                            <button onClick={onClose} className="text-[11px] font-bold uppercase tracking-widest text-slate-500 hover:text-slate-300 transition-colors">
                                {t.close}
                            </button>
                            {/* Still offered for an electrical fault — the checklist asks the user to
                                wiggle the plug and try again, and this is the button that tries. It is
                                just no longer the primary suggestion. */}
                            <button onClick={retry} className={`text-[11px] font-bold uppercase tracking-widest transition-colors ${errorKind === 'electrical' ? 'text-slate-500 hover:text-slate-300' : 'text-blue-400 hover:text-blue-300'}`}>
                                {t.retry}
                            </button>
                        </DialogActions>
                    </div>
                ) : !shown ? (
                    <div className="flex-1 flex items-center gap-2 justify-center text-[11px] font-mono text-slate-500">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        {t.loading}
                    </div>
                ) : (
                    <>
                        <div className="flex-1 overflow-y-auto -mx-1 px-1">
                            <div className="flex items-center gap-3 text-[10px] font-bold uppercase tracking-widest text-slate-600 pb-1.5 border-b border-slate-800/60">
                                <span className="flex-1">{t.colItem}</span>
                                <span className="w-[72px] text-right">{after ? 'BEFORE' : t.colCurrent}</span>
                                {after && <span className="w-[72px] text-right">AFTER</span>}
                                <span className="w-[64px] text-right">{t.colExpected}</span>
                            </div>

                            {groupReadings(shown.readings).map(group => (
                                <div key={group.name} className="mt-3">
                                    <div className="text-[10px] uppercase tracking-widest text-slate-600 mb-1">{group.name}</div>
                                    {/* Said at the group, because "not cleared" is a property of the whole
                                        group and repeating it on both rows would read as two separate facts.
                                        Without it the VANOS rows are two values that visibly do not change
                                        during a reset, with nothing on screen explaining why. */}
                                    {group.rows.every(r => !isClearedByTuneReset(r)) && (
                                        <p className="text-[10px] text-slate-600 leading-relaxed mb-1">{t.vanosNote}</p>
                                    )}
                                    {group.rows.map(row => {
                                        const beforeValue = before?.readings.find(r => r.symbol === row.symbol)?.value ?? null;
                                        return (
                                            <div key={row.symbol} className="flex items-center gap-3 text-[11px] font-mono py-[3px]">
                                                <span className="flex-1 text-slate-500 truncate" title={row.symbol}>
                                                    {row.label}{row.unit && <span className="text-slate-600"> ({row.unit})</span>}
                                                </span>
                                                <span className={`w-[72px] text-right ${beforeValue === null ? 'text-slate-600' : 'text-slate-300'}`}>
                                                    {formatValue(beforeValue)}
                                                </span>
                                                {after && (
                                                    <span className={`w-[72px] text-right ${afterBySymbol.get(row.symbol) == null ? 'text-slate-600' : 'text-slate-300'}`}>
                                                        {formatValue(afterBySymbol.get(row.symbol) ?? null)}
                                                    </span>
                                                )}
                                                {/* Blank, not 0, for rows the reset does not touch. An
                                                    "expected" value beside a row that will not move is a
                                                    promise the reset never made. */}
                                                <span className="w-[64px] text-right text-slate-600">
                                                    {isClearedByTuneReset(row) ? formatValue(row.cleared) : '—'}
                                                </span>
                                            </div>
                                        );
                                    })}
                                </div>
                            ))}

                            {/* Why the two factors clear to 1 and not 0, said once rather than per row. Stated as
                                information, not as a verdict: nothing here checks the values against it. */}
                            <p className="mt-4 pt-2 border-t border-slate-800/60 text-[10px] font-mono text-slate-600 leading-relaxed">
                                {t.expectedNote}
                            </p>
                        </div>

                        {/* Stacked, not switched: the confirmation's warning is several lines taller
                            than the one-line question it replaces, so switching moved the divider —
                            and the table above it — every time the phase advanced. */}
                        <PhaseStack className="shrink-0 pt-3 mt-3 border-t border-slate-800">
                            <PhaseLayer show={phase === 'viewing'}>
                                <DialogActions lead={<span className="text-[11px] font-mono text-slate-500">{t.confirmQuestion}</span>}>
                                    <button onClick={onClose} className="text-[11px] font-bold uppercase tracking-widest text-slate-500 hover:text-slate-300 transition-colors">
                                        {t.close}
                                    </button>
                                    <button onClick={() => setPhase('confirming')} className="text-[11px] font-bold uppercase tracking-widest text-red-400 hover:text-red-300 transition-colors">
                                        {t.reset}
                                    </button>
                                </DialogActions>
                            </PhaseLayer>

                            <PhaseLayer show={phase === 'confirming'}>
                                <p className="flex items-start gap-2 text-[11px] font-mono text-amber-400/90 leading-relaxed">
                                    <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />
                                    <span>{t.warn}</span>
                                </p>
                                <DialogActions>
                                    <button onClick={() => setPhase('viewing')} className="text-[11px] font-bold uppercase tracking-widest text-slate-500 hover:text-slate-300 transition-colors">
                                        {t.cancel}
                                    </button>
                                    <button onClick={() => void handleReset()} className="text-[11px] font-bold uppercase tracking-widest text-red-400 hover:text-red-300 transition-colors">
                                        {t.runReset}
                                    </button>
                                </DialogActions>
                            </PhaseLayer>

                            {/* No buttons, but it still occupies the action band — the progress line
                                takes the place the buttons had rather than sitting above a gap. */}
                            <PhaseLayer show={phase === 'clearing'}>
                                <div className="mt-auto pt-2 flex items-center gap-2 text-[11px] font-mono text-amber-400">
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                    {t.clearing}
                                </div>
                            </PhaseLayer>

                            <PhaseLayer show={phase === 'result'}>
                                <DialogActions lead={<span className="text-[11px] font-mono text-emerald-400">{t.done}</span>}>
                                    <button onClick={onClose} className="text-[11px] font-bold uppercase tracking-widest text-slate-500 hover:text-slate-300 transition-colors">
                                        {t.close}
                                    </button>
                                </DialogActions>
                            </PhaseLayer>
                        </PhaseStack>
                    </>
                )}
            </>
        </DialogFrame>
    );
};
