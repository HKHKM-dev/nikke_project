// スキル定義の型（DSL の語彙）のうち、状態の付与・解除・取り消し・延長、スタックとカウンタの増減。読み込みの検査は ../parse/state.ts
import type { Element, LocalizedText, NikkeClass, WeaponType } from '../../types.ts';
import type { CounterId } from '../counters.ts';
import type { NamedStateId } from '../states.ts';
import type { EffectCondition } from './condition.ts';
import type { ClaimRefs } from './notes.ts';
import type { BuffStat } from './stat.ts';
import type { FixedTargetFields, TargetCountFields } from './target.ts';
import type { GrantDurationUntil, TimedEffect } from './timed.ts';
import type { CounterFullTrigger, EffectTrigger, EndedTrigger } from './trigger.ts';

/**
 * 状態の中身の 1 項目（plan/design-named-state.md 5.3 節）。状態の窓の間だけ持ち主に効く stat の▲▼。
 * 欄の意味は timed の値の欄と同じ。ref は付与のあるスロットの説明文の値（そのスロットの Lv で解く）。項目に kind が無ければ
 * stat の▲▼と読む（ほかの種類は後の拡張で kind を持つ項目として足す。同 8.4 節）。
 * 「〈状態〉の最大スタック数 N▲」の項目（maxStacksUp）も持てる（plan/design-skill-stage14.md 2.7 節。論点 5）
 */
export type StateContentItem = StatContentItem | MaxStacksUpContentItem | SkillCooldownDownContentItem;

/** stat の▲▼の中身の項目 */
export type StatContentItem = Pick<TimedEffect, 'stat' | 'ref' | 'value' | 'scaling' | 'decrease'> & {
  /** 「（同一効果は重複不可）」。ほかのスキルの最大装弾数▼が付いている間は働かない。maxAmmo の▼だけに書ける（C-1746） */
  noOverlap?: true;
} & ClaimRefs;

/**
 * 「〈状態〉の最大スタック数 N▲」（セブンスドワーフ・フルアクティブの効果 3「オートファイア準備 最大装填数
 * 10▲・持続」。plan/design-skill-stage14.md 2.7 節。論点 5）。持ち主の state の上限（同じ定義のその状態の付与の
 * maxStacks）に、この中身の状態の
 * 件が付いている間だけ N を足す（中身の状態のスタック数によらず 1 回。sim/effects/holders.ts）。上限は state の始まり（付与の発火）ごとに、その
 * フレームの値で見る。上限が戻っても、付いている段は切らない。amountRef は付与のあるスロットの説明文の値（整数）
 */
export type MaxStacksUpContentItem = { maxStacksUp: { state: NamedStateId; amountRef: number } } & ClaimRefs;

/**
 * 「スキル N クールタイム X%▼」の維持の付いた形（T4。plan/design-arcana-magician.md 2.1 節）。持ち主の slot の、
 * クールタイムの印（TimerTrigger の cooldown）のある周期を、状態の窓の間だけ 元の周期 × (1 − X / 100) 秒にする。付いたフレームで次の
 * 発動をそこから縮めた周期に早め（もっと早い予定ならそのまま）、窓の中の発動の次は縮めた周期、外の発動の次は元の周期（ドロシーの発現の
 * elapsed と同じ規則。sim/effects/triggerFrames.ts の cooldownTimer）。percentRef は付与のあるスロットの説明文の値（%）。1 パス目
 * （sim/frame/firstPass.ts）が発火を追って記録する。C-1055（アルカナの S1）
 */
export type SkillCooldownDownContentItem = {
  skillCooldownDown: { slot: 'skill1' | 'skill2'; percentRef: number };
} & ClaimRefs;

/** 中身の項目が stat の▲▼か（maxStacksUp でない） */
export function isStatContent(item: StateContentItem): item is StatContentItem {
  return !isMaxStacksUpContent(item) && !isSkillCooldownDownContent(item);
}

