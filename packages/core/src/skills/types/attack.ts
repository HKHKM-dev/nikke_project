// スキル定義の型（DSL の語彙）のうち、射撃と別に出る攻撃・射撃を止める効果（autoAttack・shotPause・summon）。読み込みの検査は ../parse/attack.ts。入口は ../types.ts
import type { LocalizedText } from '../../types.ts';
import type { SummonId } from '../summons.ts';
import type { DotFirstTick } from './dot.ts';
import type { AppliedTrigger, EffectTrigger, ShotCountTrigger } from './trigger.ts';

/**
 * 周期の自動攻撃（「機能：…自動攻撃する／ダメージ：最終攻撃力の X%／攻撃間隔：N 秒／維持時間：Y 秒」。
 * アニス：スターのシューティングスター、ベスティーのミサイルコンテナ。plan/design-anis-star-s2-burst.md 2.2 節）。
 * 1 ヒットの式と刻みは dot と同じ（解決で dot の形にして流す。skills/burstDamage.ts の resolveDotEffects）。持続ダメージではないので
 * 種類を分け、画面のラベルを「自動攻撃」にする。対象は敵 1 体の前提
 */
export type AutoAttackEffect = {
  kind: 'autoAttack';
  trigger: EffectTrigger;
  /** 1 ヒットの倍率（%）の description_value_NN */
  ref: number;
  /** 攻撃間隔（秒の即値。説明文の「攻撃間隔：0.25秒」は直書き）。維持時間以下 */
  intervalSeconds: number;
  /** 維持秒数の description_value_NN。durationSeconds とちょうど片方 */
  durationRef?: number;
  durationSeconds?: number;
  /** 最初のヒットの時刻の形（dot と同じ値）。省略は afterInterval（付いた 1 間隔後から間隔ごと） */
  firstTick?: DotFirstTick;
  /**
   * ヒットごとに射手の 1 ヒットぶんのバーストゲージ（targetBurstEnergyPerShot。フルチャージ倍率なし）をヒットのフレームに足す
   * （dot の gaugeOnTick と同じ。firstTick: afterInterval で、トリガーは射撃の回数トリガーか burstUse）
   */
  gaugePerHit?: true;
  /**
   * ヒットが発射体の爆発か。発射体爆発ダメージ▲を、RL の通常攻撃と同じ形（damage.ts の explosionHitMultiplier）で掛ける
   * （アニス：スターのシューティングスター。V-0124 の 0162-12。plan/design-anis-star-s2-burst.md 9.3 節の a）
   */
  projectileExplosion?: true;
  /**
   * ヒットがコアに当たりうるか。当たる割合は的の表の coreHitRate.autoAttacks（`<resourceId>:<スロット>` の行。無ければ 0）、
   * 当たったヒットは boost に (コア倍率 − 1) を足す（通常攻撃のコアと同じ加算の枠。plan/design-anis-star-core-path.md 3.1 節）
   */
  core?: true;
  assumes?: LocalizedText;
};

/**
 * V-0534（ラピ：レッドフード S2 の粘着榴弾。C-0717）: 射撃の回数のトリガーが発火した射撃の次のフレームから frames フレームの間、
 * 自分の射手を進めない（撃たず、待ち・リロードも進めない。残弾・スピンアップ・レートの蓄積はそのまま持ち越す）。ダメージは出さない。
 * 発火した射撃で残弾が 0 になった（その発からリロードに入る）ときは、frames の代わりに framesOnLastShot フレーム止める
 * （リロードがその分遅れる。C-0718）。止めている間のフレームは射撃の回数に入らない。
 * きっかけ 'burstUse'（burst スロットだけ）は、自分のバーストの発動の次のフレームから
 * frames フレーム止める（framesOnLastShot は書けない。plan/design-privaty-burst-pause.md 2 節）
 */
export type ShotPauseEffect = {
  kind: 'shotPause';
  /**
   * { applied } は、その状態が自分に付いた時（付いていない所から付いた次のフレーム）から止める
   * （気絶。マスト：ロマンチックメイドの二日酔い。plan/design-maids.md 2.2 節）。止めている間は、バーストの候補からも外す（論点 2）
   */
  trigger: ShotCountTrigger | 'burstUse' | AppliedTrigger;
  /** 止めるフレーム数（1 以上の整数。録画で読む） */
  frames: number;
  /** 発火した射撃がマガジンの最後の弾丸のときに止めるフレーム数（1 以上の整数。省略は frames） */
  framesOnLastShot?: number;
  assumes?: LocalizedText;
};

/**
 * 召喚の展開（plan/design-ein-near-feather.md 1.1 節）。自分にその召喚を lifetimesSeconds の数だけ展開し、
 * 1 機ずつ維持時間（ゲームの秒。null は消えない）が過ぎたら消す。展開は同じ召喚の前の組を置き換える（残っていた機も消える）。
 * 機数は維持時間の残っている機の数で、攻撃（damage のきっかけ { summon }）の間隔を決める。展開のフレームは battleStart が 0、
 * burstUse がその枠のバーストの効果のフレーム
 */
export type SummonEffect = {
  kind: 'summon';
  summon: SummonId;
  trigger: 'battleStart' | 'burstUse';
  lifetimesSeconds: (number | null)[];
  assumes?: LocalizedText;
};

/**
 * 召喚の攻撃は、同じ定義にその召喚の展開が要る（plan/design-ein-near-feather.md 1.2 節）。展開の組がなりうる
 * 機数（維持時間の並びで、消えた後に残る数。0 を除く）は、どれも攻撃の intervalSeconds の表にある
 */
export function summonCountsOf(lifetimesSeconds: readonly (number | null)[]): number[] {
  const finite = lifetimesSeconds.filter((x): x is number => x !== null);
  const counts = new Set<number>([lifetimesSeconds.length]);
  for (const t of finite) counts.add(lifetimesSeconds.filter((x) => x === null || x > t).length);
  counts.delete(0);
  return [...counts].sort((a, b) => a - b);
}
