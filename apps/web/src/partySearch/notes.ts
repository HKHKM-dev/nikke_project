// 最適編成計算の結果に添える文のうち、欄の間で同じもの（候補の絞り方・探索の終わり方）
import type { SkillFilter } from '../optimalParty.ts';
import type { SearchEnd } from './search.ts';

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

/** 設定の「候補から除くニケ」と、スキルレベルの絞りの文（1 スロットの欄も、同じ文を出す） */
export function filterNoteTexts(notes: Omit<CandidateNotes, 'excluded'>): string[] {
  return [
    ...(notes.excludedByUser > 0 ? [`設定の「候補から除くニケ」のため除いたニケ: ${notes.excludedByUser} 人`] : []),
    ...(notes.skillFilter.kind === 'fixedSpec' ? ['スペック固定なので、スキルレベルでは絞っていません。'] : []),
    ...(notes.skillFilter.kind === 'noRoster' ? ['育成状況が無いので、スキルレベルでは絞っていません。'] : []),
    ...(notes.skillFilter.kind === 'filtered' && notes.skillFilter.untrained > 0
      ? [
          `スキルレベルの合計が ${notes.minSkillTotal} に届かないため除いたニケ: ${notes.skillFilter.untrained} 人（育成状況にいないニケを含む）`,
        ]
      : []),
  ];
}

/** 探索の結果に添える、候補の絞り方の文 */
export function candidateNoteTexts(notes: CandidateNotes): string[] {
  return [
    ...(notes.excluded > 0 ? [`スキル定義が無い・読めないため除いたニケ: ${notes.excluded} 人`] : []),
    ...filterNoteTexts(notes),
  ];
}

/** 探索が、止めた・上限に届いたために途中で終わったときの文。what: 結果の呼び名（「編成」「組」）。limit: 計算する編成の数の上限 */
export function endNoteTexts(end: SearchEnd, limit: number, what: string): string[] {
  if (end === 'stopped') return [`途中で止めたので、そこまでのいちばん良い${what}です。`];
  if (end === 'limit') {
    return [`計算した編成の数が上限（${limit} 通り）に届いたので、そこまでのいちばん良い${what}です。`];
  }
  return [];
}