/**
 * 中身の項目の stat の名前（最大スタック数▲の項目は 'maxStacksUp'、スキルのクールタイム▼の項目は
 * 'skillCooldownDown'。最小構成の検査の形・一覧の表示）
 */
export function contentStatOf(item: StateContentItem): BuffStat | 'maxStacksUp' | 'skillCooldownDown' {
  if (isMaxStacksUpContent(item)) return 'maxStacksUp';
  if (isSkillCooldownDownContent(item)) return 'skillCooldownDown';
  return item.stat;
}

/** 中身の項目が最大スタック数▲か */
export function isMaxStacksUpContent(item: StateContentItem): item is MaxStacksUpContentItem {
  return 'maxStacksUp' in item;
}

/** 中身の項目がスキルのクールタイム▼か */
export function isSkillCooldownDownContent(item: StateContentItem): item is SkillCooldownDownContentItem {
  return 'skillCooldownDown' in item;
}

/** 中身の項目のうち stat の▲▼だけ（並びは保つ） */
export function statContentsOf(contents: readonly StateContentItem[] | undefined): StatContentItem[] {
  return (contents ?? []).filter(isStatContent);
}

/**
 * 状態の付与（名前 state のある timed。plan/design-named-state.md 5.2 節）。名前の無い timed から値の欄（stat・ref・scaling・decrease）を除き、目録の id（state）を
 * 足したもの。窓の作り方は timed と同じ（発火・対象・維持・上書き延長・スタック・条件・段）。同じ定義の同じ状態の付与は 1 つの状態
 * （発火をまとめて和集合・スタックの段にする）で、中身（contents）を持てるのはそのうち 1 つ、維持とスタックの上限は同じ（スタックしない
 * 状態の秒の維持は、付与ごとに値が違ってよい。窓は始まりごとの維持の和集合。plan/design-rosanna.md 2 節）。
 * 書けないのは name・amplifies と、トリガーの確率のきっかけ。{ applied } は書ける（自分の状態は見ない。連鎖させない）。
 * 付ける状態そのものを条件 selfState で見るのは present: false だけ（付いている間の再発火を止める。plan/design-skill-stage16.md 2.2 節）。
 * 静的な状態（staticStatesOf）の付与は編成の段で持ち主が決まり、中身は常時パッシブとして解く。維持 0 秒の付与は、
 * 名前の付いた即時効果の付いた記録だけを作る（中身・スタック・解除不可は書けない。plan/design-skill-stage4.md 1.2 節）
 */
export type StateGrantEffect = Omit<
  TimedEffect,
  'kind' | 'state' | 'contents' | 'stat' | 'ref' | 'scaling' | 'decrease' | 'amplifies' | 'durationUntil'
