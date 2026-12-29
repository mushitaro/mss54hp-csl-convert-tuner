# MSS54HP CSL CONVERT /// TUNER

<!-- BEGIN:readme-switch — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
[English](README.md) | 日本語
<!-- END:readme-switch -->

<!-- readme: reviewed 3.0.0, english 51cc102fbd06 -->

CSL 化した BMW E46 M3 の MSS54HP DME（software 0401）を、自分の走行ログからブラウザで詰めます。
partial BIN と TESTO LOG の CSV を開いて、チェックサムを直したチューン済み BIN を書き出すか、K+DCAN
ケーブルをつないで DME を直接読み、記録し、書きます。TSUNAGI///M の MAPPING のツールです。

## 使う

<!-- BEGIN:readme-open — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
- 本番ビルド：<https://mss54hp-csl-convert-tuner.tsunagi.app/>
- ACW 版（AGENTS Co-WORKS）：<https://mss54hp-csl-convert-tuner-preview.pages.dev/>
- 誰でも、無償で、サインインせずに使えます。
<!-- END:readme-open -->

- 動くところ：PC（Chrome、Edge、Opera。Web Serial）か Android（Chrome と USB OTG アダプタ。WebUSB。
  本物の FTDI のケーブルだけ）。ヘッドユニットでも動きます。ファイルだけの使い方は Chromium 系の
  どのブラウザでも。
- iPhone では：ACW 版だけ。Bluefy というブラウザで、[自分で組む BLE ドングル](dongle/README.ja.md)を通して
  つなぎます。読み取りと記録ができ、BLE からの書き込みは閉じています。ドングルはまだ実車で確かめて
  いません。
- 要るもの：DME と話すには K+DCAN ケーブル（イグニッション ON、エンジン停止）。ファイルだけなら
  partial BIN と Testo のログ。本番ビルドでは、定義ファイルも端末ごとに一度だけ要ります（下）。
- 車が無いとき：DME パネルの **PRACTICE** が DME を模すので、ケーブル無しで一通り（読む、ライブで
  詰める、書く、フラッシュカウンタのリセット）を試せます。
- ダイアログはブラウザの言語（日本語か英語）に合わせます。操作の名前はそのままです。
- ACW 版は次の版で、実験中のタブも誰でも開けます。開く前に免責への同意を求め、何を送ることが
  あるかを先に伝えます。

### 定義ファイルをセットする（本番ビルド）

DME のデータを読み書きするには、karter16 さんの CSL 0401 の定義ファイル **XDF v3.6** が要ります。本番
ビルドには入っていないので、はじめに開く画面でセットします。

