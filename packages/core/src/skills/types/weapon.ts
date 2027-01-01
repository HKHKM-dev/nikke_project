// スキル定義の型（DSL の語彙）のうち、使用武器の変更（weaponChange）。読み込みの検査は ../parse/weapon.ts
import type { LocalizedText } from '../../types.ts';
import type { NamedStateId } from '../states.ts';
import type { EffectCondition } from './condition.ts';
import type { EffectTrigger } from './trigger.ts';

/**
 * 「殲滅モード」「使用武器変更」。維持時間のあいだ、自分の通常攻撃を別の武器にする（対象は常に自分）。
 * 変更後の武器のレートは CharacterData.burstSkill.changeWeapon（CDN の skill_value_data）から取る。
 * CDN に無いパラメータ（コア倍率・スピンアップなど）は仮の定数（skills/resolve/weapon.ts の changedWeaponShot）
 */
export type WeaponChangeEffect = {
  kind: 'weaponChange';
  trigger: EffectTrigger;
  /** 変更後の 1 発のダメージ（%）の description_value_NN */
  damageRef: number;
  /**
   * 1 発のヒット数（即値。省略 1）。説明文にも CDN にも無いので実測で書く。モダニアの殲滅モードは射撃場の的で 2
   * （録画 0044。照準範囲内の敵の数か弾の数かは未確定）。会心はヒットごとに判定されるので、期待値は武器倍率 × ヒット数と同じ
   */
  hitsPerShot?: number;
  /** 変更後の武器の 1 発を防御力無視ダメージにする（「最終攻撃力の X% の防御力無視ダメージ」） */
  trueDamage?: true;
  /**
   * 変更後の武器の発が発射体の爆発を持つ（発射体爆発ダメージ▲が乗る。damage.ts の hasProjectileExplosion）。
   * 基礎の武器の発射体（着弾の範囲など）は変えない。ウンファ：TU の炸裂弾は C-0376
   */
  projectileExplosion?: true;
  /**
   * 追加効果「貫通特化」（plan/design-zwei.md 2.1 節。V-0718）。変更後の武器の発（通常攻撃）を貫通特化の発にし、貫通ダメージ▲
   * （pierceDamage）を攻撃ダメージ▲と同じ和に足す（C-1031 の形）
   */
  pierce?: true;
  /**
   * 同 2.2 節: 変更後の武器の 1 発の弾の数（SG のペレット数 shotCount の即値。録画で読む）。省略は基礎の武器のまま。
   * 二丁持ちの銃口の数（muzzleCount）は基礎の武器のまま（ツバイのバーストは 1 弾 × 2 銃口）
   */
  shotCount?: number;
  /**
   * 使用武器変更の武器のパラメータ（plan/design-true-damage-element.md 9 節）: 変更後の武器のチャージ時間（秒・即値）。
   * 説明文に数字で書かれている（description_value でない）。省略は基礎の武器のまま。基礎の武器がチャージしなくても書け、そのときは
   * 変更後の武器を押下チャージ型（DOWN_Charge。発と発の間はチャージ時間だけ。skills/resolve/weapon.ts の chargeInput）にし、その発だけを
   * fullChargeShot に数える（plan/design-nayuta.md 2.6 節。C-1749）。そのときレート（rateOfFire）は書かず、最初の発の待ちは
   * firstShotDelayFrames、当たりは的の表の coreHitRate.weaponChanges・bulletHitRate.weaponChanges の行に書く
   */
  chargeTimeSeconds?: number;
  /**
   * 変更後の武器のチャージ時間（秒）の description_value_NN（plan/design-maxwell-om.md 2.1 節）。chargeTimeSeconds とちょうど片方。
   * 解決は chargeTimeSeconds と同じ
   */
  chargeTimeRef?: number;
  /**
   * 説明文の「チャージ時間：N 秒固定」（plan/design-nayuta.md 2.4 節。V-0666）。変更後の武器のチャージ時間を、チャージ速度▲を受けずに
   * chargeTimeSeconds（chargeTimeRef）のままにする（stat fixedChargeTime と同じ読み。C-0214）。chargeTimeSeconds か chargeTimeRef と組む。
   * ナユタの記憶燃焼では確かめていない（C-0939）。チャージしない基礎の武器から替えたときは、敵のジャンプの始まりに部分チャージで撃たない（C-1814）
   */
  chargeTimeFixed?: true;
  /**
   * 変更後の武器のコアの倍率（即値。2 = ×2.0。録画で読む。plan/design-eh.md 8.1 節）。省略は基礎の武器のまま
   * （ShotParams.coreDamageRate）。コアダメージ▲はこの倍率に足す
   */
  coreDamageRate?: number;
  /** 同: 変更後の武器のフルチャージダメージ（%・即値。300 = 300%）。省略は基礎の武器のまま。チャージ武器にだけ書ける */
  fullChargeDamage?: number;
  /**
   * 変更後の武器の解放の長さ（ゲーム内の秒・即値。録画で読む。plan/design-red-hood.md 7.1 節の論点 10。V-0639）。
   * 省略は武器の形の解放（SR は 23f）。端数は発ごとに持ち越す（0.3 秒 = 17.647f は 18・18・17f の繰り返し）。チャージ武器にだけ書ける。
   * 0 は解放なしで、発の間がチャージ時間だけになる（シン：スウィフトバニー。C-1796）。正の値を確かめたのはチャージが 0 のとき
   * （チャージ速度の和が 100% 以上）だけ
   */
  chargeReleaseSeconds?: number;
  /**
   * 同: 変更後の武器の最大装弾数の description_value_NN。書いたら維持の欄（durationRef・durationSeconds）は書かず、
   * 変更後の武器はリロードせず（狙えない窓のハイドでも込め直さない。C-1427）、最後の弾丸を撃ったフレームの次のフレームに基礎の武器に戻る
   * （撃ち切り。論点 8）
   */
  maxAmmoRef?: number;
  /**
   * 変更後の武器の最大装弾数（発・即値。plan/design-eh.md 2.3 節）。説明文に番号の無い装弾数（E.H. のバーストの「1 発 × 自家製弾倉の数」）に
   * 書く。maxAmmoRef とちょうど片方で、ほかは maxAmmoRef と同じ（撃ち切りで終わる）
   */
  maxAmmo?: number;
  /** 維持秒数の description_value_NN。durationSeconds とちょうど片方（maxAmmoRef・maxAmmo を書いたらどちらも書かない） */
  durationRef?: number;
  durationSeconds?: number;
  /**
   * 変更後の武器の発射レート（rpm・即値。録画で読む。plan/design-skill-stage11.md 2.1 節。論点 2）。CDN に変更後の
   * レート（burstSkill.changeWeapon）が無い変更（バースト以外のスロットからの変更）にだけ書く。CDN の値があるキャラには書けない
   */
  rateOfFire?: number;
  /**
   * 同: 変更後の武器は即着弾（fireType Instant）でチャージしない（基礎の武器がチャージ武器・飛ぶ弾でも）。録画で読む。
   * chargeTimeSeconds・fullChargeDamage とは組み合わせない
   */
  instantFire?: true;
  /**
   * 変更後の武器の 1 ヒット（SG は 1 ペレット、二丁持ちは 1 銃口）が溜めるバーストゲージ（即値。録画で読む。CharacterData.shot.targetBurstEnergyPerShot と同じ単位で、満タンは
   * 1,000,000。ラプラス：アルティメットヒーローの S1。V-1018）。省略は基礎の武器の量。instantFire か fullChargeBurstEnergy が要る
   */
  gaugePerShot?: number;
  /**
   * チャージする変更後の武器の、フルチャージの発のゲージの倍率（即値。録画で読む。CharacterData.shot.fullChargeBurstEnergy と同じで、
   * 操作キャラにだけ掛かる。C-0007。ドレイク：グレイトヴィランの S1。V-1020）。gaugePerShot と組で書く
   */
  fullChargeBurstEnergy?: number;
  /**
   * 同: 変更の窓が射手に見える最初のフレーム（窓の始まりの次のフレーム）から、変更後の武器の最初の発までの待ち（フレーム・即値。
   * 録画で読む）。省略はいままでどおり（sim/frame/shooter.ts の weaponChangeShooter の待ち）
   */
  firstShotDelayFrames?: number;
  /**
   * 変更の窓と、その状態（state）の付与を遅らせるフレーム（1 以上の整数・即値。録画で読む。きっかけは burstUse だけ）。その間は
   * 基礎の武器を撃つ。firstShotDelayFrames は遅れた窓から数える。変更後の武器を持つ最初のフレームは、発動の delayFrames + 1 後
   * （III のタイマーの 00.00 なら 5、六角形の替わり目なら 4。C-1765・C-1766）。省略は発動の次のフレームから
   */
  delayFrames?: number;
  /**
   * 持ち替え（この変更を起こした発動がフルバーストに入るなら窓の始まり、ほかは変更の窓が射手に見える最初の
   * フレーム）から変更後の武器の最初の発までのフレーム（即値。録画で読む。plan/design-red-hood.md 7.1 節の論点 13。
   * V-0639）。持ち替えの時の
   * 基礎の武器の状態で武器が空くフレーム（sim/frame/shooter.ts の weaponFreeFrameAtSwap。構え解除の途中なら構え解除の終わり、リロード中なら
   * そのまま、構えたままなら構え解除 1 回分（aimOutFrames）の後。C-0897・C-1566）から数える。firstShotDelayFrames とは組まない
   */
  firstShotAfterSwapFrames?: number;
  /**
   * 同: 構えたまま（チャージの途中など）の持ち替えでも構え解除 1 回分を待たず、持ち替えから数える（構え解除の途中なら
   * その終わり、リロード中なら持ち替えから数えるのは同じ。録画で読む。マクスウェルのバースト。C-1598。plan/design-maxwell-swap.md 3 節）。
   * firstShotAfterSwapFrames が要る
   */
  aimedSwapNoAimOut?: true;
  /**
   * 同: 持ち替えを、この変更を起こした発動がフルバーストに入るときも窓の始まりでなく、変更の窓が射手に見える最初のフレームにする
   * （マクスウェルのバーストは、照準の左の残弾の箱が III のタイマーの 00.00 の 4〜5f 前に変更後の武器に替わる。C-1598。
   * plan/design-maxwell-swap.md 3 節）。firstShotAfterSwapFrames が要る
   */
  swapAtActivation?: true;
  /**
   * 撃ち切りで終わる変更（maxAmmoRef）の、変更後の武器の最後の弾丸を撃ったフレームから、基礎の武器の最初の発までのフレーム
   * （即値。録画で読む。plan/design-snow-white.md 8.1 節の論点 4）。基礎の武器は満タンで戻る（sim/frame/shooter.ts の resumeShooter）のは
   * 同じで、待ちだけを替える。省略は resumeShooter の待ち（リロードの明けの 1 発目の遅延）。maxAmmoRef の変更にだけ書ける
   */
  returnFirstShotFrames?: number;
  /**
   * 撃ち切りで終わる変更の後、基礎の武器を満タンでなく、持ち替えの時の残弾で戻す（C-1807・C-1830）。終わりの残弾数減少は、終わった時の最大装弾数の
   * 割合を引く。残弾が残れば、持ち替えの時の次の発までの残りと returnFirstShotFrames の長いほう（チャージ武器は
   * returnFirstShotFrames。C-1831）の後に撃つ。returnFirstShotFrames と一緒にだけ書ける
   */
  returnKeepsAmmo?: true;
  /**
   * 同 8.3 節の論点 7: 撃ち切りで終わる変更（maxAmmoRef）の、変更後の武器の最後の弾丸を撃ったフレームから、同じ枠のクールタイムの印のある
   * 周期（TimerTrigger の cooldown）の発動の待ちが明けるまでのフレーム（即値。録画で読む）。その間に予定の来た発動は明けたフレームに
   * 発動し、周期はそこから数え直す（sim/frame/firstPass/gaugeEffects.ts の countCooldownTimers）。チャージの間（撃つ前）は待たせない。
   * maxAmmoRef の変更にだけ書ける
   */
  returnCooldownFrames?: number;
  /**
   * 撃ち切りで終わる変更の、変更後の武器の装弾数に最大装弾数の▲▼を当てる（説明文の「使用武器変更時、最大装弾数に対する効果更新」。
   * この文の無い変更は当てない。C-1745）。maxAmmoRef・maxAmmo の変更にだけ書ける
   */
  maxAmmoBuffed?: true;
  /**
   * 変更後の武器は撃っても残弾を減らさない（維持の間リロードしない。plan/design-skill-stage11.md 3.4 節）。
   * 説明文に「装弾数無限」の行が無い変更で、録画で読む（たきなのバースト。C-0708）。維持の欄（durationRef・durationSeconds）の変更にだけ書ける
   */
  infiniteAmmo?: true;
  /**
   * 発火の条件。鍵は使った段階（burstStep。plan/design-red-hood.md 2.1 節）と、自分の状態のスタック数（selfState の stacks・
   * stacksBelow。段 1.5 で判定し、段 1 の状態の件（条件なしの付与）は同じきっかけの変更の条件が同じフレームから数える。
   * plan/design-maxwell-om.md 2.2・2.3 節）。同じきっかけの変更どうしは、スロットをまたいでも、
   * 使った段階が違うか、同じ状態のスタック数の区間が重ならない（parse/crossChecks.ts の validateWeaponChangeStages）
   */
  condition?: EffectCondition;
  /**
   * 変更の窓の間だけ自分に付く状態の id（「記憶燃焼：使用武器変更」の記憶燃焼。plan/design-nayuta.md 2.5 節。論点 2）。
   * 読み込み（parse/definition.ts の parseEntry）が、同じきっかけ・維持・条件の中身の無い付与（自分。weaponChangeOf の印）を
   * 同じスロットの効果の終わりに足す。付与は発火のフレームから、変更は次のフレームから効く。撃ち切りで終わる変更（maxAmmoRef）とは組まない
   */
  state?: NamedStateId;
  assumes?: LocalizedText;
};
