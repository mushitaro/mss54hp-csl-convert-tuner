import type { DialogLang } from '@/lib/dialog-text';
import { ACW_COPY } from './acwCopy';

/**
 * What the ACW build (AGENTS Co-WORKS; variant still `preview`) says before anything is sent: who
 * it is for, what it sends and why — the words the first-run dialog shows under the disclaimer.
 *
 * ## Since 2026-12: open to everyone
 *
 * The operator opened the ACW builds to everyone (MESH plan §3.2): the app needs no sign-in, and
 * nothing is sent without one. The AI features — ASSISTANT through the Matrix connector, SYNC and the
 * records — need a sign-in by someone who has bought MOROMI. So the notice now opens with that
 * (`open`, `ai`, the family's sentences in acwCopy.ts) and says what is sent only "while you are
 * signed in" (`lead`). `experimental` is this build's own: the features production does not have are
 * open to everyone too, and the disclaimer above applies to them as it stands. The words are a
 * proposal; the operator decides them.
 *
 * ## Where it came from
 *
 * Moved here, verbatim, from tsunagi-m3's `/preview-notice` page (its `lib/preview-notice-copy.ts`).
 * Until 2026-09-24 every owner-gated build sent a first visit through that page on m3; the operator
 * decided the confirmation belongs in the app's own first-run dialog instead, and m3 dropped the
 * page. This file is now the only copy of this app's notice.
 *
 * One line is not m3's: `alsoSent`. The shared line said both also carry the browser type, and this
 * app sends none — neither table has a user-agent column, no handler reads the request's headers,
 * and nothing the client packs reads `navigator.userAgent` (it is read only to pick the transport,
 * which is sent as the connection type the records line already names). So it says the app version
 * alone (operator, 2026-09-24).
 *
 * It is a claim about what `client.ts` and `diagnostics.ts` send. Change what those send and this
 * changes with them, together with the per-app list in the privacy policy's ACW section (`#preview`)
 * (m3.tsunagi.app/privacy-policy#preview, both languages) — the policy is the other copy. And if
 * what it says changes in substance, bump the version in `PREVIEW_NOTICE_KEY` (preview-notice.ts),
 * so that everyone who confirmed the old words is shown the new ones. Opening the build to everyone
 * was such a change (v1 → v2), and so was the free link (v2 → v3); a new name for the build is not.
 *
 * Plain strings rather than JSX, so the dialog and `verify:preview-notice` read the same record.
 */
export interface PreviewNoticeCopy {
    /** Who can use it, and that nothing is sent without a sign-in (acwCopy.ts). Opens the notice. */
    open: string;
    /** Who the AI features are for (acwCopy.ts, with this app's features). */
    ai: string;
    /** The one thing sent without a sign-in, and only after it was agreed to: a public session. */
    openLink: string;
    /** The features production does not have, and that the disclaimer covers them. */
    experimental: string;
    lead: string;
    sessionsTitle: string;
    /** What one saved session holds, for this app. */
    sessions: string;
    sessionsWhen: string;
    recordsTitle: string;
    /** What one error record holds, for this app. */
    records: string;
    recordsWhen: string;
    alsoSent: string;
    purposeTitle: string;
    purpose: string;
    whereTitle: string;
    where: string;
    deleteTitle: string;
    deleteBody: string;
    /** The text of the link to the policy's ACW section (`#preview`). */
    policy: string;
}

/** This app's AI features, by name, for the family's sentences (acwCopy.ts). */
export const AI_FEATURES: Record<DialogLang, string> = {
    ja: '自分だけのセッションでの ASSISTANT、SYNC、記録の送信',
    en: 'ASSISTANT with sessions of your own, SYNC and the records',
};

