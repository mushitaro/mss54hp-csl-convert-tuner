/**
 * verify:vanos-words — the Japanese the owner reads and hears in the VANOS work is ordinary Japanese.
 *
 * The design doc had turned the code's English into Japanese word for word (follow, copy, arm,
 * hold, step) and used the results as terms. Every screen, voice line and report was written after
 * reading it, so the words came back each time they were corrected by hand (owner, 2026-12-23).
 * This reads every string literal and JSX text of the VANOS files and fails on those words, naming
 * the one to use. The list is OpenWAM's CSL_Simulator/docs/MOTION_WORDS.md: change both together.
 * Comments and code names are not read; neither reaches the owner.
 */
import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';

/** [what must not appear, what to write instead] */
const WORDS = [
    [/なぞ[らりるれろっ]/, '（カムをマップの角度に）追従させる、追従'],
    [/写し/, '試験用マップ。複製のことなら、コピー'],
    [/(?<![手一階値])段(?![階取落])/, 'ステップ。順番のことなら、段階か手順'],
    [/構え/, '（計画を）セットする'],
    [/手を離|手放/, '指令を解除する'],
    [/保持/, '指令する。やめるときは、指令を解除する'],
    [/(通る|引く|保つ)形/, 'アクセル一定で加速する方法、全開加速、セルに留まる方法'],
    [/踏み具合/, 'アクセル、ペダル'],
    [/引っ張り/, '全開加速'],
    [/走れた領域/, '走行データの範囲'],
    [/回転数の幅/, '回転数の範囲'],
    [/実角/, '実際のカム角'],
    [/通った回数/, '通過回数'],
    [/向きが割れ/, '増減の向きが食い違う'],
    [/リンクが落ち/, '接続が切れる'],
    [/合流点/, '合成処理'],
    [/成績/, '比較表、評価'],
    [/[のな]殻/, '枠、枠組み'],
    [/見積/, 'シミュレーション'],
    [/台上/, '使わない（測るのは公道の走行だけ）'],
];

const JAPANESE = /[\u3040-\u30ff\u4e00-\u9fff]/;
const TEXT = new Set([
    ts.SyntaxKind.StringLiteral, ts.SyntaxKind.NoSubstitutionTemplateLiteral, ts.SyntaxKind.JsxText,
    ts.SyntaxKind.TemplateHead, ts.SyntaxKind.TemplateMiddle, ts.SyntaxKind.TemplateTail,
]);
const KIND = { tsx: ts.ScriptKind.TSX, ts: ts.ScriptKind.TS, mjs: ts.ScriptKind.JS };

/** Every piece of Japanese text in a source, with its line. */
function japaneseIn(source, ext) {
    const file = ts.createSourceFile(`x.${ext}`, source, ts.ScriptTarget.Latest, true, KIND[ext]);
    const out = [];
    const walk = (node) => {
        if (TEXT.has(node.kind) && JAPANESE.test(node.text)) {
            out.push({ line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, text: node.text.trim() });
        }
        ts.forEachChild(node, walk);
    };
    walk(file);
    return out;
}
const oddIn = (text) => WORDS.filter(([word]) => word.test(text));

let failed = 0;
const check = (name, ok, extra = '') => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`);
    if (!ok) failed++;
};

console.log('\n[the check itself]');
{
    const old = 'const a = `段 ${n}：写しをなぞっています。`; // 構える\nconst b = <b>構える（停車中）</b>;';
    const found = japaneseIn(old, 'tsx').flatMap(t => oddIn(t.text));
    check('it finds the words in a template and in JSX, and does not read comments', found.length === 4, `${found.length} found`);
    const plain = '手段、段階、段取り、一段高いギア、手順、範囲、形、値段、階段';
    check('ordinary uses of the same characters pass', oddIn(plain).length === 0);
}

console.log('\n[what the owner reads and hears]');
{
    const under = (dir, keep) => readdirSync(new URL(`../${dir}/`, import.meta.url)).filter(f => /\.(tsx?|mjs)$/.test(f) && keep(f)).map(f => `${dir}/${f}`);
    const files = [
        ...under('src/lib/vanos', () => true),
        ...under('src/hooks', f => /Vanos|useCamTest/.test(f)),
        ...under('src/components', f => /^Vanos/.test(f)),
        ...under('src/components/vanos', () => true),
        'src/lib/bridge/vanosTools.ts',
        'scripts/verify-vanos-workflow.mjs',
        'scripts/verify-vanos-daily.mjs',
    ];
    let texts = 0;
    const scan = (file, about = () => true) => {
        const all = japaneseIn(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), file.split('.').pop()).filter(t => about(t.text));
        texts += all.length;
        const bad = all.flatMap(t => oddIn(t.text).map(([word, say]) => ({ ...t, word: t.text.match(word)[0], say })));
        if (all.length) check(file, bad.length === 0, bad.length ? `${bad.length} to reword` : `${all.length} texts`);
        for (const b of bad) console.log(`       ${file}:${b.line} 「${b.word}」 → ${b.say}\n         ${b.text.slice(0, 90)}`);
    };
    for (const f of files) scan(f);
    // The page holds every mode; only its VANOS sentences are this check's.
    scan('src/app/page.tsx', t => t.includes('VANOS'));
    check('it read the VANOS texts (an empty list would pass by itself)', texts > 300, `${texts} texts`);
}

console.log(failed ? `\n${failed} FAILED — words: OpenWAM CSL_Simulator/docs/MOTION_WORDS.md` : '\nALL PASS');
process.exit(failed ? 1 : 0);
