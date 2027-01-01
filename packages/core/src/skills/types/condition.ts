// スキル定義の型（DSL の語彙）のうち、条件（condition・while・withCharacter・burstStepMix・squad）と、その判定。読み込みの検査は ../parse/condition.ts
import type { CounterId } from '../counters.ts';
import type { NamedStateId } from '../states.ts';
import type { BuffStat } from './stat.ts';

/**
 * バースト段階の構成の条件（plan/design-anis-star-s1.md 2.1 節）。
 * 自分を除く編成の枠（空枠を除く）に、基本バースト段階（CharacterData.burstStep）が otherBurstStep のキャラが 1 体以上いる
 * （present: true）/ 1 体もいない（false）ときだけ効果を持つ。編成で決まる静的な条件で、満たさない効果は最上位で外す
 * （skills/composition.ts）。AllStep は段階 1〜3 のどれにも数えない（同 5 節の論点 1）
 */
export type BurstStepMixCondition = { otherBurstStep: BasicBurstStep; present: boolean };
export type BasicBurstStep = 'Step1' | 'Step2' | 'Step3';
export const BASIC_BURST_STEPS = ['Step1', 'Step2', 'Step3'] as const satisfies readonly BasicBurstStep[];

/**
 * 同じ部隊の味方の条件（plan/design-ram-s1.md 2.1 節）。自分を除く編成の枠（空枠を除く）に、ゲーム内の部隊
 * （CharacterData.squad）が自分と同じキャラが 1 体以上いる（present: true）/ 1 体もいない（false）ときだけ効果を持つ。
 * バースト段階の構成の条件と同じく、編成で決まる静的な条件で、満たさない効果は最上位で外す（skills/composition.ts）
 */
export type SquadCondition = { present: boolean };

/**
 * 編成に特定のキャラがいる条件（plan/design-true-damage-element.md 3.3 節）。自分を除く編成の枠（空枠を除く）に、
 * resourceId が rid のキャラが 1 体以上いる（present: true）/ いない（false）ときだけ効果を持つ。squad と同じく編成で決まる静的な条件
 */
export type WithCharacterCondition = { rid: number; present: boolean };

/**
 * 状態の間だけ効く常時の効果の条件（plan/design-skill-stage9.md 1.3 節）。中身は条件の selfState と同じ形
 * （stacks は 'full' か N、stacksRef も書ける）で、present: false は書けない。静的な状態（staticStatesOf）は読めない（timed などの
 * 条件 selfState で読む。plan/design-guilty-mighty-bunny.md 0.1 節）
 */
export type WhileCondition =
  | { selfState: SelfStateCondition }
  // 自分のカウンタが atLeast 以上の間（前のフレームの終わりの値。below は使い手がいない。plan/design-skill-stage11.md 2.4 節）。
  // 段階の効果は閾値ごとに 1 つの passive で書く（別々に付くので、高い段階では下位の効果も乗る。plan/design-skill-stage16.md 2.1 節）
  | { selfCounter: { counter: CounterId; atLeast: number } };

