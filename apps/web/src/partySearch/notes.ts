// 最適編成計算の探索が覚える、候補の絞り方（buildStore.ts の PartyBuildNotes の一部）
import type { SkillFilter } from '../optimalParty.ts';

/** 候補の絞り方（探索を始めた時のもの） */
export type CandidateNotes = {
  /** スキル定義が無い・読めないため除いた候補の数 */
  excluded: number;
  /** 設定の「候補から除くニケ」のために除いた人数 */
  excludedByUser: number;
  skillFilter: SkillFilter;
  /** 絞ったときのスキルレベルの合計の下限 */
  minSkillTotal: number;
};