> & {
  kind: 'timed';
  /**
   * timed と同じ維持の終わりの出来事と、カウンタが 0 になった時（CounterEmptyUntil）・HP が X% 以下の時（SelfHpAtMostUntil）・
   * ほかの状態が終わった時（StateEndUntil）
   */
  durationUntil?: GrantDurationUntil;
  /**
   * 目録の id（持ち主が味方の状態。enemy なら敵の状態）。定義を書くときの決まり: 目録に無い状態は skills/states.ts に id を足す。
   * ほかから参照されない名前も付与で書く（plan/design-skill-catalog.md の論点 4）
   */
  state: NamedStateId;
  /**
   * JSON の target: "enemy"（敵に付く状態の付与。
   * 敵は 1 体の前提。plan/design-elegg.md 8.2 節。plan/design-named-state.md 8.3 節）。
   * 状態の件の列の持ち主は敵（sim/effects/holders/types.ts の ENEMY）。中身は敵が持つ stat（isEnemyHeldStat）だけで、
   * 敵の件の timed と同じく味方全体の区間の値に写すので、target は "allies" に読み替えて持つ。条件は selfState と enemyState だけ
   * （plan/design-asuka-wille.md 2.4 節）
   */
  enemy?: true;
  /** 状態の間だけ持ち主に効く中身（同 5.3 節） */
  contents?: StateContentItem[];
  /**
   * 説明文の「解除不可」（plan/design-skill-stage1.md 1.3 節）。効果解除と、後から付く発動不可で外れない。
   * 持続の長さは変えない。読むのは解除（後の語彙）・効果解除（後の語彙）と、画面の状態の表示
   */
  undispellable?: true;
  /**
   * 1 回の発火で付けるスタックの数を、発火のフレームの前のフレームの終わりの自分の
   * カウンタの値にする（0 なら付けない。plan/design-skill-stage10.md 2.1 節）。
   * 超火力チャージ（ネオン：ビジョン・アイの S2）は、火力ゲージの値をスタック数にして付く（V-0503）。
   * maxStacks（即値）がカウンタの上限以上であること。
   * { state } は、発火のフレームの自分のその状態のスタック数（段 1 の件。条件 selfState が見るものと
   * 同じ）。その場しのぎの奇跡（トーブの宝物版のバースト）は、応急改造のスタック数で付き、後で応急改造が減っても維持の間は変わらない
   * （V-0523）。maxStacks（即値）を書く。
   * { allies: { hpAtLeastRef } } は、発火のフレームに HP の割合（sim/effects/holders/hpViews.ts の selfHpRatioAt）が値の % 以上の
   * 味方の枠（自分を含む）の数（「HP が X% 以上の味方ニケ数に応じて」。plan/design-bready-santa-stollen.md 2.1 節）。上限を超える分は付かない
   */
  stacksFrom?: StacksFrom;
  /**
   * 1 回の発火で付けるスタックの数の description_value_NN（整数。
   * 上限以下。plan/design-skill-stage14.md 2.7 節。論点 6）。セブンスドワーフ・フルアクティブの使用回数
   * （値 05 = 2 回）は、バースト使用時に 2 スタックで付き、使うたびに stackChange の減少で 1 つずつ減る。
   * maxStacks か maxStacksRef と組み、stacksFrom とは組み合わせない
   */
  stacksPerFireRef?: number;
  /**
   * 徹甲炸裂弾の▲の付く時刻（plan/design-explosive-round-lead.md 3 節。C-0816）: 回数のきっかけ { count: "weaponChangeShot" } の付与で、
   * 件をきっかけの発のフレームの leadFrames 前から始める（1 以上の整数。書かなければ次のフレームから）。付けた枠（出どころ）の値の小片
   * だけは、いままでどおり発の次のフレームから効かせ、きっかけの発自身には乗らない（C-0312）。1 パス目で状態を見るもの（条件
   * enemyState など）にも件の始まりから見える（1 パス目を回し直す。同 5 節の sim/frame/firstPass.ts の runFirstPass）。条件・stacksFrom・
   * 順位の対象とは組み合わせない（発のフレームで判定するもの。同 5.3 節）
   */
  leadFrames?: number;
  /**
   * スタックの維持の数え方を、この状態だけ 'each'（スタックごとに独立の維持。sim/effects/stacks.ts。plan/design-mast.md 2.1 節）に
   * する。省略はいまの既定（STACK_REFRESH）。maxStacks か maxStacksRef と組み、stackChange の減少と最大スタック数▲の中身とは組まない。
   * 撮影で数え方を見分ける予測の仮説（addEffects の replace）に使う
   */
  stackRefresh?: 'each';
  /**
   * 説明文の「スタック量増減効果無効」（plan/design-nayuta.md 2.5 節。論点 1）。この状態のスタック量を変える効果（stackChange の
   * 増加・減少）が効かない。stackChange は同じ定義の付与にしか書けないので、同じ定義の stackChange を読み込みで弾く（validateStackChanges）。
   * 付与そのもの（発火ごとに付くスタック）と上限の▲（中身の maxStacksUp）は増減に数えない。maxStacks か maxStacksRef と組み、同じ状態の付与で揃える
   */
  stackImmutable?: true;
  /**
   * 使用武器の変更の state から読み込みが作った付与の印（plan/design-nayuta.md 2.5 節）。JSON には書けない（読み込みで決まる欄。
   * JSON に戻すときは付与ごと外す）
   */
  weaponChangeOf?: true;
};