/**
 * 発火の条件。timed・付与・damage で 1 つの型（plan/design-named-state.md 10 節の論点 8）。
 * キーは 1 つ以上で、すべてを満たすときだけ発火する（AND）。どの効果がどのキーを受けるかは効果の種類ごと（CONDITION_KEYS_OF）。
 * selfBuffed = 自分がその stat の増加状態なら（timed・付与）。
 * inFullBurst = 発火の瞬間がフルバーストタイムの中なら（plan/design-true-damage-element.md 3.4 節。
 * 1 パス目で窓を追う stat には、攻撃力のほかは書けない。damage にも書ける。窓 [start, end) の中）。
 * enemyState = 敵（1 体の前提）にその状態が付いているなら（damage。付いている区間は
 * 同じ状態の dot の最初の発火から最後の tick まで。編成のどの枠の dot でもよい）。
 * timed・付与にも書け、敵に付く状態の付与（エレグのブームインストール）の窓も見る（damage も同じ。そのフレームに付いた件も入れる。
 * plan/design-elegg-s3.md 3.2 節）。{ state, present: false } は「敵が〈状態〉でなければ」（plan/design-phantom.md 2.1 節。同じフレームの見え方は
 * 付いている形と同じ）。
 * selfState = 自分（効果を出した枠）にその状態が付いているか（plan/design-skill-stage1.md 1.1 節。timed・付与・damage）。
 * usedBurst = 直前に自分がバーストスキルを使用していれば（同 1.5 節。timed・付与・解除・damage（plan/design-cinderella-cw.md 2.4 節。C-1252）。フルバーストの開始・終了のきっかけだけ。
 * 発火の文脈の burstUsers に自分がいるか。件を見ないので、これだけの条件は効果の段を上げない）。
 * false = 使用していなければ（burstUsers に自分がいない。plan/design-diesel-ws.md 2.2 節）。フルバーストの開始・終了の出来事の
 * 回数のきっかけ（{ count: 'fullBurstStart' | 'fullBurstEnd' }）にも書ける。
 * selfHp = 自分の HP の割合が閾値以上なら（plan/design-skill-stage6.md 1.4 節。passive だけ。HP の割合は枠の想定で
 * 戦闘中一定なので、編成の段で決まる）。閾値以下なら（atMost の形。timed だけ。発火のフレームの
 * HP の割合で見る。件の一覧が発火の文脈の条件と同じ所で見る。plan/design-scarlet.md 2.2 節）。damage にも以上・以下の形を書ける
 * （発火のフレームの HP の割合を 2 パス目の sim/frame/plan.ts が見る。編成の段では決めない。plan/design-soline.md 2.1 節・
 * plan/design-guillotine.md 2.2 節）。
 * burstStep = この発動を撃った段階が N なら（plan/design-red-hood.md 2.1 節。『バーストⅠで使用時』など）。burstUse の
 * きっかけの timed・付与・cooldownReduction・weaponChange にだけ書ける。発火の文脈（このフレームの自分の発動の段階）だけで決まるので、
 * usedBurst と同じく件を見ず、効果の段を上げない。書けるのは burstStep が AllStep のキャラの定義だけ（definitions.test.ts）
 * inEffectiveRange = 発火のフレームの自分の着地点が、適正最小射程距離▲（minEffectiveRange）・適正最大射程距離▲
 * （maxEffectiveRange）で動かした適正射程距離の中なら（plan/design-agent-bunny.md 2.2 節・plan/design-leona.md 2.1 節。距離ボーナスが乗る着地点と同じ判定。timed だけ）。条件が手入力の枠は、
 * 手入力の距離ボーナスの有無で決める
 */
export type EffectCondition = {
  /** stat だけなら「自分が〈stat〉増加状態なら」、{ stat, present: false } なら「でなければ」（plan/design-bready.md 2.2 節） */
  selfBuffed?: BuffStat | { stat: BuffStat; present: false };
  /**
   * true = 発火の瞬間がフルバーストタイムの中なら。false = フルバーストタイムの
   * 外なら（counterChange・removeState・stat のある timed。plan/design-skill-stage12.md 2.2 節・plan/design-velvet.md 2.1 節）
   */
  inFullBurst?: boolean;
  enemyState?: NamedStateId | { state: NamedStateId; present: false } | EnemySameFiring;
  selfState?: SelfStateCondition;
  usedBurst?: boolean;
  selfHp?: SelfHpCondition;
  selfCounter?: SelfCounterCondition;
  burstStep?: BasicBurstStep;
  inEffectiveRange?: true;
};

/**
 * 自分のカウンタの値の条件（plan/design-skill-stage10.md 2.3 節）。atLeast = 「N 以上（N の場合）なら」、below =
 * 「N 未満なら」（ちょうど片方）。発火のフレームの前のフレームの終わりの値を見る（同じフレームの増減は見ない。sim/effects/holders.ts）
 */
export type SelfCounterCondition = { counter: CounterId; atLeast?: number; below?: number };

