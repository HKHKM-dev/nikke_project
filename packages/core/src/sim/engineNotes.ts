// 枠の結果に添える注記のうち、計算の記録から作るもの（デバフ解除・状態の終わり）と、スキル定義から作るもの（数える味方）。
// 条件の注記は sim/frame/landingNotes.ts。
import type { ModelNote } from './damage.ts';
import { resolveTimed, MAX_SKILL_LEVELS } from '../skills/resolve.ts';
import type { RemoveDebuffGuessRecord } from './effects/holders.ts';
import { type NamedStateId, namedStateName } from '../skills/states.ts';
import type { TeamPlan } from './frame/plan.ts';
import type { SimInput } from './engine.ts';

/**
 * この枠のデバフ解除が、選び方に確かめていない所のある決め打ちで対象を選んだ注記（効果と決め打ちの
 * 種類ごとに 1 つ。plan/design-debuff-removal.md 2.2 節）
 */
export function removeDebuffNotes(history: TeamPlan['history'], slotIndex: number): ModelNote[] {
  const groups = new Map<string, { record: RemoveDebuffGuessRecord; times: number }>();
  for (const record of history.removeDebuffGuesses) {
    if (record.sourceSlotIndex !== slotIndex) continue;
    const key = `${record.effect.source.skill}:${record.effect.effectIndex}:${record.guess}`;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { record, times: 1 });
    else group.times++;
  }
  return [...groups.values()].map(({ record: { effect, guess, limit, immunity }, times }) => {
    const { ja: nameJa, en: nameEn } = effect.source.name;
    return {
      level: 'approx',
      code: `remove-debuff-${guess}`,
      message:
        guess === 'targets'
          ? {
              ja: `デバフ解除（${nameJa}）で、デバフのかかった味方が ${limit} 機より多い時が ${times} 回あった。実機ではランダムで、選び方を確かめていないので、枠の若い順に ${limit} 機を選んだ`,
              en: `Debuff removal (${nameEn}) found more than ${limit} debuffed allies ${times} time(s). The game picks at random and the rule is unverified; the model picks the first ${limit} slots`,
            }
          : {
              ja: `${immunity ? 'デバフ効果免疫' : 'デバフ解除'}（${nameJa}）で、デバフが ${limit} 個より多く付いた味方がいた時が ${times} 回あった。${immunity ? 'デバフ解除と同じとみて' : 'ゲーム内の説明どおり'}、先に付いた順に ${limit} 個を外した。同じ時に付いたデバフどうしの順と、解除と同時に付いたデバフの扱いは確かめていない`,
              en: `${immunity ? 'Debuff immunity' : 'Debuff removal'} (${nameEn}) found an ally with more than ${limit} debuffs ${times} time(s). ${immunity ? 'Assuming it works as debuff removal does' : 'As the in-game description says'}, the model removes the ${limit} earliest. The order of debuffs applied at the same time, and debuffs applied at the same time as the removal, are unverified`,
            },
    };
  });
}

/**
 * この枠の「〈絞り込み〉の味方 N 機」（timed の allies と targetCount）で、編成の中で絞り込みに合う枠が N 機より多いときの注記（効果ごとに
 * 1 つ。発動したかは見ない）。決め打ちの対象（実機は発ごとに選び直す（C-1579）のに、枠の若い順で選ぶ。plan/design-kiri.md 6.1 節）と、
 * 「ランダムな味方 N 機」（targetRandom。候補の全員に N / 候補の数で配る期待値。plan/design-lily.md 2 節）
 */
export function countedAlliesNotes(slot: SimInput['slots'][number]): ModelNote[] {
  const definition = slot?.skills?.definition;
  if (!slot || !definition) return [];
  return resolveTimed(definition, slot.character, slot.skills?.levels ?? MAX_SKILL_LEVELS).flatMap((effect) => {
    const n = effect.target === 'allies' ? effect.targetCount : undefined;
    const candidates = effect.fixedTargets?.length ?? 0;
    if (n === undefined || candidates <= n) return [];
    const { ja: nameJa, en: nameEn } = effect.source.name;
    const random = effect.targetRandom === true;
    return [
      {
        level: 'approx' as const,
        code: random ? 'random-allies-expected' : 'counted-allies-pick',
        message: random
          ? {
              ja: `${nameJa}は、実機では発動のたびに対象に合う味方 ${candidates} 機から ${n} 機をランダムに選ぶ。モデルは ${candidates} 機の全員に、値の ${n}/${candidates} を付ける（期待値）`,
              en: `${nameEn} picks ${n} of the ${candidates} matching allies at random on each activation in the game. The model gives ${n}/${candidates} of the value to all ${candidates} (expected value)`,
            }
          : {
              ja: `${nameJa}の対象に合う味方が ${candidates} 機いて、${n} 機より多い。実機は発ごとに ${n} 機を選び直すが、モデルは付く時に枠の若い順の ${n} 機に決め打ちで付ける`,
              en: `${candidates} allies match the target of ${nameEn}, more than ${n}. The game picks ${n} again on each trigger; the model gives it to the first ${n} slots when it applies`,
            },
      },
    ];
  });
}

/**
 * この枠の「〈状態〉が終了した時」で、状態の終わりのフレームに同じ状態がそのフレームの登録で付き、終わりと見るかが読み手の順で
 * 分かれた注記（状態ごとに 1 つ。plan/design-state-ended.md 4 節）。今の使い手では起きない
 */
export function stateEndNotes(history: TeamPlan['history'], slotIndex: number): ModelNote[] {
  const times = new Map<NamedStateId, number>();
  for (const record of history.stateEndGuesses)
    if (record.holder === slotIndex) times.set(record.state, (times.get(record.state) ?? 0) + 1);
  return [...times].map(([state, n]) => {
    const { ja, en } = namedStateName(state);
    return {
      level: 'approx',
      code: 'state-end-regrant',
      message: {
        ja: `${ja}の終わりのフレームに同じ状態が付け直された時が ${n} 回あった。終わりと見るかを確かめていないので、終わりと見るかが効果を読む順で分かれた`,
        en: `${en} was applied again on the frame it ended ${n} time(s). Whether that counts as an end is unverified, so effects disagreed depending on when they were read`,
      },
    };
  });
}