/** 付与のスタックの数の出どころ（カウンタの値か、自分の状態のスタック数か、HP の割合が閾値以上の味方の数） */
export type StacksFrom = { counter: CounterId } | { state: NamedStateId } | { allies: { hpAtLeastRef: number } };

/**
 * 「〈名前〉解除」（Removes。plan/design-skill-stage1.md 1.2 節）。発火のフレーム f に、持ち主（自分）のその状態の件
 * （出どころは問わない。スタックはすべて）を f + 1 で閉じる（f の判定には付いている）。解除不可の件（付与の undispellable）は
 * 閉じない。同じフレーム f に同じ状態が付いた件の列は閉じない（付与が勝つ）。段は、条件なし（と usedBurst だけ）は 1、件を見る
 * 条件つきは 1.5。消去（Cancels。解除不可の件も閉じる）は別の種類（cancelState）。
 * きっかけに「〈名前〉のフルスタック状態の時」（{ fullStack }）も書け、そのときは消費と同じく同じフレームに付いた件も閉じる
 * （plan/design-phantom.md 2.3 節。V-0839）。{ applied } は target が self か allies のときだけで、条件は selfState だけ
 * （plan/design-shiratsuru-proof-clear.md 2.1 節）
 */
export type RemoveStateEffect = {
  kind: 'removeState';
  /** 目録の id（持ち主が味方の状態。target が enemy なら持ち主が敵の状態） */
  state: NamedStateId;
  trigger: EffectTrigger;
  /**
   * self は自分の状態。allies は味方全体（敵を除くどの枠）の状態（plan/design-k.md 2.1 節）: その状態の件の列（出どころは問わない）を
   * 自分と同じく f + 1 で閉じる。enemy は敵の状態（plan/design-phantom.md 2.3 節）: 同じ定義の付与で敵に付ける状態の、敵の件の列
   * （出どころは問わない）を同じく f + 1 で閉じる。どれも解除不可の件は閉じない
   */
  target: 'self' | 'allies' | 'enemy';
  condition?: EffectCondition;
  assumes?: LocalizedText;
};

/**
 * 「デバフ効果解除 N 個」（plan/design-debuff-removal.md 2.2 節）。効くフレーム（発火のフレーム。delayFrames があればその後）に、
 * そのフレームまでに付いた状態から、対象の味方ごとに、デバフ（skills/buffType.ts の isRemovableDebuff）を count 個、スタックごと外す
 * （解除不可の件は外さない）。target は味方全体（allies）か、デバフのかかった味方からランダムに N 機（debuffedRandom。N は
 * targetCount / targetCountRef。デバフのかかった味方が N 機以下なら全員。より多いときは選び方を確かめていないので、枠の若い順）。デバフが
 * count 個より多く付いた味方では、先に付いた順（ゲーム内の用語の説明。同じ時に付いたものどうしの順は確かめていない）。決め打ちで選んだ時は sim の枠の注記を出す。
 * 1 個は、状態 1 つか、名前の無い効果（timed）1 つ（plan/design-debuff-removal-timed.md 2.1 節）
 */
