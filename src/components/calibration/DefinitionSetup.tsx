'use client';

import React, { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { useDialogLang } from '@/hooks/useDialogLang';
import {
    DEFINITION_FILE, DEFINITION_SOURCE_URL, DefinitionFileError, setDefinitionFile, type DefinitionProblem,
} from '@/lib/material/ownFile';

/**
 * What DefinitionsGate and CALIBRATION show when this device holds no definitions: the name of the file on the
 * left, the press on the right, one rule under both, and one sentence. The rule says the state: blue under a
 * pointer or a file being dragged, red when the last file was not the one. The whole pane takes a drop.
 *
 * The form is the family's (Skill tsunagi-m-design, DropZone; made in E46M3SMG2 /// MAPPING). Only the link is
 * this app's own. It opens the author's page for the file and nothing is fetched here (lib/material/ownFile.ts
 * says why).
 */
export const DEFINITION_TEXT = {
    ja: {
        need: 'DME の読み書きに要る、karter16 さんの定義ファイルです。',
        get: 'GitHub で Download する',
        problems: {
            'web-page': 'これは GitHub のページです。そのページの Download で保存したファイルを選んでください。',
            'other-edition': '対応しているのは v3.6 だけです。この版は番地を確かめていないので開きません。',
            'not-a-definition': '定義ファイル（XDF）ではありません。',
        } satisfies Record<DefinitionProblem, string>,
        failed: (m: string) => `この端末に保存できませんでした：${m}`,
    },
    en: {
        need: 'karter16’s definition file, needed to read and write the DME.',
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
    const [over, setOver] = useState(false);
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

    const rule = over ? 'border-blue-400' : problem ? 'border-red-400' : 'border-slate-700 hover:border-blue-400';
    return (
        <div
            onDragOver={e => { e.preventDefault(); setOver(true); }}
            // Going onto a child also leaves the parent, and the rule would flicker.
            onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
            onDrop={e => { e.preventDefault(); setOver(false); if (!busy) void take(e.dataTransfer.files?.[0]); }}
            className="h-full overflow-y-auto"
        >
            <div className="mx-auto min-h-full w-full max-w-[452px] px-4 flex flex-col justify-center">
                <div className={`group relative flex h-[44px] shrink-0 items-center gap-4 border-b transition-colors focus-within:border-blue-400 ${rule}`}>
                    <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-400">{DEFINITION_FILE}</span>
                    <span className="shrink-0 text-[10px] font-bold uppercase tracking-widest text-blue-400 transition-colors group-hover:text-blue-300">
                        {busy ? 'READING…' : 'CHOOSE .XDF'}
                    </span>
                    {/* No accept list: a phone's picker greys out a type it does not know, and .xdf is one. */}
                    <input
                        type="file"
                        aria-label="CHOOSE .XDF"
                        disabled={busy}
                        onChange={e => { void take(e.target.files?.[0]); e.target.value = ''; }}
                        className="absolute inset-0 cursor-pointer opacity-0 disabled:cursor-not-allowed"
                    />
                </div>
                {/* Two lines are kept whatever it says, so nothing under it moves. */}
                <p role="status" className={`mt-3 min-h-[36px] text-[11px] leading-relaxed ${problem ? 'text-red-400' : 'text-slate-500'}`}>
                    {problem ?? t.need}
                </p>
                <a
                    href={DEFINITION_SOURCE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-[44px] items-center gap-1 self-start text-[11px] text-blue-400 transition-colors hover:text-blue-300"
                >
                    {t.get}
                    <ExternalLink className="size-3" aria-hidden="true" />
                </a>
            </div>
        </div>
    );
}
