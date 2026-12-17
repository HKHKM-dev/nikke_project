// 探索（partySearch/search.ts・buildSearch.ts）のテストの道具: ID で段が決まるニケと、表から値を返す偽の評価器
import type { BurstStep } from '@nikke/core';
import { membersKey, UNCOMPUTABLE, type Evaluate, type Members, type Scored } from '../partySearch/search.ts';

/** ニケの段を、ID の百の位で決める（1xx: I、2xx: II、3xx: III、9xx: 全段階） */
export const stepOf = (id: number): BurstStep =>
  (({ 1: 'Step1', 2: 'Step2', 3: 'Step3', 9: 'AllStep' }) as const)[Math.floor(id / 100)] ?? 'Step3';

/** I・II・III がそろうか（全段階のニケは、足りない段に 1 人ずつ充てる） */
export const canFullBurst = (members: Members): boolean => {
  const steps = members.flatMap((id) => (id === null ? [] : [stepOf(id)]));
  const missing = (['Step1', 'Step2', 'Step3'] as const).filter((s) => !steps.includes(s)).length;
  return missing <= steps.filter((s) => s === 'AllStep').length;
};

/** ニケごとの値の合計を編成の値にする（表に無いニケは ID の下 2 桁） */
export const sumOf =
  (weights: Record<number, number> = {}) =>
  (members: Members): number =>
    members.reduce<number>((sum, id) => sum + (id === null ? 0 : (weights[id] ?? id % 100)), 0);

/**
 * 値の関数から作る、偽の評価器。asked: 渡った並び（渡った順）。known: 値を返した並びと値（空の編成は計算できない）
 */
export function fakeEvaluator(value: (members: Members) => number) {
  const asked: string[] = [];
  const known: Scored[] = [];
  const evaluate: Evaluate = (batch, settled) => {
    const totals = batch.map((members) => {
      asked.push(membersKey(members));
      settled();
      const total = members.every((id) => id === null) ? UNCOMPUTABLE : value(members);
      if (Number.isFinite(total)) known.push({ members, total });
      return total;
    });
    return Promise.resolve(totals);
  };
  return { evaluate, asked, known };
}
