// 計算の入力の型（敵・枠の条件・比べる設定）。入力・定義の側も計算（sim/）も読む。sim/ の damage.ts などが同じ名前で再公開する。
import type { Element, TargetProfile } from './types.ts';

/**
 * 敵の出来事 1 つ（plan/design-stage16.md 9.2 節）。秒で [start, end)。
 * untargetable = 狙えない（射撃場 3 分モードの的のジャンプなど）。invulnerable = 撃ってもダメージが入らない。barrier = コードバリア。
 * damageReduction = ボスの防御率が上がり、受けるダメージが減る（C-1810。仮説）
 */
export type EnemyEvent = { start: number; end: number } & (
  | {
      kind: 'untargetable';
      /** スキルのダメージ（バースト・倍率ダメージ・持続ダメージ）も入らない（ボスの退場）。省略は入る（的のジャンプ） */
      blocksSkills?: true;
    }
  | { kind: 'invulnerable' }
  | {
      kind: 'barrier';
      /** バリアを通る攻撃の属性（通るかの判定は sim/frame/events.ts の passesBarrier） */
      passes: Element;
    }
  | {
      kind: 'damageReduction';
      /** 防御率の増加（%。0〜100）。受けるダメージが (1 − percent / 100) 倍になる */
      percent: number;
    }
);

/**
 * 着地点の区間 1 つ。秒で [start, end)。landing は TargetProfile の着地点か配分（中遠の 3 か所など）の id。
 * null は「着地点が未測定」（出来事のセットの並びより後の区間）
 */
export type LandingSpan = { start: number; end: number; landing: string | null };

export type EnemyInput = {
  defence: number;
  element: Element | null;
  hasCore: boolean;
  /** 敵の出来事（省略・空なら出来事なし） */
  events?: readonly EnemyEvent[];
  /**
   * 的の条件の表（射撃場の BigArms など）。条件が「自動」の枠だけが読む。省略は「この敵の条件は未測定」
   * （自動の枠も手入力の値で計算する）
   */
  target?: TargetProfile;
  /** 着地点の時間割り（enemies.ts の enemyLandingsOf）。省略は戦闘時間全体を target の初期位置とする */
  landings?: readonly LandingSpan[];
  /**
   * 防御力▼の後の防御力の丸めの向き（defenceAfterDown。C-0790）。省略は 'round'（いまのモデル）。
   * ほかの向きは検証の予測の仮説（records/predictions の setup）だけが使う。利用者の計算には出さない
   */
  defenceRounding?: DefenceRounding;
  /**
   * バーストのヒットが敵の側のデバフ（受けるダメージ▲・防御力▼）を見る時点（burstHitBuffs）。省略は 'activation'（いまのモデル。
   * 発動の時点。C-0795）。'hit'（ヒットの直前。plan/design-burst-landing.md 9 節の形）は検証の予測の仮説（records/predictions の
   * setup）だけが使う。利用者の計算には出さない。バースト使用時の追加ダメージ（damage）は切り替えに依らず効果の発火の直前の値で見る
   * （plan/design-burst-landing.md 12 節。C-0838）
   */
  burstHitEnemyDebuffs?: EnemyDebuffTiming;
  /**
   * バースト使用時の追加ダメージ（効果の発火で出る damage。perBurstHit でないもの）が敵の側のデバフを見る時点。省略は 'hit'
   * （いまのモデル。効果の発火の直前。C-0838）。'activation'（発動の時点）は検証の予測の仮説（V-0619 の H-snap）だけが使う。
   * 利用者の計算には出さない
   */
  burstEffectEnemyDebuffs?: EnemyDebuffTiming;
};

/** バーストのヒット・追加ダメージが敵の側のデバフを見る時点: 発動の時点・ヒット（効果の発火）の直前（バーストのヒットでは、ヒットの直前は C-0795 で外れた） */
export type EnemyDebuffTiming = 'activation' | 'hit';

/** 防御力▼の後の防御力の丸めの向き: 丸めない・四捨五入・切り上げ（四捨五入のほかは C-0790 で外れた。切り捨ては型に無い） */
export type DefenceRounding = 'none' | 'round' | 'ceil';