/**
 * 自分の HP の割合の条件（plan/design-skill-stage6.md 1.4 節）。atLeastRef = 「自分の HP が X% 以上なら」の X の
 * description_value の番号（値は % 表記）。「以下」「未満」「最大の時のみ」は使い手を定義する時に足す。
 * atLeast = 説明文に即値で書かれた X（% 表記。ミルクの基礎版の S2 の
 * 「自分の HP が 80% 以上の時のみ」。plan/design-skill-stage15.md 2.1 節）。atLeastRef とちょうど 1 つ。
 * atMostRef・atMost = 「自分の HP が X% 以下の場合」（timed だけ。発火のフレームの HP の割合
 * （sim/effects/holders/hpViews.ts の selfHpRatioAt）で見る。付いた後は維持の終わりまで続く。編成の段では決めない。1 パス目で窓を追う stat には
 * 書けない。plan/design-scarlet.md 2.2 節）。
 * passive は atLeast の形だけ、timed は atMost の形だけ書ける。
 * damage は両方の形を書ける（「自分の HP が最大の場合」は atLeast 100。発火のフレームで見る。plan/design-soline.md 2.1 節・
 * plan/design-guillotine.md 2.2 節）。
 * 定義を書くときの決まり: HP は被弾で減りうるので、この条件を assumes で満たすとみなさない（plan/design-skill-catalog.md の論点 12）
 */
export type SelfHpCondition =
  | { atLeastRef: number; atLeast?: never; atMostRef?: never; atMost?: never }
  | { atLeast: number; atLeastRef?: never; atMostRef?: never; atMost?: never }
  | { atMostRef: number; atMost?: never; atLeastRef?: never; atLeast?: never }
  | { atMost: number; atMostRef?: never; atLeastRef?: never; atLeast?: never };

/** 「以下」の形（発火のフレームの HP の割合で見る）か */
export function isSelfHpAtMost(hp: SelfHpCondition): boolean {
  return hp.atMostRef !== undefined || hp.atMost !== undefined;
}

/**
 * 解いた selfHp（atLeast・atMost。% 表記。plan/design-soline.md 2.1 節）を、HP の割合 ratio が満たすか（境は 1e-9 を許す）。
 * 発火のフレームで見る条件（timed の以下の形・damage の両方の形）が読む。解いていない形（atLeastRef・atMostRef）は投げる
 */
export function selfHpHolds(hp: SelfHpCondition, ratio: number): boolean {
  if (hp.atLeast !== undefined) return ratio >= hp.atLeast / 100 - 1e-9;
  if (hp.atMost !== undefined) return ratio <= hp.atMost / 100 + 1e-9;
  throw new RangeError(`selfHp ${JSON.stringify(hp)} is not resolved`);
}

/** selfHp の「以上」の閾値（割合。説明文の % ÷ 100）。valueOf は description_value_NN の値（スキル Lv の値） */
export function selfHpThreshold(hp: SelfHpCondition, valueOf: (ref: number) => number): number {
  return (hp.atLeast ?? valueOf(hp.atLeastRef!)) / 100;
}

/**
 * 条件が、件を見る鍵（selfBuffed・inFullBurst・selfState・enemyState）を持つか（plan/design-skill-stage1.md 1.5 節）。
 * 持たない条件（usedBurst だけ）は発火の文脈だけで決まるので、効果の段を上げない（sim/effects/holders.ts）
 */
export function conditionReadsItems(condition: EffectCondition | undefined): boolean {
  if (condition === undefined) return false;
  // passive の selfHp は編成の段で決まる（件を見ない）。timed の selfHp（以下）は最大HP の件の列を読むが、発火のフレームより
  // 前に始まった件だけなので段を上げない（sim/effects/holders/conditions.ts の fireContextHolds）
  // burstStep も発火の文脈だけで決まる
  return Object.keys(condition).some((key) => key !== 'usedBurst' && key !== 'selfHp' && key !== 'burstStep');
}

