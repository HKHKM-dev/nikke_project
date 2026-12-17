// 探索の結果に添える文のうち、候補の絞り方の分（「この編成を組み直す」と「全部の編成を組む」で同じ）
import type { SkillFilter } from '../optimalParty.ts';

/** 候補の絞り方（画面が、探索を始めた時のものを出す） */
export type CandidateNotes = {
  /** スキル定義が無い・読めないため除いた候補の数 */
  excluded: number;
  /** 設定の「候補から除くニケ」のために除いた人数 */
  excludedByUser: number;
  skillFilter: SkillFilter;
  /** 絞ったときのスキルレベルの合計の下限 */
  minSkillTotal: number;
};

/** 設定の「候補から除くニケ」のために除いた人数の文（いなければ null） */
export function excludedByUserText(count: number): string | null {
  return count > 0 ? `設定の「候補から除くニケ」のため除いたニケ: ${count} 人` : null;
}

export function candidateNoteTexts(notes: CandidateNotes): string[] {
  const byUser = excludedByUserText(notes.excludedByUser);
  return [
    ...(notes.excluded > 0 ? [`スキル定義が無い・読めないため除いたニケ: ${notes.excluded} 人`] : []),
    ...(byUser !== null ? [byUser] : []),
    ...(notes.skillFilter.kind === 'fixedSpec' ? ['スペック固定なので、スキルレベルでは絞っていません。'] : []),
    ...(notes.skillFilter.kind === 'noRoster' ? ['育成状況が無いので、スキルレベルでは絞っていません。'] : []),
    ...(notes.skillFilter.kind === 'filtered' && notes.skillFilter.untrained > 0
      ? [
          `スキルレベルの合計が ${notes.minSkillTotal} に届かないため除いたニケ: ${notes.skillFilter.untrained} 人（育成状況にいないニケを含む）`,
        ]
      : []),
  ];
}
