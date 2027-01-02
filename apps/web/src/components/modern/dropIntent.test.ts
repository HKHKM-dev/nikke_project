// モダン UI のドラッグを離したときの判定（dropIntent.ts）。持ち上げたもの × 離した所の組ごとに、何をするかを確かめる
import type { CharacterIndexEntry } from '@nikke/core';
import { describe, expect, it } from 'vitest';
import { withCharacters } from '../../__tests__/team.ts';
import { applyDropIntent, dropIntentOf, type ActiveDragData, type OverDragData } from './dropIntent.ts';

const nikke = { resourceId: 10 } as CharacterIndexEntry;
const slot = (slotIndex: number): OverDragData => ({ type: 'slot', slotIndex });
const TRAY: OverDragData = { type: 'tray' };
const controller: ActiveDragData = { type: 'controller', slotIndex: 2 };
const slotNikke = (slotIndex: number): ActiveDragData => ({ type: 'slot-character', slotIndex, character: nikke });
const emptySlot = (slotIndex: number): ActiveDragData => ({ type: 'slot-character', slotIndex, character: undefined });
const trayNikke: ActiveDragData = { type: 'tray-character', character: nikke };

describe('dropIntentOf', () => {
  it('離した所が無ければ何もしない', () => {
    expect(dropIntentOf(controller, undefined)).toEqual({ kind: 'none' });
    expect(dropIntentOf(trayNikke, undefined)).toEqual({ kind: 'none' });
    expect(dropIntentOf(undefined, slot(0))).toEqual({ kind: 'none' });
  });

  it('操作の印をスロットに離すと、そのスロットを操作キャラにする', () => {
    expect(dropIntentOf(controller, slot(0))).toEqual({ kind: 'controller', index: 0 });
    // 元のスロットに離しても同じ（reducer が同じ値なら何もしない）
    expect(dropIntentOf(controller, slot(2))).toEqual({ kind: 'controller', index: 2 });
  });

  it('型に無い data（受け口の data が無い・知らない種類）では何もしない', () => {
    expect(dropIntentOf(controller, {})).toEqual({ kind: 'none' });
    expect(dropIntentOf(trayNikke, { type: 'other', slotIndex: 1 })).toEqual({ kind: 'none' });
    expect(dropIntentOf({ type: 'other' }, slot(1))).toEqual({ kind: 'none' });
  });

  it('操作の印を一覧に離しても何もしない', () => {
    expect(dropIntentOf(controller, TRAY)).toEqual({ kind: 'none' });
  });

  it('スロットのニケを一覧に離すと、そのスロットを空にする。空のスロットは何もしない', () => {
    expect(dropIntentOf(slotNikke(3), TRAY)).toEqual({ kind: 'unplace', index: 3 });
    expect(dropIntentOf(emptySlot(3), TRAY)).toEqual({ kind: 'none' });
  });

  it('一覧のニケをスロットに離すと置く。一覧に戻しても何もしない', () => {
    expect(dropIntentOf(trayNikke, slot(1))).toEqual({ kind: 'place', character: nikke, index: 1 });
    expect(dropIntentOf(trayNikke, TRAY)).toEqual({ kind: 'none' });
  });

  it('スロットを別のスロットに離すと入れ替える（空のスロットも）。同じスロットは何もしない', () => {
    expect(dropIntentOf(slotNikke(0), slot(4))).toEqual({ kind: 'swap', from: 0, to: 4 });
    expect(dropIntentOf(emptySlot(4), slot(0))).toEqual({ kind: 'swap', from: 4, to: 0 });
    expect(dropIntentOf(slotNikke(2), slot(2))).toEqual({ kind: 'none' });
  });

  it('選んでいない編成のスロットには、一覧のニケを置き、スロットと入れ替える（空のスロットも。操作の印は何もしない）', () => {
    const partySlot: OverDragData = { type: 'party-slot', partyIndex: 3, slotIndex: 1 };
    expect(dropIntentOf(trayNikke, partySlot)).toEqual({ kind: 'place-party', character: nikke, party: 3, index: 1 });
    expect(dropIntentOf(slotNikke(0), partySlot)).toEqual({
      kind: 'exchange',
      from: { party: null, index: 0 },
      to: { party: 3, index: 1 },
    });
    expect(dropIntentOf(emptySlot(0), partySlot)).toEqual({
      kind: 'exchange',
      from: { party: null, index: 0 },
      to: { party: 3, index: 1 },
    });
    expect(dropIntentOf(controller, partySlot)).toEqual({ kind: 'none' });
  });

  it('選んでいない編成のニケは、スロット・ほかの行のスロットと入れ替え、一覧に離すと外す。同じスロットは何もしない', () => {
    const partyNikke: ActiveDragData = { type: 'party-character', partyIndex: 2, slotIndex: 4, character: nikke };
    expect(dropIntentOf(partyNikke, slot(1))).toEqual({
      kind: 'exchange',
      from: { party: 2, index: 4 },
      to: { party: null, index: 1 },
    });
    expect(dropIntentOf(partyNikke, { type: 'party-slot', partyIndex: 3, slotIndex: 0 })).toEqual({
      kind: 'exchange',
      from: { party: 2, index: 4 },
      to: { party: 3, index: 0 },
    });
    expect(dropIntentOf(partyNikke, { type: 'party-slot', partyIndex: 2, slotIndex: 1 })).toEqual({
      kind: 'exchange',
      from: { party: 2, index: 4 },
      to: { party: 2, index: 1 },
    });
    expect(dropIntentOf(partyNikke, { type: 'party-slot', partyIndex: 2, slotIndex: 4 })).toEqual({ kind: 'none' });
    expect(dropIntentOf(partyNikke, TRAY)).toEqual({ kind: 'unplace-party', party: 2, index: 4 });
    // 空のスロットも入れ替える。一覧に離しても何もしない
    const partyEmpty: ActiveDragData = { type: 'party-character', partyIndex: 2, slotIndex: 0, character: undefined };
    expect(dropIntentOf(partyEmpty, slot(3))).toEqual({
      kind: 'exchange',
      from: { party: 2, index: 0 },
      to: { party: null, index: 3 },
    });
    expect(dropIntentOf(partyEmpty, TRAY)).toEqual({ kind: 'none' });
  });

  it('編成の番号は、別の番号に離すと編成を入れ替える。ほかの所・ほかのものとは何もしない', () => {
    const label = (partyIndex: number) => ({ type: 'party-label', partyIndex }) as const;
    expect(dropIntentOf(label(0), label(3))).toEqual({ kind: 'swap-parties', a: 0, b: 3 });
    expect(dropIntentOf(label(3), label(3))).toEqual({ kind: 'none' });
    expect(dropIntentOf(label(0), slot(1))).toEqual({ kind: 'none' });
    expect(dropIntentOf(label(0), TRAY)).toEqual({ kind: 'none' });
    expect(dropIntentOf(trayNikke, label(1))).toEqual({ kind: 'none' });
    expect(dropIntentOf(slotNikke(0), label(1))).toEqual({ kind: 'none' });
  });
});

