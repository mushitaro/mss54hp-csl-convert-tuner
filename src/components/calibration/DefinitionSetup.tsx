'use client';

import React, { useRef, useState } from 'react';
import { useDialogLang } from '@/hooks/useDialogLang';
import {
    DEFINITION_FILE_NAME, DEFINITION_SOURCE_URL, DefinitionFileError, setDefinitionFile, type DefinitionProblem,
} from '@/lib/material/ownFile';

/**
 * What DefinitionsGate shows when this device holds no definitions: what is missing, where its author
 * publishes it, and the one control that sets it.
 *
 * The link opens the author's page and nothing is fetched here (lib/material/ownFile.ts says why).
 */
export const DEFINITION_TEXT = {
    ja: {
        need: 'DME のデータを読み書きするには、CSL 0401 の定義ファイル（XDF v3.6）が要ります。このアプリには入っていません。',
        get: 'karter16 さんのリポジトリを開く',
        then: 'ダウンロードしたファイルを SET FILE で選びます。ファイルはこの端末の中だけで読み、どこにも送りません。',
        problems: {
            'web-page': 'これは GitHub のページです。ページの「Download raw file」で、ファイルそのものを保存してください。',
            'other-edition': '対応しているのは v3.6 だけです。この版は番地を確かめていないので開きません。',
            'not-a-definition': '定義ファイル（XDF）ではありません。',
        } satisfies Record<DefinitionProblem, string>,
        failed: (m: string) => `この端末に保存できませんでした：${m}`,
    },
    en: {
        need: 'Reading and writing the DME’s data takes the CSL 0401 definition file (XDF v3.6). This app does not include it.',
        get: 'Open karter16’s repository',
        then: 'Choose the downloaded file with SET FILE. It is read on this device only and sent nowhere.',
        problems: {
            'web-page': 'This is GitHub’s page for the file. Use “Download raw file” there to save the file itself.',
            'other-edition': 'Only v3.6 is supported. The addresses in this edition have not been checked, so it is not opened.',
            'not-a-definition': 'This is not a definition file (XDF).',
        } satisfies Record<DefinitionProblem, string>,
        failed: (m: string) => `It could not be kept on this device: ${m}`,
    },
};

export function DefinitionSetup({ onSet }: { onSet: () => void }) {
    const t = DEFINITION_TEXT[useDialogLang()];
    const input = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);

    const take = async (file: File | undefined) => {
        if (!file) return;
        setBusy(true);
        setProblem(null);
        try {
            await setDefinitionFile(file);
            onSet();
        } catch (e) {
            setProblem(e instanceof DefinitionFileError ? t.problems[e.problem] : t.failed((e as Error).message));
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="h-full overflow-y-auto flex flex-col items-center justify-center gap-5 px-6 text-center">
            <p className="max-w-[420px] text-[11px] leading-relaxed text-slate-400">{t.need}</p>
            <div className="flex flex-col items-center gap-1">
                <a
                    href={DEFINITION_SOURCE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] text-blue-400 hover:text-blue-300 transition-colors"
                >
                    {t.get}
                </a>
                <span className="font-mono text-[10px] text-slate-500 break-all">{DEFINITION_FILE_NAME}</span>
            </div>
            <p className="max-w-[420px] text-[11px] leading-relaxed text-slate-400">{t.then}</p>
            <button
                onClick={() => input.current?.click()}
                disabled={busy}
                className="h-[32px] px-5 rounded bg-blue-600 text-[10px] font-bold tracking-widest text-blue-100 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
                {busy ? 'READING…' : 'SET FILE'}
            </button>
            {/* No accept list: a phone's picker greys out a type it does not know, and .xdf is one. */}
            <input
                ref={input}
                type="file"
                className="hidden"
                onChange={e => { void take(e.target.files?.[0]); e.target.value = ''; }}
            />
            {/* The height is kept while there is nothing to say, so the button does not move. */}
            <p role="alert" className="min-h-[36px] max-w-[420px] text-[11px] leading-relaxed text-red-400">{problem}</p>
        </div>
    );
}
