import React, { useState } from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import { useDialogLang, type DialogLang } from '@/hooks/useDialogLang';
import { useIsPreviewBuild } from '@/lib/build-variant';
import { privacyPolicyUrl } from '@/config/links';
import { PREVIEW_NOTICE, type PreviewNoticeCopy } from '@/lib/session-sync/preview-notice-copy';

interface Props {
    /** 「同意して続ける」を押した時に呼ばれる。dontShowAgain が真なら次回以降は非表示にする。 */
    onAccept: (dontShowAgain: boolean) => void;
}

// 表示言語ごとの文言。強調キーワードは span で色付けするため、本文は文字列ではなく JSX で保持する。
const TEXT = {
    ja: {
        title: '免責事項',
        intro: '本ソフトウェア(以下「本ツール」)は、BMW E46 M3 / S54 系エンジンの DME(エンジン制御ユニット) データを解析・編集・書き込みする実験的なツールです。ご利用の前に、以下すべてにご同意ください。',
        bullets: [
            <>本ツールによる DME データの変更・書き込みは、エンジン・駆動系・車両その他に<span className="text-slate-100 font-bold">重大な損傷</span>を与える可能性があります。すべて<span className="text-red-400 font-bold">自己責任</span>でご利用ください。</>,
            <>本ツールは<span className="text-slate-100 font-bold">現状有姿・無保証</span>で提供されます。作者および貢献者は、本ツールの使用または使用不能に起因するいかなる損害についても<span className="text-red-400 font-bold">一切責任を負いません</span>。</>,
            <>チューニングは競技・オフロード等、<span className="text-slate-100 font-bold">法令で認められた用途</span>に限られます。公道走行・排出ガス・保安基準その他の<span className="text-slate-100 font-bold">法令適合は利用者の責任</span>です。</>,
            <>書き込み前に必ず純正データ(BASE)の<span className="text-slate-100 font-bold">バックアップ</span>を保管してください。</>,
            <><span className="text-slate-100 font-bold">バッテリー電圧と通信が安定した環境</span>で作業してください。書き込み中の中断は DME を破損させる恐れがあります。</>,
        ],
        agreeNote: '「同意して続ける」を押した場合、上記に同意したものとみなします。',
        privacy: 'プライバシーポリシー',
        dontShow: '今後表示しない',
        agree: '同意して続ける',
    },
    en: {
        title: 'DISCLAIMER',
        intro: 'This software (the "Tool") is an experimental utility for reading, editing, and writing the DME (engine control unit) data of the BMW E46 M3 / S54 engine. Before using it, you must agree to all of the following.',
        bullets: [
            <>Changing or writing DME data with this Tool may cause <span className="text-slate-100 font-bold">serious damage</span> to the engine, drivetrain, vehicle, and beyond. Use it entirely <span className="text-red-400 font-bold">at your own risk</span>.</>,
            <>This Tool is provided <span className="text-slate-100 font-bold">as-is, without warranty</span>. The author and contributors accept <span className="text-red-400 font-bold">no liability whatsoever</span> for any damage arising from its use or inability to be used.</>,
            <>Tuning is limited to <span className="text-slate-100 font-bold">legally permitted uses</span> such as competition and off-road. <span className="text-slate-100 font-bold">Legal compliance</span> for public-road use, emissions, and safety standards is the user&apos;s responsibility.</>,
            <>Always keep a <span className="text-slate-100 font-bold">backup</span> of the stock data (BASE) before writing.</>,
            <>Work only with <span className="text-slate-100 font-bold">stable battery voltage and a stable connection</span>. Interrupting a write can damage the DME.</>,
        ],
        agreeNote: 'Clicking "Agree & Continue" is taken as your acceptance of the above.',
        privacy: 'Privacy Policy',
        dontShow: "Don't show again",
        agree: 'Agree & Continue',
    },
};

/**
 * アクセス時に一度だけ提示する免責事項ダイアログ。
 *
 * 明示的同意を必須とするため、AdaptationResetDialog と違い背景クリック・× ・ESC では閉じない
 * (背景 div に onClick を付けず、閉じるボタンも置かない)。閉じる経路は「同意して続ける」のみ。
 * 表示可否と「今後表示しない」の永続化は useDisclaimer フックが持ち、ここは UI と同意操作だけを担う。
 * 表示言語(JA/EN)は useDialogLang で全ダイアログ共有。
 *
 * ACW 版では、このダイアログが「この ACW 版が何を、なぜ送るか」も示す(PreviewNotice)。
 * 以前は m3 の /preview-notice ページが初回に示していたもので、2026-09-24 にアプリ側へ移した。
 * 本番と staging の表示は変えない — verify:preview-notice が両言語のマークアップを固定している。
 */
export const DisclaimerDialog: React.FC<Props> = ({ onAccept }) => {
    const lang = useDialogLang();
    // 送信の門(lib/session-sync/preview-notice.ts)と同じビット: app-variant が preview のときだけ真。
    const preview = useIsPreviewBuild();
    return <DisclaimerDialogView lang={lang} preview={preview} onAccept={onAccept} />;
};

/**
 * The dialog itself, as a function of its language and its build. Exported for
 * `verify:preview-notice`, which renders it both ways in both languages — the hooks above answer
 * only the prerender's question outside a browser.
 */
