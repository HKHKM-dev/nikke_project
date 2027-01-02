// きっかけ { chargeHeld }（フルチャージを保った時）の読み込みの検査（plan/design-manual-operation.md 7.3 節）
import { expect, it } from 'vitest';
import { rawDefinition } from '../../__tests__/teamHelpers.ts';
import { parseSkillDefinition } from '../parse/definition.ts';

type Raw = { skills: { skill1: { effects: Record<string, unknown>[] } } };
/** ミルク：ブルーミングバニーの羞恥心の付与（skill1 の effects[1]）を書き換えた定義を読む */
const parseWith = (edit: (effects: Record<string, unknown>[]) => void) => () => {
  const raw = structuredClone(rawDefinition<Raw>(143));
  edit(raw.skills.skill1.effects);
  return parseSkillDefinition(raw);
};
const held = (chargeHeld: unknown) => parseWith((e) => (e[1]!.trigger = { chargeHeld }));

it('秒数と、付いている間は保たない状態を読み、書き間違いを弾く', () => {
  expect(parseWith(() => undefined)).not.toThrow();
  expect(held({ seconds: 0, unless: ['embarrassment'] })).toThrow(/seconds/);
  expect(held({ seconds: 0.5 })).toThrow(/unless/);
  expect(held({ seconds: 0.5, unless: [] })).toThrow(/unless/);
  expect(held({ seconds: 0.5, unless: ['x'] })).toThrow(/unless\[0\]/);
  expect(held(true)).toThrow(/expected \{ seconds, unless \}/);
});

it('自分への状態の付与にだけ、1 つの定義に 1 つ書ける', () => {
  expect(parseWith((e) => (e[1]!.target = 'allies'))).toThrow(/only target "self"/);
  expect(parseWith((e) => (e[5]!.trigger = e[1]!.trigger))).toThrow(/chargeHeld/);
  expect(parseWith((e) => e.push(structuredClone(e[1]!)))).toThrow(/only one \{ chargeHeld \}/);
});
