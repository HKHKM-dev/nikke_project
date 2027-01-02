// スキル定義の型（DSL の語彙）のうち、倍率ダメージ（burstDamage・damage）。読み込みの検査は ../parse/damage.ts
import type { Element, LocalizedText, SkillSlot } from '../../types.ts';
import type { CounterId } from '../counters.ts';
import type { NamedStateId } from '../states.ts';
import type { BurstStepMixCondition, EffectCondition, WithCharacterCondition } from './condition.ts';
import type { EffectTrigger } from './trigger.ts';

/**
 * バーストの倍率ダメージの種別。skill = バーストスキルダメージ / ダメージ / 追加ダメージ（即時 1 ヒット）、distributed = 分配ダメージ
 * （射撃場の的 1 体では全額が当たる。C-0391 など。対象と周囲の敵の分配ダメージは、等分したヒットで合計が全額になる。C-0766）。
 * true = 防御力無視のバーストスキルダメージ（damage の true と同じ式。
 * sim/effects/burstDamage.ts の computeBurstHit。plan/design-skill-stage16.md 2.2 節。論点 5）。同じ発動の防御力無視ダメージ▲が乗るかは、
 * 着地点の表（burstDelays.ts）の sameActivationBuffsOnHit
 */
export type BurstDamageType = 'skill' | 'distributed' | 'true';
export const BURST_DAMAGE_TYPES = ['skill', 'distributed', 'true'] as const satisfies readonly BurstDamageType[];

/** 「最終攻撃力の X％の（バーストスキル）ダメージ」。burst スロットにだけ書ける */
export type BurstDamageEffect = {
  kind: 'burstDamage';
  /** description_value_NN の NN（1 始まり）。値は % 表記（"351.64"）。100 で割るのは resolveBurstDamage の責務 */
  ref: number;
  damageType: BurstDamageType;
  /**
   * 「N 回順番に攻撃」の回数の description_value_NN（plan/design-skill-stage10.md 2.2 節）。1 回の発動の倍率は
   * ref の値 × 回数で、遅れの表（burstDelays.ts）の分かれたヒット（hitOffsets。長さは回数と同じ）で等分すると、各ヒットが ref の値に
   * なる（シンデレラのバースト。V-0502）。省略は 1 回
   */
  hitsRef?: number;
  /**
   * 「所持〈カウンタ〉分の連続攻撃」（メイデン：アイスローズのバースト。plan/design-maiden-ice-rose.md 8 節）。1 回の発動のヒットの数を、
   * 発動のフレームの前のフレームの終わりの自分のそのカウンタの値（条件 selfCounter と同じ見え方）にする。各ヒットは ref の値（等分しない）で、
   * k 個目（0 始まり）は遅れの表（burstDelays.ts）の分かれたヒットの k 個目（表の行のヒットの数はカウンタの上限と同じ）。0 で発動する形は撮っていないので、1 パス目が止める。
   * 1 パス目（sim/frame/firstPass/burst.ts）が発動ごとにヒットを切る（固定サイクルは I・II・III が同じフレームで、1 段階突入の回復より前に読むので
   * 切らず、表のヒットで等分する）。hitsRef とは組まず、
   * バーストのスロットのほかの burstDamage とも組まない
   */
  hitsFrom?: { counter: CounterId };
  /**
   * 「スキル発動者の最終最大HP の X% を攻撃力に合算して」の X の description_value_NN（plan/design-maiden-ice-rose.md 2.2 節）。ヒットの
   * 攻撃力を、ヒットの値を決めるバフ（発動の直前）の最終攻撃力 + 自分の最終最大HP（バフ前の最大HP × (1 + 最大HP▲ と最大HP のみ▲ の比率の和)）
   * × X%（この分を四捨五入。C-0027）にして、いまの式（防御力を引いて倍率を掛ける）に入れる。バーストのスロットのほかの burstDamage とは組まない
   */
  addCasterMaxHpRef?: number;
  /**
   * 「最終最大HP の X% を攻撃力として換算した Y% のダメージ」の X の description_value_NN（plan/design-kilo.md 2.2 節）。ヒットの攻撃力を、
   * ヒットの値を決めるバフ（発動の直前）の自分の最終最大HP × X% を四捨五入した値（C-0027）に置き換えて（最終攻撃力は使わない）、いまの式に入れる。
   * addCasterMaxHpRef とも、バーストのスロットのほかの burstDamage とも組まない
   */
  convertCasterMaxHpRef?: number;
  /** 常に満たすとみなした条件。UI に「仮定」として出す */
  assumes?: LocalizedText;
};

