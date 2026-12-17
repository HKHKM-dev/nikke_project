// 探索への指定（directives.ts）: 足す・外す（変わらないときは知らせない）・いまの編成に当てた指定（buildDirectivesOf）・
// 合わなくなった指定の掃除（pruneDirectives）
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildDirectivesOf,
  fixedNikkesOf,
  getDirectives,
  pruneDirectives,
  resetDirectives,
  setNikkeFixed,
  setNikkeRequired,
  setOwnOnly,
  setPartyFixed,
  subscribeDirectives,
} from './directives.ts';
import type { Members } from './search.ts';

afterEach(() => resetDirectives());

const TEAMS: Members[] = [
  [1, 2, 3, null, null],
  [4, 5, null, null, null],
  [6, null, null, null, null],
];

describe('directives', () => {
  it('adds and removes the directives, and tells the listeners only when something changed', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeDirectives(listener);
    setPartyFixed(1, true);
    setNikkeFixed(0, 2, true);
    setNikkeFixed(0, 3, true);
    setNikkeRequired(9, true);
    expect(listener).toHaveBeenCalledTimes(4);
    const now = getDirectives();
    expect([...now.fixedParties]).toEqual([1]);
    expect([...fixedNikkesOf(now, 0)]).toEqual([2, 3]);
    expect(fixedNikkesOf(now, 1).size).toBe(0);
    expect([...now.required]).toEqual([9]);
    // 同じ指定をもう一度しても、変わらない（知らせない）
    setPartyFixed(1, true);
    setNikkeFixed(0, 2, true);
    setNikkeRequired(9, true);
    setNikkeFixed(2, 6, false);
    expect(getDirectives()).toBe(now);
    expect(listener).toHaveBeenCalledTimes(4);
    // 変えていない指定は、同じもののまま
    setNikkeRequired(9, false);
    expect(getDirectives().fixedNikkes).toBe(now.fixedNikkes);
    expect(getDirectives().fixedParties).toBe(now.fixedParties);
    setNikkeFixed(0, 2, false);
    setNikkeFixed(0, 3, false);
    expect(getDirectives().fixedNikkes.size).toBe(0);
    unsubscribe();
  });

  it('turns いまの編成のニケだけで組む on and off, and keeps it when the other directives are pruned', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeDirectives(listener);
    expect(getDirectives().ownOnly).toBe(false);
    setOwnOnly(true);
    setOwnOnly(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getDirectives().ownOnly).toBe(true);
    setNikkeRequired(8, true);
    pruneDirectives(TEAMS, () => false);
    expect(getDirectives().required.size).toBe(0);
    expect(getDirectives().ownOnly).toBe(true);
    setOwnOnly(false);
    expect(getDirectives().ownOnly).toBe(false);
    unsubscribe();
  });

  it('applies the directives to the current teams', () => {
    setPartyFixed(2, true);
    setNikkeFixed(0, 2, true);
    // 編成 02 にいないニケの指定は、効かない
    setNikkeFixed(1, 9, true);
    // 6 は固定する編成に、2 は固定するニケにいるので、もう満たしている
    for (const id of [6, 2, 7, 4]) setNikkeRequired(id, true);
    const applied = buildDirectivesOf(getDirectives(), TEAMS);
    expect(applied.rebuild).toEqual([0, 1]);
    expect(applied.locked.map((ids) => [...ids])).toEqual([[2], []]);
    expect(applied.required).toEqual([7, 4]);
    expect(applied.openSlots).toBe(4 + 5);
  });

  it('prunes the fixed members that left their party and the required members that cannot be chosen any more', () => {
    setNikkeFixed(0, 2, true);
    setNikkeFixed(0, 9, true);
    setNikkeFixed(1, 3, true);
    setNikkeRequired(7, true);
    setNikkeRequired(8, true);
    const listener = vi.fn();
    const unsubscribe = subscribeDirectives(listener);
    pruneDirectives(TEAMS, (id) => id !== 8);
    expect(listener).toHaveBeenCalledTimes(1);
    const now = getDirectives();
    // 9 は編成 01 にいない。3 は編成 02 にいない（編成 01 にいても、編成 02 の指定は消える）
    expect([...now.fixedNikkes].map(([party, ids]) => [party, [...ids]])).toEqual([[0, [2]]]);
    expect([...now.required]).toEqual([7]);
    // 消すものが無ければ、何もしない
    pruneDirectives(TEAMS, () => true);
    expect(getDirectives()).toBe(now);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
});
