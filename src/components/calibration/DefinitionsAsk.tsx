'use client';

import React from 'react';
import { FileCode2 } from 'lucide-react';
import { DialogFrame } from '@/components/DialogFrame';
import { useDialogLang } from '@/hooks/useDialogLang';
import type { DefinitionsAskState } from '@/hooks/useDefinitions';
import { DefinitionSetup } from './DefinitionSetup';

const TEXT = {
    ja: { title: '定義ファイル', close: '閉じる', failed: (m: string) => `定義を読めませんでした：${m}` },
    en: { title: 'Definition file', close: 'Close', failed: (m: string) => `The definitions could not be read: ${m}` },
};

/** The one line that asks for the definition file, over the screen the person was on (useDefinitions). */
export function DefinitionsAsk({ ask }: { ask: DefinitionsAskState }) {
    const t = TEXT[useDialogLang()];
    return (
        <DialogFrame icon={<FileCode2 className="w-3 h-3" />} title={t.title} closeLabel={t.close} onClose={ask.close} autoHeight>
            {ask.failed === null ? <DefinitionSetup onSet={ask.retry} /> : (
                <div className="flex flex-col items-center gap-4 px-6 py-4 text-center">
                    <p role="alert" className="text-[11px] leading-relaxed text-red-400">{t.failed(ask.failed)}</p>
                    <button
                        onClick={ask.retry}
                        className="h-[32px] px-5 rounded bg-slate-800 text-[10px] font-bold tracking-widest text-blue-400 hover:text-blue-300 transition-colors"
                    >
                        RETRY
                    </button>
                </div>
            )}
        </DialogFrame>
    );
}
