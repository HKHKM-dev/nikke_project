// キャラ単位の「機構が確定したキャラ」の判定（AGENTS.md「事実と記録」）と、通常攻撃の条件が的の表で測られているかの判定。
// 撮る前に編成を選ぶ材料（plan/design-skill-claims-5-2.md 6.1 節）に使う。結論の警告は、効果・notes 単位の最小構成の検査
// （records/relevance.ts。plan/design-minimal-relevance.md）が出す。
// 「機構が確定したキャラ」は、スキル定義の効果（状態の付与の中身の項目の claims も）と notes（計算に無関係・間接を除く）の根拠がすべて確定（か範囲外）の結論に結び付き、
// 通常攻撃の条件（コア命中率・弾丸命中率）がその的の表で測られているキャラ。
import { rangeEnemyPreset, targetProfileOf } from '../enemies.ts';
import { rateRowOf, targetRateOf } from '../frame/landing.ts';
import type { SkillDefinition, SkillEffect, SkillEntry } from '../skills/types.ts';
import type { CharacterData, EnemyPresetMaster } from '../types.ts';
import type { ClaimState } from './claims.ts';
import type { RecordingEntry } from './recordings.ts';
import { entriesOf } from './skills.ts';

const CONFIRMED_STATES: readonly ClaimState[] = ['確定', '範囲外'];

/**
 * 状態の付与の中身のうち、claims を持つ項目（と位置）。最小構成の検査は、これを付与とは別の要素に数える
 * （付与の claims は状態の窓、項目の claims は中身の値の根拠。plan/design-named-state-impl.md 1.8 節）
 */
export function claimedContentsOf(e: SkillEffect) {
  if (e.kind !== 'state') return [];
  return (e.contents ?? []).flatMap((item, subIndex) =>
    item.claims === undefined ? [] : [{ item, subIndex, claims: item.claims }],
  );
}

/**
 * 定義の効果（状態の付与は、claims を持つ中身の項目も）と notes（計算に無関係の notes は除く。plan/design-minimal-relevance.md 9 節の 4）の根拠が、すべて確定（か範囲外）の結論に
 * 結び付いているか。間接の notes も除く（読む側のいる編成では、最小構成の検査が録画ごとに見る。plan/design-indirect-notes.md 3 節）
 */
export function mechanismConfirmed(def: SkillDefinition | undefined, states: ReadonlyMap<string, ClaimState>): boolean {
  if (def === undefined) return false;
  const cited = (ids: readonly string[] | undefined) =>
    ids !== undefined && ids.length > 0 && ids.every((id) => CONFIRMED_STATES.includes(states.get(id) ?? '仮説'));
  const entryConfirmed = (entry: SkillEntry) =>
    entry.effects.every((e) => cited(e.claims) && claimedContentsOf(e).every((c) => cited(c.claims))) &&
    (entry.notes ?? []).every((n) => n.kind === 'noDamage' || n.kind === 'indirect' || cited(n.claims));
  return entriesOf(def).every(({ entry }) => entryConfirmed(entry));
}

/** 台帳の的の名前のうち、射撃場の的（モードが空の録画を射撃場の録画と見分ける） */
const RANGE_TARGET_NAME = 'BigArms';

/**
 * 録画の的の表（射撃場の録画で、属性のプリセットがあるもの）。無ければ undefined。射撃場の録画は、モードが射撃場か、的が BigArms のもの
 * （ボスの録画は、台帳に属性があっても射撃場の表を引かない）。
 * 台帳の属性が空でも、射撃場 3 分モードの録画なら、射撃場のプリセットの表を引く（plan/design-minimal-check.md 5 節の D1。
 * モデルが属性の空の射撃場の的に射撃場の表を引くのと同じ rangeEnemyPreset で選ぶので、射撃場のプリセットの表か出来事のセットが
 * そろっていなければ引かない）
 */
export function targetProfileOfRecording(recording: RecordingEntry, enemies: EnemyPresetMaster) {
  const { element, name } = recording.target;
  const range = name === RANGE_TARGET_NAME || recording.mode === 'range-3min' || recording.mode === 'range-normal';
  if (!range) return undefined;
  if (element === null && recording.mode !== 'range-3min') return undefined;
  const preset = rangeEnemyPreset(enemies.enemies, element);
  return preset === undefined ? undefined : targetProfileOf(enemies, preset);
}

/**
 * 通常攻撃の条件（コア命中率・弾丸命中率）が、その的の表で測られているか。的のどの着地点でも表の値があるときだけ測られているとみる
 * （誘導弾 100 の RL の中遠のように、行の一部の距離帯だけが未測定のものは測られていない。C-0174）
 */
export function normalConditionMeasured(
  character: CharacterData,
  recording: RecordingEntry,
  enemies: EnemyPresetMaster,
): boolean {
  const profile = targetProfileOfRecording(recording, enemies);
  if (profile === undefined) return false;
  if (rateRowOf(profile.coreHitRate, character) === null || rateRowOf(profile.bulletHitRate, character) === null)
    return false;
  return profile.landings.every(
    (l) =>
      targetRateOf(profile.coreHitRate, character, l) !== null &&
      targetRateOf(profile.bulletHitRate, character, l) !== null,
  );
}