/** 1 トリガーの式に効く条件（時間を含まない） */
export type TriggerCondition = {
  /** コア命中率 0..1（敵にコアがない場合は無視） */
  coreHitRate: number;
  /** 距離ボーナス（キャラに bonusRange がない場合は無視） */
  distanceBonus: boolean;
  /** フルバースト区間中か。省略 false。true なら倍率グループに FULL_BURST_BOOST を足す */
  fullBurst?: boolean;
  /**
   * 弾丸命中率 0..1（省略 1。命中率▲とは別物）。**射撃場（静止の的）を 1 とした相対値**で、通常攻撃の期待ダメージ（射撃ごとの倍率ダメージを含む）と
   * ゲージ（sim/burst/dynamic.ts の energyPerTrigger）に掛ける。SG では当たったペレットの割合（C-0150）。手入力の枠のゲージだけ、SG のペレットの割合の置き値（SG_PELLET_GAUGE_HIT_RATE）を外側に掛ける。
   * スキルの倍率ダメージ・バーストスキルには掛けない。命中を数えるトリガーは命中の期待値で数える
   * （sim/effects/triggers.ts の shotCountWeight。SG は 1 トリガーを 1 回）
   */
  hitRate?: number;
  /**
   * V-0119: 1 発の通常攻撃が的に何ヒットするかの期待値（省略 1）。射撃場の的の表（TargetProfile.hitsPerShot）から自動の条件で入る。
   * 通常攻撃の分（normal）だけに掛け、射撃ごとの倍率ダメージ（perShot）とゲージには掛けない（2 ヒット目はゲージを溜めない。C-0198）
   */
  hitsPerShot?: number;
};

export type ConditionMode = 'manual' | 'auto';

export type BurstStepKey = 'Step1' | 'Step2' | 'Step3';

export type BurstScheduleModel = 'fixed' | 'dynamic';

/**
 * 段ごとの撃つ順（枠番号の並び。最後まで行ったら初めに戻る。plan/design-burst-order.md 3 節）。段が無い・空の並びは指定なし（左側優先）
 */
export type BurstOrder = Readonly<Partial<Record<BurstStepKey, readonly number[]>>>;

/**
 * 攻撃力▲の丸め（V-0265）。最終攻撃力を整数にする所:
 * - 'total': ▲を全部足した最終攻撃力を四捨五入する（C-0027。いまのモデル）
 * - 'effect': ▲を効果ごとに四捨五入してから足す（同じスキルの同じ値の効果＝スタックは 1 つにまとめる）
 * - 'skill': ▲を出どころのスキル（キャラ × スロット）ごとに足して四捨五入してから足す
 * - 'self': 対象が自分（target self）の▲だけ効果ごとに四捨五入し、ほかの▲と合わせた最終攻撃力を四捨五入する（V-0266）
 * - 'selfCaster': 'self' に加えて、発動者基準の▲（scaling casterAttack）も効果ごとに四捨五入する（C-1538）。実数で足すほかの▲
 *   （copyTopAttack・casterFinalMaxHp）は、確かめた録画が無いので合算に入れる
 * 'effect'・'skill'・'self' は検証の予測の仮説（records/predictions の setup）だけが使う。利用者の計算には出さない
 */
export type AttackRounding = 'total' | 'effect' | 'skill' | 'self' | 'selfCaster';

/**
 * 持続ダメージ▲（sustainedDamage）の式の中の置き場所（plan/design-sustained-damage-up.md 3.3 節）。
 * separate = 別枠の乗数 (1 + Σ)（H1）、attackDamage = 攻撃ダメージ▲と同じ群 (1 + Σ攻撃ダメージ + Σ持続ダメージ)（H2）、
 * boost = 倍率グループに足す (1 + 会心 + フルバースト補正 + Σ)（H3）
 */
export type SustainedDamagePlacement = 'separate' | 'attackDamage' | 'boost';

export type FrameRange = { start: number; end: number };