/**
 * 自分の状態の条件（plan/design-skill-stage1.md 1.1 節）。present: true は「自分が〈状態〉なら」、false は
 * 「自分が〈状態〉でなければ」。件の出どころは問わない。JSON は "selfState": "<id>"（付いていれば）か
 * { "state": "<id>", "present": false }。静的な状態を見るものは編成の段（skills/composition.ts の resolveSelfState）で決まり、
 * 時間で変わる状態は timed・付与なら段 1.5（sim/effects/holders.ts）、damage なら sim/frame/plan.ts で件を見る。
 * stacks は「〈名前〉N スタック以上なら」（N）と「フルスタック状態なら」（'full'。plan/design-skill-stage3.md 1.4 節）。
 * そのフレームのその状態の件のスタックの段の最大を見る（静的な状態は 1 段）。stacksRef は N の description_value_NN（解決で stacks に
 * する）。present は true（「でなければ」とは組み合わせない）
 */
export type SelfStateCondition = {
  state: NamedStateId;
  present: boolean;
  stacks?: 'full' | number;
  stacksRef?: number;
  /**
   * 「N スタック未満なら」（上の端。plan/design-maxwell-om.md 2.2 節）。stacks（以上）と組めば「ちょうど N 段階」、
   * これだけなら状態が無い 0 段も入る。stacks: 'full'・stacksRef とは組まない。while には書けない
   */
  stacksBelow?: number;
  /**
   * 「下位効果のスタック適用」の段階（plan/design-quency-eq.md 2 節の論点 3）。同じ発火で、同じスロットの
   * 前に書いた同じきっかけの付与が付ける分も数えてスタックを見る（下の段階が満ちた発火で上の段階も付く）。状態の付与の、スタックの
   * 条件に書ける。timed には、スタック数の無い形（付いていれば）で書け、同じ発で付いた状態も見る（プリムの宝物版 S2「自分が起きた状態なら」。
   * plan/design-frima.md 2 節）。timed のきっかけは射撃の回数だけで、見る状態を同じ回数の種類のきっかけで自分に付ける付与が同じ定義に要る。
   * どちらも、次のフレームに効いている件を見る（parse/crossChecks.ts の validateSameFiring）
   */
  sameFiring?: true;
};

/** スタック数を見る自分の状態の条件か（stacks・stacksRef・stacksBelow を持つ） */
export function isStacksCondition(self: SelfStateCondition | undefined): boolean {
  return (
    self !== undefined && (self.stacks !== undefined || self.stacksRef !== undefined || self.stacksBelow !== undefined)
  );
}

/** 条件のキー */
export type ConditionKey = keyof EffectCondition;

/**
 * 条件 enemyState の「同じ発の付与の後に、敵が〈状態〉なら」（plan/design-phantom.md 2.6 節）。selfState の sameFiring と同じく、
 * 次のフレームに効いている敵の件を見る（同じ発で付いた件が入り、同じ発で外れる件も次のフレームまでは入る）。射撃の回数のきっかけの timed だけ
 */
export type EnemySameFiring = { state: NamedStateId; present: true; sameFiring: true };

/** 条件 enemyState の状態と、付いていることを求めるか（present。「でなければ」は false）と sameFiring */
export type EnemyStateCheck = { state: NamedStateId; present: boolean; sameFiring?: true };

/** 条件 enemyState を EnemyStateCheck の形にする。無ければ undefined */
export function enemyStateOf(condition: EffectCondition | undefined): EnemyStateCheck | undefined {
  const c = condition?.enemyState;
  if (c === undefined) return undefined;
  return typeof c === 'string' ? { state: c, present: true } : c;
}

/**
 * 条件 enemyState がフレーム frame に成り立つか（無ければ成り立つ）。at は敵がその状態を持つか。sameFiring は次のフレームの件を見る
 * （plan/design-phantom.md 2.6 節）
 */
export function enemyStateHolds(
  check: EnemyStateCheck | undefined,
  frame: number,
  at: (state: NamedStateId, frame: number) => boolean,
): boolean {
  if (check === undefined) return true;
  return at(check.state, check.sameFiring === true ? frame + 1 : frame) === check.present;
}

/** 条件 selfBuffed の stat と、増加状態を求めるか（present。「でなければ」は false）。無ければ undefined */
export function selfBuffedOf(condition: EffectCondition | undefined): { stat: BuffStat; present: boolean } | undefined {
  const c = condition?.selfBuffed;
  if (c === undefined) return undefined;
  return typeof c === 'string' ? { stat: c, present: true } : c;
}