export const DisclaimerDialogView: React.FC<Props & { lang: DialogLang; preview: boolean }> = ({ onAccept, lang, preview }) => {
    const [dontShowAgain, setDontShowAgain] = useState(false);
    const t = TEXT[lang];
    const notice = preview ? PREVIEW_NOTICE[lang] : null;
    // 言語とビルドの両方で決まる。ACW 版は `#preview` の節 — config/links.ts 参照。
    const privacyUrl = privacyPolicyUrl(lang, preview);

    return (
        <>
            {/* 背景: onClick なし = クリックしても閉じない。操作を確実にブロックする。 */}
            <div className="fixed inset-0 z-[100] bg-slate-950/70 min-[900px]:backdrop-blur-sm" />
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="disclaimer-title"
                // Same geometry rule as DialogFrame: capped to the viewport so a portrait phone does
                // not lose the ACCEPT button off the edge, and dvh so Android's browser chrome does
                // not sit on top of it. This is the gate to the whole app — if it does not fit, the
                // app does not open.
                className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[min(560px,calc(100vw-2rem))] max-h-[85dvh] flex flex-col bg-slate-900 border border-slate-700 rounded-lg shadow-xl z-[110] p-4 animate-in fade-in zoom-in-95 duration-200"
            >
                <div className="flex items-center gap-2 mb-4 border-b border-slate-800 pb-2 shrink-0">
                    <AlertTriangle className="w-3.5 h-3.5 text-red-400" />
                    <h3 id="disclaimer-title" className="text-xs font-bold text-slate-300 uppercase tracking-widest">
                        {t.title}
                    </h3>
                </div>

                <div className="flex-1 overflow-y-auto -mx-1 px-1 text-[12px] leading-relaxed text-slate-300 space-y-3">
                    <p>{t.intro}</p>
                    <ul className="space-y-2">
                        {t.bullets.map((bullet, i) => (
                            <li key={i} className="flex gap-2">
                                <span className="text-slate-600 shrink-0">—</span>
                                <span>{bullet}</span>
                            </li>
                        ))}
                    </ul>
                    <p className="text-[11px] text-slate-500">{t.agreeNote}</p>
                    {notice && <PreviewNotice notice={notice} />}
                    {/* リンク名だけを置き、「同意したものとみなします」の類は書き足さない。この
                        ダイアログの同意対象はあくまで上の免責 5 項目であり、ポリシーへの同意まで
                        黙って増やさないため。読みたい人のための導線であって、同意の一部ではない。
                        別タブで開くのは、書き込み中や収録中にここへ来た場合に現在のタブを
                        遷移させないため。ACW 版では、お知らせの結びの一行を兼ねる
                        (行き先は `#preview`、文言はお知らせのもの)。 */}
                    <p>
                        <a
                            href={privacyUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[11px] text-blue-400 hover:text-blue-300 underline underline-offset-2 transition-colors"
                        >
                            {notice ? notice.policy : t.privacy}
                        </a>
                    </p>
                </div>

                <div className="shrink-0 pt-3 mt-3 border-t border-slate-800 flex items-center justify-between gap-4">
                    <label className="py-3 -my-3 flex items-center gap-2 cursor-pointer text-[11px] text-slate-400 uppercase tracking-wider select-none">
                        <input
                            type="checkbox"
                            checked={dontShowAgain}
                            onChange={e => setDontShowAgain(e.target.checked)}
                            className="w-3 h-3 accent-blue-500 rounded bg-slate-700 border-none"
                        />
                        <span>{t.dontShow}</span>
                    </label>
                    <button
                        onClick={() => onAccept(dontShowAgain)}
                        className="bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-bold uppercase tracking-widest px-4 py-2 rounded flex items-center gap-1.5 transition-colors"
                    >
                        <Check className="w-3 h-3" />
                        {t.agree}
                    </button>
                </div>
            </div>
        </>
    );
};

/**
 * Who the ACW build is for, what it sends, and why — m3's notice, in this dialog (ACW build only).
 *
 * After the agree note, not before it: that note says pressing the button accepts "the above", and
 * the above has to stay the five disclaimer items. This is something the owner is told and the same
 * press confirms having seen — the m3 page it replaces said 確認して開く, not 同意 — so it must not
 * turn into terms by where it sits.
 *
 * Built from the dialog's own parts so it reads as the same dialog, not a second page: the dash list,
 * the bold of its emphasised words for each heading, its grey small print for when each is sent. The
 * one rule above it is the line between the two things this dialog now says.
 */
const PreviewNotice: React.FC<{ notice: PreviewNoticeCopy }> = ({ notice: n }) => (
    <div className="space-y-2 border-t border-slate-800 pt-3">
        {/* Who it is for first, what it sends after (MESH plan §2.2: what can be used before what is
            limited). The three are the family's words and this build's experiments, then the list. */}
        <p>{n.open}</p>
        <p>{n.ai}</p>
        <p>{n.openLink}</p>
        <p className="text-[11px] text-slate-500">{n.experimental}</p>
        <p>{n.lead}</p>
        <ul className="space-y-2">
            <NoticeItem title={n.sessionsTitle} when={n.sessionsWhen}>{n.sessions}</NoticeItem>
            <NoticeItem title={n.recordsTitle} when={n.recordsWhen}>{n.records}</NoticeItem>
        </ul>
        <p className="text-[11px] text-slate-500">{n.alsoSent}</p>
        <ul className="space-y-2">
            <NoticeItem title={n.purposeTitle}>{n.purpose}</NoticeItem>
            <NoticeItem title={n.whereTitle}>{n.where}</NoticeItem>
            <NoticeItem title={n.deleteTitle}>{n.deleteBody}</NoticeItem>
        </ul>
    </div>
);

const NoticeItem: React.FC<{ title: string; when?: string; children: React.ReactNode }> = ({ title, when, children }) => (
    <li className="flex gap-2">
        <span className="text-slate-600 shrink-0">—</span>
        <span>
            <span className="block text-slate-100 font-bold">{title}</span>
            {children}
            {when && <span className="block text-[11px] text-slate-500">{when}</span>}
        </span>
    </li>
);
