import { expect, it } from 'vitest';
import { formationTotal } from './useFormationTotals.ts';

it('全部隊が揃うまで計算中、揃えば空の部隊を除いて足す', () => {
  const inputs = [{ kind: 'ready', input: {} }, { kind: 'empty' }, { kind: 'ready', input: {} }] as never;
  const ok = (totalDamage: number) => ({ ok: true, result: { totalDamage } }) as never;
  expect(formationTotal(inputs, [ok(1), null, null], [false, false, true])).toBe('computing');
  expect(formationTotal(inputs, [ok(1), null, ok(2)], [false, false, false])).toBe(3);
  expect(formationTotal(inputs, [ok(1), null, { ok: false, error: 'x' }], [false, false, false])).toBe('error');
  expect(formationTotal(null, [], [])).toBeNull();
});