/**
 * 倍率ダメージの種別（damage 用）。additional = 追加ダメージ。
 * true = 防御力無視ダメージ（「最終攻撃力の X% の防御力無視ダメージ」。plan/design-skill-stage15.md 2.3 節。論点 8）。
 * 防御力を引かず、防御力無視ダメージ▲（trueDamage）を攻撃ダメージ▲と同じ和に足す（使用武器の変更の防御力無視の発と同じ。C-0376・C-0525。
 * sim/effects/burstDamage.ts の computeBurstHit）。射撃ごとの damage（フルチャージごとなど）でも通常攻撃に畳み込まず、発ごとに倍率ダメージの
 * ヒットとして出す（skills/resolve/damage.ts の foldsIntoShot）
 */
export type SkillDamageType = BurstDamageType | 'additional' | 'true';
export const SKILL_DAMAGE_TYPES = [
  'skill',
  'distributed',
  'additional',
  'true',
] as const satisfies readonly SkillDamageType[];

/**
 * damage の効果の種別。SkillDamageType と、fixedShare = 「自分が与えたダメージ量の X% 分本体に固定ダメージ」
 * （plan/design-emilia.md 2.2 節）。きっかけの発（フルチャージの通常攻撃）の 1 ヒットが与えた値の X% で、会心・コア・フルバースト補正・▲を
 * 乗せ直さない。きっかけは { count: 'fullChargeShot' } だけで、gaugeHits のほかの欄とは組まない。撃った区間の 1 トリガーの値（damage.ts の
 * TriggerDamage.fixedShare）に畳み込む。gaugeHits は [0] だけ書け、1 回で射手の 1 ヒットぶんのバーストゲージを発の着弾のフレームに溜める（C-1333）
 */
export type DamageEffectType = SkillDamageType | 'fixedShare';
export const DAMAGE_EFFECT_TYPES = [...SKILL_DAMAGE_TYPES, 'fixedShare'] as const satisfies readonly DamageEffectType[];

/**
 * トリガー付きの倍率ダメージ（「最終攻撃力の X% のダメージ / 分配ダメージ / 追加ダメージ」）。どのスロットにも書ける。
 * burst スロットの無条件の発動ダメージは従来どおり burstDamage。
 * 射撃の回数トリガーの毎回（every = 1。「通常攻撃が命中した時」）は、発動を 1 件ずつ作らずに
 * 1 トリガーの値に畳み込む（damage.ts の perShot）。最後の弾丸（lastShot）の毎回はマガジンに 1 回なので今までどおり 1 件ずつ
 */