1. [GitHub のファイルのページ](https://github.com/karter16/CSL_0401_Binary_Disassembly_Notes/blob/master/XDF/CSL_0401_Karter16_v3_6_publish.xdf)
   を開き、**Download raw file**（↓ のアイコン。電話では **⋯** の中の **Download**）で保存します。
2. 保存したファイルを **CHOOSE .XDF** で選びます。

セットは、端末とブラウザごとに一度だけです。ファイルは端末の中で読んで残し、どこにも送りません。その
あとは電波が無くても動きます。使えるのは v3.6 だけです。ほかの版の番地は、このアプリが書く内容と
照らし合わせていません。PRACTICE にも要ります。セッション、編集、ログ、設定はそのまま残ります。
ブラウザでこのサイトのデータを消すと、このファイルも一緒に消え、もう一度セットを求めます。

## AI と一緒に

<!-- BEGIN:readme-ai — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
- **Matrix コネクタ**：開いている ACW 版を、自分の AI と一緒に使えます。[MESH](https://m3.tsunagi.app/mesh) で MOROMI を仕込んだ方のものです。入れ方：[INSTALL](https://github.com/mushitaro/matrix-tsunagi/blob/main/INSTALL.md)。
- **無料の MCP サーバー（MAPPING）**：渡したファイルを AI が読み、計算します。自分の PC で動き、サインインは要りません：`npx -y matrix-tsunagi mcp mapping`
- MOROMI について：[MESH](https://m3.tsunagi.app/mesh)
<!-- END:readme-ai -->

- **ASSISTANT**（ACW 版。ヘッダーの ACW。その端末でオンにするまでオフ）：PC やヘッドユニットで
  開いているタブに、あなたの AI が今の様子を訊きます。つながり、ラン、ログのある瞬間（「今トルクが
  落ちた、なぜ？」）。ログを始め、確かめてから止め、表示を切り替えられます。車へのつなぎ込み、
  書き込み、フラッシュはできません。そのための道具がありません。
- 無料のサーバーは、このリポジトリの計算そのものを動かします：`npx matrix-tsunagi mapping ve --bin
  my.bin --log drive.csv --out tuned.bin` で、VE の補正と、アプリの DOWNLOAD TUNED と一字同じ BIN が出ます。

## できること

誰でも、どちらの版でも、サインインせずに：

- **ログから VE を詰める**：MAP と LTFT の補正を切る、RO の補正、λ の集計、VE の補正、純正 CSL との
  比較、表の書き換え、補正を戻す、チェックサムの修正（CRC-16/ARC）。コミュニティが TunerPro、ログの
  変換、MegaLogViewer、表計算でしていた手順を一か所で。
- **DME と話す**（K+DCAN ケーブル）：読む（DME 自身のチェックサムで確かめる）、一つのセッションで何度
  でもライブで記録する、QUICK か FULL の確かめで書く。
- **学習値を消す**：詰め直しで消すべきもの（λ とノック）。VANOS は見せるだけで残します。
- **SHAPE**：収束した表を面として見て、走らなかったセルを埋めます。
- **フラッシュカウンタ**を読み、リセットし、サービスブロックを読むだけで調べます。
- **電話やヘッドユニットで使う**：一度に一枚、///M ボタンから指で掃いて選びます。

ACW 版では、さらに誰でも：実験中のタブ RF KORR、IDLE、LLS、INERTIA、CALIBRATION（名前の付いた
マップとその論理。編集も）、OBSERVE。

ACW を押すと、お使いの AI と一緒に動かせます（ASSISTANT）。使い方は二つあり、AI ができることは同じです。
サインインせずに使う場合は無料で、接続中に停止・保存したセッションは公開され、STARTUP の PUBLIC SESSIONS で
誰でも閲覧できます。MOROMI を仕込んでサインインした方のセッションは、自分だけのものです。

MOROMI を仕込んだ方は、サインインして：自分だけのセッションでの ASSISTANT。セッションをアカウントに送って別の端末で開く SYNC。
読み・書き・記録ごとの記録（車での不具合をあとで調べるため）。CALIBRATION では、BMW のプログラムを
逆コンパイルしたコード（誰にでも渡せるものではないため）。

手順を一つずつと、電話での画面：[docs/workflows.md](docs/workflows.md)（英語）。

## 安全

- 車に書くもの：DME のデータ領域（チューン済みの 64 KB の partial）。フラッシュカウンタのリセットでは
  サービスブロック。学習値の消去は、学習した λ とノックの値を消します。
- 戻せないもの：途中で切れた書き込みは、書き直すまで DME を使えなくすることがあります。途中で切れた
  カウンタのリセットは、保存したブロックを書き戻さない限り（**Recover**）VIN と書き込みの記録を
  失います。電源を安定させ、エンジンを止め、タブを開いたままに。
- 使うのは自己責任です。どちらの版でも、サインインしていてもいなくても、開く前に同意を求めます。
  PRACTICE は DME を模すもので、リンクは模しません。同じコードが話します。
- 新しい機器の許可、書き込み、フラッシュは、人が画面で行います。AI は行いません。

フラッシュの前に：[docs/safety.md](docs/safety.md)（英語）。

## 仕組み

- `src/app/page.tsx`：殻と詰める流れ（6,000 行を超える。新しいコードの手本ではありません）。
- `src/lib/dme-link/`：Web Serial と WebUSB（FTDI）と BLE ドングルの上の DS2。読む、書く、フラッシュ
  カウンタ、ライブ値のブロック。karter16 の MSS54 DS2 Tool から写したファイルは、頭にそう書いてあります。
- `dongle/`：BLE ドングルの回路図、部品表、ファーム、[組み立ての手順](dongle/README.ja.md)。
- `src/lib/ecu-items/`：このアプリが名前で呼ぶ項目。`src/lib/material/`：その番地と換算の出どころ
  （0401 の XDF）。
- `src/lib/log-engine/`：ログ、そのラン、サンプルが通るべき門。
- `src/lib/features.ts`：どのタブがどの版に入るか。本番と ACW は一つのビルドで、版は
  `scripts/brand-preview.mjs` が書く meta タグで分かれます。
- `src/lib/session-sync/`：ACW 版のお知らせ、SYNC、記録。`ownerApi.ts` がオーナーの API への唯一の口で、
  ゲートがサインイン済みと言うまで何も出ていきません。
- `src/lib/open/`：無料の AI 連携。公開してよいものを `publicSession.ts` が名前で写し取り、`openApi.ts` が
  唯一の口です。そのタブで同意があるまで閉じています。保存するのは `functions/api/open/`。
- `functions/`：ゲート（tsunagi-m3 の写し、一字同じ。誰にでも開き、オーナーは利用権で決まる）、SYNC と
  記録の API、サインインしたオーナーだけに渡す `calibration-decomp.json`。

長い話：[実装の覚え書き](docs/implementation-notes.md)、[仕様と限界](docs/technical-specifications.md)、
[ECU の論理](docs/ecu-logic/)、[環境](docs/release-environments.md)。

関連する記事：[MSS54HP CSL CONVERT /// TUNER V2.2.0 をリリース](https://m3.tsunagi.app/mapping/mss54hp-csl-convert-tuner-v-2-2-0)

## 開発

```bash
npm ci
npm run dev                # http://localhost:5054。Windows では dev.cmd
npm run lint
npm run verify:acw-open    # scripts/verify-*.mjs の verify:* の一つ
```

テストの枠組みはありません。`scripts/verify-*.mjs` が検査で、それぞれ `verify:*` のスクリプトが一つ。
ACW 版のゲートと SYNC は、Pages のエミュレータで手元で動きます：[docs/development.md](docs/development.md)（英語）。

公開の枝に無いもの：0401 のプログラムを逆コンパイルした C（`public/data/calibration-decomp.json`）。
BMW のファームウェアから出た文です。`scripts/release-scope.mjs` が `main` と `preview` に入れません。
無ければ CALIBRATION はコードの代わりに名前を見せます。

## リリース

<!-- BEGIN:readme-release — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
| 環境 | 住所 | 中身 |
|---|---|---|
| 本番 | <https://mss54hp-csl-convert-tuner.tsunagi.app/> | 最後のリリース |
| staging | <https://mss54hp-csl-convert-tuner-staging.pages.dev/> | リリースの候補 |
| ACW | <https://mss54hp-csl-convert-tuner-preview.pages.dev/> | 開発ブランチ |

リリースは、TSUNAGI///M の `tsunagi-m-release` に従います。
<!-- END:readme-release -->

`npm run publish:preview` が ACW のソースを `preview` の枝に出し、`npm run ship -- -m "..."` が staging と
リリースを作り、`git push origin main` でリリースします。push していないものは予行です。

## プライバシー

本番ビルドは全部を端末に置きます。BIN、ログ、セッションは手元に保存し、どこにも送りません。ACW 版は、
利用権のあるサインインが無ければ何も送りません。セッションも記録も、あとからも。例外は一つで、
サインインせずに AI と接続することを選び、公開に同意した場合は、接続中に停止・保存したセッションが公開されます。
VIN、DME から読み出したファイル、ご自身の言葉、日付、場所は公開しません
（[公開するもの](https://m3.tsunagi.app/privacy-policy#open-sessions)）。送るものとその理由は、送る前に最初のダイアログで伝えます。サインインしていれば、SYNC を押したときに保存したセッションを送り、
読み・書き・記録ごとの記録を届けます。[プライバシーポリシー](https://m3.tsunagi.app/privacy-policy#tuner)
（本番ビルド）と、その [ACW 版の節](https://m3.tsunagi.app/privacy-policy#preview)。

## ライセンスとクレジット

MIT。[LICENSE](LICENSE) を見てください。第三者の表示：[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。

このツールは、先に公開された仕事の上に建っています。名前と、このアプリの何がそれに拠るか。詳しくは
[README.md の Credits](README.md#license-and-credits)（英語）。

- **[Pavlo](https://nam3forum.com/forums/member/1552-pavlo)**：このアプリが自動にした手法を、
  [最初のスレッド](https://nam3forum.com/forums/forum/special-interests/coding-tuning/242281-a-quick-and-easy-way-to-street-tune-your-csl-conversion-for-drivability)で公開した人。
- **[karter16](https://nam3forum.com/forums/member/9797-karter16)**：このツールが最も多くを負う人。
  [MSS54 DS2 Tool](https://github.com/karter16/MSS54-DS2-Tool-Public)（DS2 の参照実装。写したファイルは
  頭にそう書いてあります）、`CSL_0401_Karter16_v3_6_publish.xdf`（番地と換算の出どころ）、0401 の逆アセンブル
  （[ノート](https://nam3forum.com/forums/forum/special-interests/coding-tuning/287069-csl-0401-program-binary-disassembly-notes)、
  [リポジトリ](https://github.com/karter16/CSL_0401_Binary_Disassembly_Notes)。`docs/ecu-logic/` の全部の土台）。
- **[Bry5on](https://nam3forum.com/forums/member/5503-bry5on)**：自分の車での確かめと、その公開。警告も含めて。
- **[terra](https://nam3forum.com/forums/member/1465-terra)**：最初の CSL 化の partial と、初期の修正。
- **NA M3 Forums の CSL 化のスレッド**（[242281](https://nam3forum.com/forums/forum/special-interests/coding-tuning/242281-a-quick-and-easy-way-to-street-tune-your-csl-conversion-for-drivability)）：手法が育った場所。
- **BMW / Bosch の Funktionsrahmen**：逆アセンブルを読めるものにする 39 の機能仕様書。

どの文がどの出どころに拠るかは [`docs/ecu-logic/90-sources.md`](docs/ecu-logic/90-sources.md) に。
コミュニティが報告したことと、ここで導いて確かめていないことを分けています。

*tsunagi が束ねました。このツールは TSUNAGI のコミュニティの一つです。研究は続き、それを担う人の名前は
[MESH](https://m3.tsunagi.app/mesh) に。*
