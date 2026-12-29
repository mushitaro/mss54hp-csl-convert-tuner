'use client';

import React, { useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { useDialogLang } from '@/hooks/useDialogLang';
import {
    DEFINITION_SOURCE_URL, DefinitionFileError, setDefinitionFile, type DefinitionProblem,
} from '@/lib/material/ownFile';

/**
 * What DefinitionsGate shows when this device holds no definitions: what is missing, and the two
 * presses that set it, in order. Nothing else is said here; the details are in the README.
 *
 * The link opens the author's page for the file and nothing is fetched here (lib/material/ownFile.ts says why).
 */
export const DEFINITION_TEXT = {
    ja: {
        need: 'DME のデータを読み書きするには、karter16 さんの定義ファイル（XDF v3.6）が要ります。セットは、この端末で一度だけです。',
        get: 'GitHub で Download する',
        problems: {
            'web-page': 'これは GitHub のページです。そのページの Download で保存したファイルを選んでください。',
            'other-edition': '対応しているのは v3.6 だけです。この版は番地を確かめていないので開きません。',
            'not-a-definition': '定義ファイル（XDF）ではありません。',
        } satisfies Record<DefinitionProblem, string>,
        failed: (m: string) => `この端末に保存できませんでした：${m}`,
    },
    en: {
        need: 'Reading and writing the DME’s data takes karter16’s definition file (XDF v3.6). You set it once on this device.',
        get: 'Download it on GitHub',
        problems: {
            'web-page': 'This is GitHub’s page. Choose the file that Download on that page saves.',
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
            {/* The arrow is the one GitHub draws on its own Download, which a wide page shows without the word. */}
            <a
                href={DEFINITION_SOURCE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="h-[44px] px-4 inline-flex items-center gap-1.5 text-[11px] text-blue-400 hover:text-blue-300 transition-colors"
            >
                <Download className="w-3 h-3" aria-hidden="true" /> {t.get}
            </a>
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
