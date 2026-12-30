// @vitest-environment happy-dom
// クラシックの表（PartyBoard.tsx）: マスのダメージは、いまのニケの結果のときだけ出す（計算中は前の結果が残る）
import type { CharacterIndexEntry } from '@nikke/core';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { withCharacters } from '../../__tests__/team.ts';
import type { PartyTotal } from '../../partyTotals.ts';
import { PartyBoard } from './PartyBoard.tsx';

afterEach(cleanup);

it('結果のニケがいまのニケと違うマスは、ダメージを出さない', () => {
  const nikke = (resourceId: number, ja: string) =>
    ({ resourceId, name: { ja }, burstStep: 'Step1', element: 'Water' }) as CharacterIndexEntry;
  const slotOf = (resourceId: number, totalDamage: number) => ({ resourceId, totalDamage, notes: [] });
  const total: PartyTotal = {
    kind: 'ready',
    total: 3000,
    slots: [slotOf(1, 1000), slotOf(9, 2000), null, null, null],
    computing: true,
  };
  render(
    <PartyBoard
      teams={[withCharacters([1, 2])]}
      active={0}
      selected={0}
      characters={new Map([nikke(1, 'ア'), nikke(2, 'イ')].map((c) => [c.resourceId, c]))}
      totals={[total]}
      enemies={null}
      onPress={() => {}}
    />,
  );
  expect(screen.getByRole('button', { name: /スロット 1 ア Ⅰ 水 ダメージ 1000$/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /スロット 2 イ .*ダメージ —$/ })).toBeTruthy();
});