export type RemoveDebuffEffect = TargetCountFields & {
  kind: 'removeDebuff';
  trigger: EffectTrigger;
  target: 'allies' | 'debuffedRandom';
  /** 外す個数（説明文の「N 個」） */
  count: number;
  /** 時間の周期のきっかけの発動から外すまでのフレーム（coverHeal の delayFrames と同じ） */
  delayFrames?: number;
  /**
   * 「デバフ効果免疫 N 個」（plan/design-ade.md 9 節。C-1638・C-1639）。効くフレームに、対象の味方ごとに、付いているデバフを
   * count 個まで外し、外さなかった分を免疫として持つ（持てるのは count 個まで）。免疫は、その味方への次のデバフの付与を
   * 1 回ずつ防ぐ（付与の件を足さない）。デバフは解除と同じ（skills/buffType.ts の isRemovableDebuff）。target は allies だけ。
   * 免疫が付くフレームちょうどに付いたデバフも外す（枠の左右によらない。C-1833）。扱わないもの: スタック量の増加（stackChange）は
   * 防がない。確率のきっかけの付与も防がず、免疫も減らさない（付与を登録せずに機会を貯めるため。相手になる効果はまだ無い）
   */
  immunity?: true;
  /** 使わなかった免疫が切れるまでの秒（immunity だけ。無ければ持続） */
  durationRef?: number;
  assumes?: LocalizedText;
};

/**
 * 「〈名前〉消去」（Cancels。plan/design-skill-stage13.md 2.5 節）。発火のフレーム f の効果の判定（同じ発動の dot の
 * stacksFrom が写す数）の後に、敵に付いたその持続ダメージ（同じ定義の dot の state。解除不可も）を閉じる。f より後の tick は出ず、次に付けた時は
 * 1 スタックから。分類の設計書の論点 8 の「消去」（解除とは別）
 */
export type CancelStateEffect = {
  kind: 'cancelState';
  /** 目録の id（持ち主が敵の状態。同じ定義の dot の state。target が self なら持ち主が味方の状態） */
  state: NamedStateId;
  trigger: EffectTrigger;
  /**
   * self は自分の状態の消去（plan/design-mint-prika.md 2.1 節）。解除（removeState）と同じく発火のフレーム f に、持ち主（自分）の
   * その状態の件（出どころは問わない）を f + 1 で閉じ、解除不可の件も閉じる
   */
  target: 'enemy' | 'self';
  /** self の発火の条件（解除と同じ鍵） */
  condition?: EffectCondition;
  /**
   * 敵の状態の消去の、発火から消すまでのフレーム（1 以上の整数。きっかけが { ended } で、敵にスタックで付ける付与の状態のときだけ。
   * 殲滅のヒットの後に消す。plan/design-asuka-wille.md 2.3 節）。自分の状態の消去（self）は、きっかけが burstUse のときだけ書け、
   * 発火のフレーム f の件を f + delayFrames + 1 で閉じる（同じバーストの delayFrames の倍率ダメージのヒットには付いている。遅れの間に付き直した件も
   * 閉じる。
   * plan/design-bready-santa-stollen.md 2.2 節）
   */
  delayFrames?: number;
  assumes?: LocalizedText;
};

/**
 * 「〈状態〉維持時間 X 秒▲」（plan/design-mint-prika.md 2.5 節）。即時効果。発火のフレーム f に、対象の各枠で、f に付いていて
 * f より後まで続くその状態の件の終わりを X 秒延ばす。付いていない枠には何もしない（後から付く件は延ばさない）。件の中身と、その状態を見る
 * 効果（while など）も延びた窓に従う
 */
export type StateExtendEffect = {
  kind: 'stateExtend';
  /** 目録の id（持ち主が味方の状態） */
  state: NamedStateId;
  trigger: EffectTrigger;
  target: 'self' | 'allies';
  /** 延ばす秒の description_value_NN */
  secondsRef: number;
  /** 発火の条件（鍵は selfState だけ） */
  condition?: EffectCondition;
  assumes?: LocalizedText;
};

/**
 * 「〈名前〉のスタック量 N 個▲」（plan/design-skill-stage3.md 1.1 節）。発火のフレーム（射撃の回数のきっかけは次のフレーム）に、
 * 持ち主（自分）のその状態に N スタックを足す。上限・維持・中身は、同じ定義のその状態の付与（スタックを持つ。対象は自分）のもの。
 * decrease は「〈名前〉のスタック量 N 個▼」（plan/design-skill-stage3.md 1.5 節）。発火のフレームに効いている段の上から N 段を、次のフレームで
 * 切る（同じフレームの判定には付いている）。最後の 1 段は残す（V-0437）。減らす先は、足す先と同じ（同じ定義の付与の、自分の件の列）。
 * 後の付与は減った段から数える
 */
