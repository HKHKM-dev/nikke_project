// @vitest-environment happy-dom
// ほかの編成で使っているニケを押せるか（モダンは押せない、コックピットは押せる）
import { DndContext } from '@dnd-kit/core';
import type { CharacterIndexEntry } from '@nikke/core';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CharacterTrayItem } from './CharacterTrayItem.tsx';

afterEach(cleanup);

const character = {
  resourceId: 191,
  name: { ja: 'アリス' },
  element: 'Fire',
  weaponType: 'SR',
  burstStep: 'Step3',
} as CharacterIndexEntry;

function renderItem(otherPartySelectable?: boolean) {
  render(
    <DndContext>
      <CharacterTrayItem
        character={character}
        isTaken={false}
        inOtherParty
        otherPartySelectable={otherPartySelectable}
        partyNumbers={[2]}
        isPending={false}
        growthMarks={null}
        collectionBadge={null}
        shape="square"
        onClick={() => undefined}
      />
    </DndContext>,
  );
  const button = screen.getByRole('button');
  return [button.getAttribute('aria-disabled'), button.classList.contains('char-tray-item-other-party')];
}

describe('CharacterTrayItem', () => {
  it('既定では、ほかの編成で使っているニケは押せない', () => {
    expect(renderItem()).toEqual(['true', true]);
  });
  it('otherPartySelectable なら押せて、暗くしない', () => {
    expect(renderItem(true)).toEqual([null, false]);
  });
});