describe('applyDropIntent（動きを付けずに反映する）', () => {
  /** 選んでいる編成は 2 番目（番号 1）で、スロット 0 に 7 がいる。呼ばれた操作を返す */
  const apply = (intent: Parameters<typeof applyDropIntent>[0]) => {
    const calls: unknown[][] = [];
    const record =
      (name: string) =>
      (...args: unknown[]) =>
        void calls.push([name, ...args]);
    applyDropIntent(intent, {
      team: withCharacters([7]),
      activeParty: 1,
      sameNikke: false,
      dispatch: record('dispatch'),
      placeInParty: record('placeInParty'),
      clearPartySlot: record('clearPartySlot'),
      exchangeSlots: record('exchangeSlots'),
      swapPartyContents: record('swapPartyContents'),
    });
    return calls;
  };

  it('選んでいる編成の操作は dispatch する', () => {
    expect(apply({ kind: 'none' })).toEqual([]);
    expect(apply({ kind: 'controller', index: 2 })).toEqual([['dispatch', { type: 'setControlledSlot', index: 2 }]]);
    expect(apply({ kind: 'unplace', index: 0 })).toEqual([['dispatch', { type: 'clearSlot', index: 0 }]]);
    expect(apply({ kind: 'swap', from: 0, to: 3 })).toEqual([
      ['dispatch', { type: 'swapSlots', fromIndex: 0, toIndex: 3 }],
    ]);
    expect(apply({ kind: 'place', character: nikke, index: 1 })).toEqual([
      ['dispatch', { type: 'selectCharacter', index: 1, resourceId: 10 }],
    ]);
  });

  it('もうスロットにいるニケは置かない', () => {
    expect(apply({ kind: 'place', character: { ...nikke, resourceId: 7 }, index: 1 })).toEqual([]);
  });

  it('編成をまたぐ操作は、選んでいる編成のスロットに編成の番号を補って呼ぶ', () => {
    expect(apply({ kind: 'place-party', character: nikke, party: 3, index: 4 })).toEqual([['placeInParty', 10, 3, 4]]);
    expect(apply({ kind: 'unplace-party', party: 3, index: 4 })).toEqual([['clearPartySlot', 3, 4]]);
    expect(apply({ kind: 'exchange', from: { party: null, index: 0 }, to: { party: 3, index: 4 } })).toEqual([
      ['exchangeSlots', { party: 1, index: 0 }, { party: 3, index: 4 }],
    ]);
    expect(apply({ kind: 'swap-parties', a: 0, b: 2 })).toEqual([['swapPartyContents', 0, 2]]);
  });
});
