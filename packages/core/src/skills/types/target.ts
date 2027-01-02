// スキル定義の型（DSL の語彙）のうち、効果の対象（target）と、武器種・属性・クラス・分隊・機数などの絞り込みの欄。読み込みの検査は ../parse/target.ts。isCountedTarget は即時の効果・状態の型を読むので definition.ts
import type { NikkeClass } from '../../types.ts';

/**
 * 編成の枠の左右の味方（targetAdjacent）。true = 両隣（自分の左右の枠。plan/design-rouge.md 2.1 節）、
 * 'right' = 右隣（自分の次の枠だけ。plan/design-belorta-pw.md 2.1 節）
 */
export type TargetAdjacent = true | 'right';

/**
 * 効果の対象。burstUsers = 「直前にバーストスキルを使用した味方」（そのフルバーストを開いたチェーンでバーストを撃った枠）。
 * トリガーが fullBurstStart / fullBurstEnd のときだけ書ける（発火のたびに対象が変わる。skills/targets.ts）。
 * topAttack = 「最終攻撃力が最も高い味方 N 機」（発火のフレームの最終攻撃力の順位。自分も候補。sim/effects/ranking.ts）。
 * N は targetCount / targetCountRef。passive には書けない。heal の順位は、そのフレームに付く件を入れずに出す
 * （plan/design-heal-top-attack.md 2 節。sim/frame/firstPass.ts）。
 * lowestAttack = 「最終攻撃力が一番低い味方 N 機」（topAttack と同じ順位を低い順に読む。同値は枠の若い順。自分も候補。
 * timed にだけ書ける。plan/design-lowest-attack.md 2.1 節）。N は topAttack と同じ欄。
 * longestChargeTime = 「基本チャージ時間が一番長い味方 N 機」
 * （CharacterData.shot.chargeTime の長い順。同値は枠の若い順。編成で決まるので最上位の skills/composition.ts
 * で対象の枠を決める。plan/design-target-vocab.md 2.2 節）。N は topAttack と同じ欄。timed にだけ書ける。
 * lowestHpRatio = 「残りの HP の割合が最も低い味方 N 機」（回復の発火のフレームの HP の割合（枠の想定 TeamSlotInput.hpRatio を
 * 最大HP のみ▲・現在の HP▼ で下げ、量で追う回復で戻した割合。sim/effects/holders/hpViews.ts の selfHpRatioAt）の低い順。
 * 同値は枠の若い順（C-0567）。自分も候補。候補の枠は skills/composition.ts が決める。
 * plan/design-skill-stage8.md 1.1 節・plan/design-hp-ratio-readers.md 2.2 節）。N は topAttack と同じ欄。heal と、timed の healTaken にだけ書ける。
 * 定義を書くときの決まり: 被弾した味方が選ばれうることを assumes に書く。
 * lowestHp = 「残りの HP の値が最も低い味方 N 機」（回復の発火のフレームの HP の割合 × 最終最大HP の低い順。時点は lowestHpRatio と
 * 同じ。同値は枠の若い順・確かめていない）。topDefense = 「最終防御力が最も高い味方 N 機」（発火のフレームの最終防御力の高い順。
 * 同値は枠の若い順・確かめていない）。どちらも自分も候補で、N は topAttack と同じ欄。heal と、
 * lowestHp は timed の healTaken にだけ書ける（plan/design-heal-target-rank.md 2.2・2.3 節・plan/design-hp-heal-over-time.md 2.4 節）。
 * appliedCaster = 「〈状態〉のスキル発動者に」（そのフレームにきっかけの状態を付けた枠。plan/design-mint-prika.md 2.4 節）。
 * { applied } のきっかけの timed・付与にだけ書ける
 */
export type BuffTarget =
  | 'self'
  | 'allies'
  | 'burstUsers'
  | 'topAttack'
  | 'lowestAttack'
  | 'longestChargeTime'
  | 'lowestHpRatio'
  | 'lowestHp'
  | 'topDefense'
  | 'appliedCaster';
export const BUFF_TARGETS = [
  'self',
  'allies',
  'burstUsers',
  'topAttack',
  'lowestAttack',
  'longestChargeTime',
  'lowestHpRatio',
  'lowestHp',
  'topDefense',
  'appliedCaster',
] as const satisfies readonly BuffTarget[];

/**
 * heal（HP の順位の 2 つは timed の healTaken も）にだけ書ける対象（plan/design-heal-target-rank.md 2.2・2.3 節）。lowestHpRatio = 残りの HP の割合が最も低い味方、
 * lowestHp = 残りの HP の値が最も低い味方、topDefense = 最終防御力が最も高い味方。どれも発火のフレームの値で並べ、同値は枠の若い順
 */