/** スタック量の増減。自分か敵の 1 つの状態（OwnStackChangeEffect）か、味方の全部のスタック可能バフ・デバフ（AllStackableChangeEffect） */
export type StackChangeEffect = OwnStackChangeEffect | AllStackableChangeEffect;

/** 味方の全部のスタック可能バフへのスタック量▲か、スタック可能デバフのスタック量▼か（対象は allies か self） */
export function isAllStackableChange(effect: StackChangeEffect): effect is AllStackableChangeEffect {
  return 'allStackable' in effect;
}

/**
 * 「〈味方〉に、スタック可能バフ効果のスタック量 N 個▲」（plan/design-adjacent-allies.md 2.5 節）。対象の枠（allies を
 * targetWeapon・targetElement・targetClass で絞った枠。self なら自分の枠だけ。plan/design-diesel.md 9 節）が持つ、上限のある状態の付与の件の列（敵に付く状態・stackImmutable を除く）と、
 * 上限のある timed の件の列（確率のきっかけを除く）の全部に、足す段の始まりのフレーム（射撃の回数のきっかけは発の次のフレーム）に
 * 件が付いていれば始まりを amount 個足す（付いていなければ足さない。OwnStackChangeEffect の existingOnly と同じ。C-1182）。
 * 味方のデバフ（plan/design-maids.md 11.2 節）と、説明文が「最大 N 個」・使用回数の状態（skills/buffType.ts）には足さない。状態のスタックコピー（stacksFrom: { state }）は、足さずに数え元のいまの数に合わせ直す（C-1879）。どの枠の定義から付いた件でもよい。段は 1.5（件を読む）
 */
export type AllStackableChangeEffect = FixedTargetFields & {
  kind: 'stackChange';
  allStackable: true;
  trigger: EffectTrigger;
  /** self は絞り込み（targetWeapon・targetElement・targetClass）と組まない */
  target: 'allies' | 'self';
  targetWeapon?: WeaponType;
  targetElement?: Element;
  targetClass?: NikkeClass;
  amount?: number;
  amountRef?: number;
  /** 「スタック可能デバフ効果のスタック量 N 個▼」。減らす先は skills/buffType.ts の isStackableDebuff。最後の 1 段は残す（plan/design-maids.md 9.2 節） */
  decrease?: true;
  condition?: EffectCondition;
  assumes?: LocalizedText;
};

export type OwnStackChangeEffect = {
  kind: 'stackChange';
  /** 目録の id（持ち主が味方の状態。target が enemy なら敵の状態） */
  state: NamedStateId;
  trigger: EffectTrigger;
  /**
   * enemy なら、同じ定義の firstTick halfAfterLatest の dot（敵に付く
   * スタックの持続ダメージ）のスタック量▲（plan/design-skill-stage13.md 2.6 節）。付与と同じく、
   * 1 スタックぶんのヒットと刻みの付け直しを伴う（sim/skillHits.ts の planSkillHits。
   * V-0548）。条件は { enemyState: state } だけで、減少（decrease）は書けない。同じ定義にその状態の dot が無ければ、編成のどの枠の
   * 付与が敵に付けたその状態の件（スタックの上限・維持・中身は付けた付与のもの）に、発火のフレーム（射撃の回数のきっかけは次のフレーム）に
   * 件が付いていれば N スタックを足す（段 1.5。plan/design-rei-tentative.md 2.1 節）
   */
  target: 'self' | 'enemy';
  /** 足す（減らす）スタックの数（即値）。amountRef とどちらか 1 つ */
  amount?: number;
  /** 足す（減らす）スタックの数の description_value_NN */
  amountRef?: number;
  /** スタック量の減少（▼） */
  decrease?: true;
  /**
   * 減少で最後の 1 段も切る（スタックが 0 になったら件を閉じる。
   * 説明文の「解除条件：使用回数を使い切った時」。セブンスドワーフ・フルアクティブの使用回数 1 回▼。
   * plan/design-skill-stage14.md 2.7 節。論点 6）。無ければ段 3 のまま最後の 1 段は
   * 残す（V-0437）。decrease の自分の状態だけ
   */
  closesAtZero?: true;
  /**
   * 説明文の「スタック可能バフ効果のスタック量 N 個▲」（plan/design-diesel.md 8.1 節。V-0763）。足す段の始まりのフレーム（射撃の回数の
   * きっかけは発の次のフレーム）に、持ち主にその状態の件が付いていなければ足さない（条件を満たさない発火と同じく記録する）。フルスタックで
   * 外した件は付いていないとみなし、同じ発の付与で付く件は付いているとみなす（0 段から同じ発で付与と重なったときの順は確かめていない）。
   * 書かなければ、付いていない時も付与と同じく 1 段目から付ける。増加・自分だけ。段は 1.5（件を読む）
   */
  existingOnly?: true;
  condition?: EffectCondition;
  assumes?: LocalizedText;
};