export type DamageEffect = {
  kind: 'damage';
  /**
   * { counterFull } は、自分のそのカウンタが上限に届いた次のフレーム
   * （counterChange の { counterFull } と同じ。plan/design-skill-stage13.md 2.2 節）。
   * perCount の { counter } と組む（ミハラ：ボンディングチェーンのキャプチャーチェーンの攻撃）
   */
  trigger: EffectTrigger;
  /** description_value_NN の NN（1 始まり）。値は % 表記 */
  ref: number;
  damageType: DamageEffectType;
  /**
   * 1 回の発動のヒットのうちバーストゲージを溜めるものの、発動した射撃からの遅れ（フレーム。昇順。V-0034）。
   * 0 は発と同じフレーム（V-0035 のモダニア）。段の gaugeHits（V-0030、C-0085）と同じで、1 ヒットで射手の targetBurstEnergyPerShot（フルチャージ倍率なし）を溜める。
   * 量は、ヒットの時に持っている変更後の武器に gaugePerShot があればその値（V-1064）。
   * 射撃の回数トリガーのときだけ書ける（窓は firesDuring: 'weaponChange' だけ）。省略は溜めない
   */
  gaugeHits?: number[];
  /**
   * V-0545（plan/design-new-chars-1029.md 11.2 節の b）: 時間の周期のきっかけの倍率ダメージの、どのヒット（hitsRef の N ヒット）も射手の
   * 1 ヒットぶんのバーストゲージ（targetBurstEnergyPerShot。フルチャージ倍率なし）をヒットのフレームに溜める。1 パス目
   * （sim/frame/firstPass.ts）が周期の発火（periodShorten の短縮も）を追って予約する。delayFrames と組み、周期のきっかけでは condition とは組み合わせない。
   * 射撃の回数のきっかけ（数える窓・確率なし）にも書ける（plan/design-skill-stage14.md 2.5 節。C-0426）。1 パス目が
   * 射撃を数えて発火を追い、ヒット（perCount { state } の数だけ 1 つずつ出すヒットなら、発火のフレームのスタック数のヒット）のフレームの
   * ゲージに予約する（オートファイアのどのヒットも射手の target_burst_energy_pershot を溜める）。
   * 召喚の攻撃（{ summon }）のきっかけなら、射手の何ヒットぶん溜めるかの
   * 数（2 以上の整数）も書ける（true は 1 ヒットぶん。plan/design-ein-near-feather.md 1.2 節）
   * V-0692（ラピ：レッドフードの粘着榴弾の付着は 25。C-0991）: 射撃の回数のきっかけは、回数の間隔の変更（cycleEvery の shotCounts）の窓の
   * 中は窓の間隔で数える（射撃の止まりと同じ。C-0727）。条件は enemyState と、付いていればの selfState だけ書け、量は gaugeHits と同じく
   * ヒットの時に持っている武器で決まる（ナユタの S1。V-1064）
   */
  gaugePerHit?: true | number;
  /** 編成に特定のキャラがいる条件 */
  withCharacter?: WithCharacterCondition;
  /** 敵の属性の条件（クイーン（真）S1 の「1more が適用された時」） */
  enemyElement?: Element;
  /**
   * バースト段階の構成の条件（ラピ：レッドフードのバーストの「バーストⅢで
   * 使用した時」。戦闘補助でない ⇔ 基本バースト段階 I の味方がいる。plan/design-skill-stage12.md 2.1 節）
   */
  burstStepMix?: BurstStepMixCondition;
  /**
   * 発火の条件（gaugeHits とは組み合わせない。plan/design-kurumi-s2.md 2.2〜2.4 節）。キーは inFullBurst・enemyState など。
   * カウンタは条件によらず数える
   */
  condition?: EffectCondition;
  /**
   * きっかけのフレームの delayFrames 後に出す（1 以上の整数。plan/design-delayed-skill-hit.md 3 節）。
   * バフとフルバースト補正はそのフレームのもの（同じ発動で付いた効果も入る。発動の直前のバフで固定する規則は当てない）。
   * きっかけは burstUse（クイーン（真）S1 の「1more が適用された時」。C-0310）と、{ applied }（追撃が付いたフレームから数える）と、
   * 時間の周期のトリガー（周期のスキルの発動からヒットまで。C-0453）。射撃の回数のきっかけ（確率を除く）にも書ける
   * （plan/design-shot-count-trigger-frame.md 6.6 節。プリバティ：UM S1・ドレイク S2 は 6。C-0659・C-0660）。gaugeHits とは組み合わせない
   */
  delayFrames?: number;
  /**
   * バーストの倍率ダメージの分かれたヒットのそれぞれと同じフレームに出す
   * （倍率は等分しない。条件は効果の発火のフレームで 1 回判定する。フルバースト補正はヒットのフレームで決める。
   * plan/design-mihara-burst-hits.md 3.2 節）。trigger が burstUse の
   * ときだけ書ける（delayFrames とは組み合わせない）。C-0565。撃つ側のバフはヒットの時点で取る（C-0657。ミハラ（161）は
   * 根拠を撮影待ち。plan/design-mihara-burst-hits.md 8 節）
   */
  perBurstHit?: true;
  /**
   * 値 × 数（plan/design-skill-stage10.md 2.1 節）。「〈名前〉スタックコピー」は、倍率に、効果の発火のフレームの自分のその
   * 状態のスタック数（発火のフレームより前に付いた件。条件 selfState と同じ見え方）を掛ける。0 なら出さない。trigger が burstUse の
   * ときだけ書ける（シンデレラのバーストの追加ダメージ。V-0502）。{ counter } は
   * 発火のフレームの自分のそのカウンタの値（前のフレームの終わりの値。条件 selfCounter と同じ見え方）を掛ける（ラプラス：アルティメット
   * ヒーローのバーストの追加ダメージ。V-0532。plan/design-skill-stage11.md 2.5 節）。{ enemyState } は発火のフレームに敵に付いている
   * 同じ枠のその状態のスタック数（条件 enemyState と同じ見え方。trigger が { ended } のときだけ。同じ定義に、敵にスタックで付ける
   * その状態の付与が要る。殲滅。plan/design-asuka-wille.md 2.2 節）
   */
  perCount?: { state: NamedStateId } | { counter: CounterId } | { enemyState: NamedStateId };
  /**
   * 「N 回順番に攻撃」の回数の description_value_NN（plan/design-new-chars-1029.md 5.2 節）。1 回の発動を
   * N ヒットに分け、どのヒットも ref の値で出す（バーストの hitsRef と同じく、ref は 1 ヒットの値）。N ヒットとも発火のフレームのバフと
   * フルバースト補正で出す（同 10.2 節の d。C-0735）。順番攻撃ダメージ▲（sequentialAttackDamage）
   * はこのヒットにだけ乗る。射撃の回数のきっかけにも書け、そのときは射撃に畳み込まず発火ごとに N ヒットを出す（イヴの S1 の不安定エネルギー。
   * plan/design-eve.md 2.1 節）。perBurstHit とは組み合わせない
   */
  hitsRef?: number;
  /**
   * 同 5.2 節: ヒットとヒットの間（フレーム。0 以上の整数）。省略は 0（N ヒットが同じフレーム）。測った値を即値で書き、根拠の結論を
   * claims に結ぶ。hitsRef と組むときだけ
   */
  hitIntervalFrames?: number;
  /**
   * エレグの S1（C-0766）: 1 回の発動を、ref の値を等分したヒットに分けて出す。各ヒットの、発火の delayFrames 後からの遅れ（フレーム。
   * 0 から始まる昇順の整数。長さがヒットの数）。測った値を即値で書き、根拠の結論を claims に結ぶ。hitsRef・perBurstHit・perCount・
   * gaugeHits とは組み合わせない（gaugePerHit なら、どのヒットも射手の 1 ヒットぶんを溜める。C-0773）
   */
  hitOffsetFrames?: number[];
  /**
   * 同: 値（撃つ側と敵の側のバフ・フルバースト補正）を、発火のこのフレーム数後のもので決め、どのヒットもその値で出す（1 以上、delayFrames
   * 以下の整数）。省略は、遅れがあればヒットのフレームの値。hitOffsetFrames と組むときだけ
   */
  valueDelayFrames?: number;
  /**
   * イサベルの S2（V-0632）: 値（撃つ側と敵の側のバフ・フルバースト補正）を、発火の直前のもので決める（遅れの間と、発火のフレームで付いた
   * ものは乗らない）。delayFrames のある damage だけ。valueDelayFrames とは組まない
   */
  valueBeforeFire?: true;
  /**
   * SG の射撃ごと（every 1）のダメージを、ペレットごとでなく 1 回の射撃
   * （トリガー）に 1 回出す（ソーダ：トゥインクルバニーの S2 の時間延長状態別のダメージ。
   * plan/design-skill-stage21.md 2.3 節。V-0634）。SG はどちらかが決まっていないので、書かないと
   * 解決で止まる（skills/resolve/damage.ts）。射撃の回数のきっかけで、条件の付いた（畳み込まない）damage にだけ書ける
   */
  perTrigger?: true;
  /**
   * 同 5.4 節: 「コア命中ダメージ」。コアに当たったヒットとして、コアの項（コア倍率 − 1 + コアダメージ▲）を足す（割合 1。敵にコアが
   * 無ければ足さない）。射撃ごとに畳み込む効果（毎回の回数のきっかけで条件なし）には書けない
   */
  coreHit?: true;
  /**
   * 「〈同じきっかけの倍率ダメージ〉がクリティカル命中した時」（ジュリアの宝物版 S2 のマルカート。plan/design-julia.md 2.1 節）。相手の
   * ヒットが会心した時だけ出る 1 ヒットを、期待値で「値 × 発火のフレームの倍率ダメージの会心率（基礎 + 会心率▲。通常攻撃のクリティカル
   * 確率▲は入れない。上限 1）」にする。この 1 ヒット自身の会心は、ほかの倍率ダメージと同じ期待値で乗せる。相手の効果は指さず、きっかけ・
   * 遅れを相手と同じに書く。射撃ごとに畳み込む効果（毎回の回数のきっかけで条件なし）には書けない
   */
  onSkillCrit?: true;
  /**
   * 同 5.3 節: 「〈状態〉再発動周期 N 秒▼」。時間の周期のきっかけ（{ everySeconds }）の damage にだけ書ける。前の発動のフレームに自分が
   * state（家族の根なら家族のどれか）で、縮めた次の発動のフレームでも state なら、次の発動までを everySeconds − N 秒にする（同 10.2 節の f。
   * C-0738）。N は slot のスロットの
   * description_value_NN（ref）。縮めた周期が 0 秒以下になる値は解決で落とす
   */
  periodShorten?: PeriodShorten;
  /**
   * perCount の数だけのヒットを、倍率を掛けずに 1 つずつ、発火のフレームから
   * この間隔（秒・即値。録画で読む。plan/design-skill-stage12.md 2.2 節）で出す。
   * k 個目（0 始まり）は発火の floor(k × 間隔 ÷ 0.017) フレーム後（端数を持ち越す。ラピ：
   * レッドフードの粘着榴弾の起爆は 0.2 秒ごと。C-0726）。perCount のときだけ書ける。
   * perCount の { state } と、delayFrames とも組める（k 個目は発火の
   * delayFrames + floor(k × 間隔 ÷ 0.017) フレーム後。オートファイアの順番の攻撃。V-0552。plan/design-skill-stage14.md 2.5 節）
   */
  perCountIntervalSeconds?: number;
  /**
   * 同じく 1 つずつ、決まったフレーム数（録画で読んだ即値）ごとに出す（plan/design-skill-stage13.md 2.2 節）。k 個目は
   * 発火の delayFrames + k × この値のフレーム後（ミハラ：ボンディングチェーンのチェーンの攻撃は 15。V-0546）。perCountIntervalSeconds と
   * どちらか 1 つ
   */
  perCountIntervalFrames?: number;
  /**
   * 「（装填数分だけ）順番に攻撃」（plan/design-skill-stage14.md 2.5 節）。perCount の数だけ 1 つずつ出すヒット
   * （perCountIntervalSeconds・perCountIntervalFrames）を順番の攻撃にし、順番攻撃ダメージ▲（sequentialAttackDamage）を掛ける
   * （hitsRef のヒットと同じ。値は true だけ）
   */
  sequentialAttack?: true;
  /**
   * ヒットがコアに当たりうるか（plan/design-skill-stage12.md 2.2 節）。当たる割合は的の表の coreHitRate.autoAttacks の
   * `<resourceId>:<スロット>` の行（無ければ 0。的の表の無い敵の付着は枠のコア命中率）で、
   * 当たったヒットは倍率グループに (コア倍率 − 1) を足す（autoAttack の core と同じ。
   * 粘着榴弾の付着）
   */
  core?: true;
  /**
   * 同: ヒットに、撃った枠の通常攻撃と同じ距離ボーナス（着地点の条件。条件が手入力の枠はその値）を倍率グループに足す（粘着榴弾の付着と
   * 爆発）
   */
  distance?: true;
  /** 同 2.3 節: ヒットが発射体の爆発か。発射体爆発ダメージ▲を掛ける（autoAttack の projectileExplosion と同じ。粘着榴弾の起爆） */
  projectileExplosion?: true;
  /** 同: ヒットが発射体の付着か。発射体付着ダメージ▲（projectileStickDamage）を掛ける（damage.ts の stickHitMultiplier。粘着榴弾の付着） */
  projectileStick?: true;
  /**
   * 蓄積して爆発するダメージ（plan/design-accumulate-explosion.md 2.1 節）: きっかけから窓の間に的が受けたダメージを累計し、爆発の 1 ヒットで
   * 出す。ref は最大量（発動者の最終攻撃力の %）。爆発の値には式の補正を掛けない（C-0901）
   */
  accumulate?: AccumulateSpec;
  /** 常に満たすとみなした条件（対象の数など）。UI に「仮定」として出す */
  assumes?: LocalizedText;
};