export const HEAL_ONLY_TARGETS = ['lowestHpRatio', 'lowestHp', 'topDefense'] as const satisfies readonly BuffTarget[];
export type HealOnlyTarget = (typeof HEAL_ONLY_TARGETS)[number];
export function isHealOnlyTarget(target: string): target is HealOnlyTarget {
  return (HEAL_ONLY_TARGETS as readonly string[]).includes(target);
}

/** 発火のフレームの最終攻撃力の順位で対象を決めるか（topAttack・lowestAttack。sim/effects/ranking.ts） */
export function isAttackRanked(target: string): target is 'topAttack' | 'lowestAttack' {
  return target === 'topAttack' || target === 'lowestAttack';
}

/**
 * 「自分を除く」（plan/design-target-vocab.md 2.1 節）。topAttack の順位から発動者の枠を外す。
 * always = 外したまま、unlessShort = 外して N に足りなければ自分を足す（「対象が足りない場合、自分も対象となる」）
 */
export type ExcludeSelf = 'always' | 'unlessShort';
export const EXCLUDE_SELF = ['always', 'unlessShort'] as const satisfies readonly ExcludeSelf[];

/**
 * 順位の対象（topAttack・lowestAttack）の同値の向き（plan/design-rank-tie-break.md 2.1 節）。lastSlot = 同値は枠の遅い順。
 * 書かなければ枠の若い順。向きは効果ごとに違うので、録画で確かめた効果にだけ書く
 */
export type RankTie = 'lastSlot';
export const RANK_TIES = ['lastSlot'] as const satisfies readonly RankTie[];

/** 防御力の比べの対象の絞り込み。lowerThanSelf = 自分と、自分より最終防御力が低い味方 */
export type TargetDefense = 'lowerThanSelf';
export const TARGET_DEFENSES = ['lowerThanSelf'] as const satisfies readonly TargetDefense[];

/**
 * 「同じ部隊の味方全体に」。same = 対象の枠のキャラの CharacterData.squad が発動者と同じ枠だけ
 * （発動者自身も入る）。target が allies のときだけ書ける。編成で決まるので最上位の skills/composition.ts で対象の枠を決める
 */
/** 「〈クラス〉型の味方」の絞り込みに書けるクラス（plan/design-skill-stage9.md 1.1 節） */
export const NIKKE_CLASSES = ['Attacker', 'Defender', 'Supporter'] as const satisfies readonly NikkeClass[];

export type TargetSquad = 'same';
export const TARGET_SQUADS = ['same'] as const satisfies readonly TargetSquad[];

/**
 * 編成の列（plan/design-rouge.md 2.2 節）。編成の枠の 1・3・5 枠目（添字 0・2・4）が前列、2・4 枠目（添字 1・3）が後列
 * （ゲーム内の用語のツールチップ「両隣・後列」）
 */
export type FormationRow = 'front' | 'back';
export const FORMATION_ROWS = ['front', 'back'] as const satisfies readonly FormationRow[];

/** 枠の添字（0 始まり）の列 */
export function formationRowOf(slotIndex: number): FormationRow {
  return slotIndex % 2 === 1 ? 'back' : 'front';
}

/**
 * 編成で決まる対象（targetSquad・longestChargeTime）の、最上位で決めた枠（skills/composition.ts の
 * applyComposition が書く。JSON には書かない）。有れば、対象はこの枠だけに絞られる
 */
export type FixedTargetFields = {
  fixedTargets?: readonly number[];
  /**
   * targetState が時間で変わる状態（どの枠でも静的でなく、編成のどれかの定義が時間で変わる付与で付ける）なら true（timed だけ。
   * plan/design-rei-tentative.md 2.2 節）。fixedTargets は状態で絞らない候補の枠で、発火のフレームにその状態の件を持つ枠に絞る
   * （skills/targets.ts の FireContext の stateHolders）
   */
  targetStateHeld?: true;
};

/**
 * N 機を選ぶ対象の N。isCountedTarget の対象ではちょうど片方。timed の allies には省略可で、書けば「〈絞り込み〉の味方 N 機」
 * （武器種・コード・クラスの絞り込みに合う枠（自分も候補）から N 機。候補が N 機以下なら全員（C-1568）。多いときは、実機は発ごとに
 * 選び直す（C-1579）が、枠の若い順の N 機に決め打ちで付け、sim の枠の注記を出す）。部隊・特定のキャラ・〈状態〉・両隣・
 * 基本バースト段階・一番左側・自分を除く・最終防御力の比べとは組まない。plan/design-kiri.md 2 節・6.1 節）
 */
export type TargetCountFields = {
  /** N の即値 */
  targetCount?: number;
  /** N の description_value_NN */
  targetCountRef?: number;
};
