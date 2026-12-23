/**
 * What the trouble is, from a fixed list, so that owners with the same one find each other's
 * sessions. The ids are the relay's too (matrix-tsunagi bridge/src/mcp-open.ts SYMPTOMS); change both.
 */
export const SYMPTOM_IDS = ['idle', 'start', 'hesitation', 'power', 'knock', 'mixture', 'vanos', 'warmup', 'other', 'none'] as const;
export type SymptomId = (typeof SYMPTOM_IDS)[number];

/** `title`: what a session with it is called. `chip`: the filter's word for it. */
export const SYMPTOMS: Record<SymptomId, { title: Record<'ja' | 'en', string>; chip: Record<'ja' | 'en', string> }> = {
    idle: { title: { ja: 'アイドリングが安定しない', en: 'Unsteady idle' }, chip: { ja: 'アイドリング', en: 'Idle' } },
    start: { title: { ja: '始動しにくい', en: 'Hard to start' }, chip: { ja: '始動', en: 'Starting' } },
    hesitation: { title: { ja: '加速中に息つきする', en: 'Hesitates under acceleration' }, chip: { ja: '加速', en: 'Acceleration' } },
    power: { title: { ja: '力が出ない', en: 'Down on power' }, chip: { ja: '出力', en: 'Power' } },
    knock: { title: { ja: 'ノッキングする', en: 'Knocks' }, chip: { ja: 'ノッキング', en: 'Knock' } },
    mixture: { title: { ja: '燃料が濃い、または薄い', en: 'Runs rich or lean' }, chip: { ja: '空燃比', en: 'Mixture' } },
    vanos: { title: { ja: 'カムの動きが目標に合わない', en: 'Cams off their target' }, chip: { ja: 'VANOS', en: 'VANOS' } },
    warmup: { title: { ja: '冷えている間の調子が悪い', en: 'Runs badly while cold' }, chip: { ja: '冷間', en: 'Cold' } },
    other: { title: { ja: 'その他の症状', en: 'Another trouble' }, chip: { ja: 'その他', en: 'Other' } },
    none: { title: { ja: '症状なし（調整のみ）', en: 'No trouble, tuning only' }, chip: { ja: '調整', en: 'Tuning' } },
};

export const isSymptom = (v: unknown): v is SymptomId => typeof v === 'string' && (SYMPTOM_IDS as readonly string[]).includes(v);