/**
 * 蓄積して爆発するダメージ（plan/design-accumulate-explosion.md 2.1〜2.3 節）。最大量は、付けたフレームの最終攻撃力 × ref% ×
 * (1 + 分配ダメージ▲)（C-0904。烙印では録画で届いていないので同じ形とみた）。形は次の 2 つ:
 * - source team・release windowEnd（烙印）: 窓の間に的が受けた味方全員のダメージ（C-0901）を、窓の終わりの releaseDelayFrames 後に
 *   1 ヒット出す（最大量で切る。C-0902）
 * - source self・release capOrExpire（蓄積爆破）: 付けた発の後の発動者の発の値 × (ratioRef% + 蓄積割合▲) を溜め（C-0903）、最大量に届いた
 *   発の capDelayFrames 後に最大量を出して解除する（C-0904）。付くのは付けた発の applyDelayFrames 後で、最大量はそのフレームの値で読み
 *   （C-0916）、届かなければ付いてから窓の長さで切れ、切れる capDelayFrames 前までの発の溜めた値を出す（C-0903・C-0910・C-0927）。切れる時に射手の 1 ヒットぶんのゲージを溜める
 *   （C-0430・C-0911）。付いている間は付け直さない
 */
export type AccumulateSpec =
  | {
      source: 'team';
      release: 'windowEnd';
      /** 窓の長さ（秒）の description_value_NN */
      durationRef: number;
      /** 窓の終わりから爆発のヒットまでのフレーム（録画で読んだ即値） */
      releaseDelayFrames: number;
    }
  | {
      source: 'self';
      release: 'capOrExpire';
      /** 窓の長さ（秒）の description_value_NN */
      durationRef: number;
      /** 溜める割合（%）の description_value_NN */
      ratioRef: number;
      /** 付けた発から付くまでのフレーム（録画で読んだ即値）。窓の長さと最大量の読みはそこから */
      applyDelayFrames: number;
      /**
       * 最大量に届いた発から爆発のヒットまでのフレーム（録画で読んだ即値）。切れる時の爆発には、切れるフレームのこの前までに撃った発だけを
       * 溜める（発が溜まるのは発のこのフレーム後とみた形。C-0927）
       */
      capDelayFrames: number;
    };