/**
 * 「〈カウンタ〉N チャージ」「〈カウンタ〉N 消費」（plan/design-skill-stage10.md 2.3・2.4 節）。発火のフレームの、そのフレームの
 * すべての判定の後に、自分のカウンタに N を足す（decrease なら減らす）。結果は 0 と上限の間で切る。トリガーは parseTrigger のものと、
 * { ended: 状態 }（自分のその状態の件が外れたフレーム。plan/design-skill-stage4.md 1.3 節）
 */
export type CounterChangeEffect = {
  kind: 'counterChange';
  counter: CounterId;
  trigger: EffectTrigger | EndedTrigger | CounterFullTrigger;
  target: 'self';
  /** 足す（減らす）値（即値）。amountRef とちょうど片方 */
  amount?: number;
  /** 足す（減らす）値の description_value_NN（整数に丸める） */
  amountRef?: number;
  decrease?: true;
  /**
   * 「最低 N を維持」（plan/design-elegg-bs.md 2.3 節）。decrease のときだけ書ける 1 以上の即値。減らした結果が N を下回るなら、N と
   * 減らす前の値の小さい方で止める（減らす前が N 未満なら変えない）。同じフレームの増減が重なったら、和を足した後に、そのフレームで
   * 発火した floor の最大で止める
   */
  floor?: number;
  condition?: EffectCondition;
  assumes?: LocalizedText;
};

/**
 * 静的な付与の形か（戦闘開始時・戦闘の終わりまで・自分・発火の条件なし・スタックなし）。
 * 静的な状態かは状態ごとに決める（staticStatesOf。どの付与もこの形で、
 * 外す効果も無い状態だけ。plan/design-skill-stage1.md 1.4 節）。静的な状態の持ち主は編成の段（skills/composition.ts）で決まり、中身は常時パッシブとして解く
 * （skills/resolve/effect.ts の resolvePassives）
 */
export function isStaticStateGrant(effect: StateGrantEffect): boolean {
  return isBattleLongGrant(effect) && effect.target === 'self';
}

/**
 * 戦闘の終わりまでの付与の形か（戦闘開始時・戦闘の終わりまで・発火の条件なし・スタックなし。対象は問わない）。自分への付与なら
 * 静的な付与（isStaticStateGrant）。両隣への付与は、〈状態〉の味方の対象が読む枠の状態に入る（skills/composition.ts の withAdjacentStates）
 */
export function isBattleLongGrant(effect: StateGrantEffect): boolean {
  return (
    effect.trigger === 'battleStart' &&
    effect.durationUntil === 'battleEnd' &&
    effect.condition === undefined &&
    effect.maxStacks === undefined &&
    effect.maxStacksRef === undefined
  );
}