export const PREVIEW_NOTICE: Record<DialogLang, PreviewNoticeCopy> = {
    ja: {
        open: ACW_COPY.ja.open,
        ai: ACW_COPY.ja.ai(AI_FEATURES.ja),
        openLink: '例外が一つあります。サインインせずに AI と接続すること（無料）を選び、公開に同意された場合は、接続中に停止・保存したセッションが、誰でも読める形で公開されます。何が公開されるかは、始める前にお見せします。VIN と、DME から読み出したファイルは公開しません。',
        experimental: 'この ACW 版には、本番版に無い実験中の機能（RF KORR、IDLE、LLS、INERTIA、CALIBRATION の編集、OBSERVE）も入っていて、どなたでも使えます。上の免責は、これらにもそのまま当てはまります。',
        lead: ACW_COPY.ja.sentWhenSignedIn,
        sessionsTitle: '保存したセッション',
        sessions: '走行とアイドルの記録、CO-WORK の記録、読み出した BASE と書き込んだ TUNED の BIN（64 KB）、VIN、ソフトウェア番号',
        sessionsWhen: 'SYNC を押したとき（アシスタントに頼んで確かめたときも）に送ります。',
        recordsTitle: 'エラーの記録',
        records: 'DME の読み出し・書き込み・ログ取得ごとの結果とエラーの文面、VIN、ソフトウェア番号、接続方式、通信の記録（所要時間・再試行・DME の応答）',
        recordsWhen: '操作のたびに自動で送ります。通信できないときは端末に残し、次に送ります。サインインする前の記録は、あとから送りません。',
        alsoSent: 'どちらにも、アプリの版が付きます。',
        purposeTitle: '使いみち',
        purpose: 'ご本人が別の端末で記録を開くため、そして不具合を調べてツールを直すためだけに使います。',
        whereTitle: '保存先と、見られる人',
        where: 'Cloudflare のデータベース（アジア太平洋地域）に、アカウントごとに分けて保存します。見られるのは、ご本人と運営者だけです。',
        deleteTitle: '削除',
        deleteBody: '保存したセッションとエラーの記録は、アプリの中でいつでも削除できます。まとめて削除したいときは、Discord からご連絡ください。',
        policy: '詳しくはプライバシーポリシー',
    },
    en: {
        open: ACW_COPY.en.open,
        ai: ACW_COPY.en.ai(AI_FEATURES.en),
        openLink: 'There is one exception. If you choose to connect your AI without signing in (free) and agree to publishing, the sessions you stop or save while connected are public, for anyone to read. You are shown what that means before it starts. The VIN and the file read from the DME are never published.',
        experimental: 'This ACW build also carries experimental features production does not have (RF KORR, IDLE, LLS, INERTIA, CALIBRATION editing, OBSERVE), open to everyone. The disclaimer above applies to them as it stands.',
        lead: ACW_COPY.en.sentWhenSignedIn,
        sessionsTitle: 'Sessions you save',
        sessions: 'drive and idle logs, the CO-WORK record, the BASE and TUNED BINs (64 KB), the VIN and the software number',
        sessionsWhen: 'Sent when you press SYNC (or ask your assistant to, and confirm).',
        recordsTitle: 'Error records',
        records: 'the outcome and any error text of each DME read, write and log, the VIN, the software number, the cable type, and the communication log (timings, retries and the DME\'s replies)',
        recordsWhen: 'Sent automatically after each operation. Without a connection they wait on the device and go next time. Records from before you signed in are never sent.',
        alsoSent: 'Both carry the app version.',
        purposeTitle: 'What it is for',
        purpose: 'Only for opening your records on your other devices, and for finding and fixing faults in the tool.',
        whereTitle: 'Where it is kept, and who can see it',
        where: 'In a Cloudflare database (Asia-Pacific), kept separately per account. Only you and the operator can see it.',
        deleteTitle: 'Deleting it',
        deleteBody: 'You can delete saved sessions and error records in the app at any time. To have everything deleted at once, contact us on Discord.',
        policy: 'Privacy policy, in full',
    },
};