/**
 * 周期の短縮（damage の periodShorten）。N 秒は slot のスロットの description_value_NN（ref）。鍵は次のどちらか:
 * - state: 自分の名前の付いた状態の間（マリアン：クイーン。C-0738。前の発動のフレームと縮めた次の発動のフレームの両方で状態のとき縮める）
 * - window: 名前の無い窓（plan/design-skill-stage15.md 2.3 節。論点 7）。自分の trigger（burstUse）のフレームから
 *   slot のスロットの description_value_NN（durationRef）秒の間。縮めた次の発動のフレームが窓の中なら縮める（前の発動のフレームは見ない。
 *   エイダの S2 の閃光手榴弾投擲の発動間隔▼。V-0569）。elapsed なら（plan/design-skill-stage18.md 2.2 節。V-0612）、
 *   クールタイムを縮める窓（T4 のクールタイム▼の読み）。発動のフレームが窓の中なら次の発動まで縮めた周期、外なら縮めない周期で、窓が始まった
 *   フレームからは縮めた周期で次の発動が来る（ドロシーの発現。sim/effects/triggerFrames.ts の elapsedShortenedTimer）。carry の周期とは組まない。
 *   window は gaugePerHit とは組まない
 */
export type PeriodShorten = { slot: SkillSlot; ref: number } & (
  | { state: NamedStateId; window?: never }
  | { window: { trigger: 'burstUse'; durationRef: number; elapsed?: true }; state?: never }
);

/** perCount の数だけ 1 つずつ出す倍率ダメージ（perCountIntervalSeconds・perCountIntervalFrames）か */
export function splitsPerCount(
  effect: Pick<DamageEffect, 'perCountIntervalSeconds' | 'perCountIntervalFrames'>,
): boolean {
  return effect.perCountIntervalSeconds !== undefined || effect.perCountIntervalFrames !== undefined;
}
