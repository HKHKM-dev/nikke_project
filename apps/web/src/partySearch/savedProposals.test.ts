// @vitest-environment happy-dom
// 残した提案（savedProposals.ts）: 残す・消す・件数の上限・保存した文字列の読み込み（壊れた値）・値の条件の要約
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BuildProposal, BuildRow } from './buildStore.ts';
import {
  SAVED_LIMIT,
  getSavedProposals,
  isProposalSaved,
  parseSavedProposals,
  proposalStamp,
  removeSavedProposal,
  resetSavedProposals,
  saveProposal,
  stableJson,
  storageKeyOf,
} from './savedProposals.ts';

const KEY = 'nikke-calc.optimalParty.savedProposals';

const row = (party: number, some: (number | null)[], total: number | null, fixed = false): BuildRow => ({
  party,
  enemyKey: 'e',
  enemy: null,
  fixed,
  members: [...some, null, null, null, null, null].slice(0, 5),
  current: [],
  total,
  currentTotal: total,
  fullBurst: true,
  unsupported: party === 0 ? null : false,
  indirect: party === 1,
});

/** 編成 01 を組み直し、編成 02 を固定した提案 */
const proposalOf = (total = 100): BuildProposal => ({
  view: {
    rows: [row(0, [1, 2, null], total), row(1, [3], 40, true)],
    total: total + 40,
    currentTotal: 90,
    moved: true,
  },
  adoptable: true,
  better: true,
  alternatives: [],
  alternativesComplete: true,
  placed: true,
  extended: 1,
  evaluated: 10,
  end: 'stopped',
  notes: {
    excluded: 0,
    excludedByUser: 2,
    skillFilter: { kind: 'filtered', untrained: 3 },
    minSkillTotal: 20,
    mode: 'solo',
    defaultGrowth: false,
    resets: false,
    manualCondition: false,
    bossEnemy: false,
    lockedCount: 1,
    requiredCount: 0,
  },
});

afterEach(() => {
  resetSavedProposals();
  localStorage.clear();
});

describe('savedProposals', () => {
  it('keeps a proposal once, writes it to the storage, and reads the same thing back', () => {
    const proposal = proposalOf();
    saveProposal(proposal, 'stamp', 1000);
    saveProposal(proposal, 'stamp', 2000);
    const saved = getSavedProposals();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toEqual({
      id: 1000,
      mode: 'solo',
      savedAt: 1000,
      rows: [
        { fixed: false, members: [1, 2, null, null, null], total: 100, unsupported: null, indirect: false },
        { fixed: true, members: [3, null, null, null, null], total: 40, unsupported: false, indirect: true },
      ],
      total: 140,
      directives: { locked: 1, required: 0, excluded: 2, minSkillTotal: 20, ownOnly: false },
      end: 'stopped',
      extended: 1,
      stamp: 'stamp',
    });
    expect(parseSavedProposals(localStorage.getItem(KEY))).toEqual(saved);
    // 一覧から消したら、また残せる
    expect(isProposalSaved(proposal, 'stamp', saved)).toBe(true);
    // 中身が同じなら、作り直した提案も、残っているとみなす。値の条件が違えば、別の提案
    expect(isProposalSaved(proposalOf(), 'stamp', saved)).toBe(true);
    expect(isProposalSaved(proposal, 'other', saved)).toBe(false);
    removeSavedProposal({ mode: 'solo', id: 1000 });
    expect(isProposalSaved(proposal, 'stamp', getSavedProposals())).toBe(false);
    saveProposal(proposal, 'stamp', 3000);
    expect(getSavedProposals().map((p) => p.id)).toEqual([3000]);
  });

  it('drops the oldest one over the limit, and names the ones of the same time apart', () => {
    for (let i = 0; i <= SAVED_LIMIT; i++) saveProposal(proposalOf(i), 's', i < 2 ? 500 : 500 + i);
    const saved = getSavedProposals();
    expect(saved).toHaveLength(SAVED_LIMIT);
    // 新しい順。初めの 1 件（合計 40）が消えている
    expect(saved.map((p) => p.total)).toEqual([45, 44, 43, 42, 41]);
    expect(new Set(saved.map((p) => p.id)).size).toBe(SAVED_LIMIT);
  });

  it('counts the limit for each raid mode', () => {
    const of = (i: number, mode: 'solo' | 'union') => {
      const proposal = proposalOf(i);
      return { ...proposal, notes: { ...proposal.notes, mode } };
    };
    for (let i = 0; i <= SAVED_LIMIT; i++) saveProposal(of(i, 'union'), 's', 100 + i);
    for (let i = 0; i <= SAVED_LIMIT; i++) saveProposal(of(i, 'solo'), 's', 200 + i);
    const saved = getSavedProposals();
    expect(saved.filter((p) => p.mode === 'union')).toHaveLength(SAVED_LIMIT);
    expect(saved.filter((p) => p.mode === 'solo')).toHaveLength(SAVED_LIMIT);
    // 読み直しても、どちらのモードの分も残る
    const text = JSON.stringify({ version: 1, proposals: saved });
    expect(parseSavedProposals(text)).toEqual(saved);
    // 同じ中身でも、モードが違えば、残っていない
    expect(isProposalSaved(of(1, 'solo'), 's', saved)).toBe(true);
    expect(
      isProposalSaved(
        of(1, 'union'),
        's',
        saved.filter((p) => p.mode === 'solo'),
      ),
    ).toBe(false);
  });

  it('reads nothing from a broken text or another version, and skips a broken proposal', () => {
    saveProposal(proposalOf(), 's', 1);
    const good = getSavedProposals()[0]!;
    expect(parseSavedProposals(null)).toEqual([]);
    expect(parseSavedProposals('{')).toEqual([]);
    expect(parseSavedProposals(JSON.stringify({ version: 2, proposals: [good] }))).toEqual([]);
    const broken = [
      { ...good, id: 2, mode: 'other' },
      { ...good, id: 3, rows: [{ ...good.rows[0], members: ['x'] }] },
      { ...good, id: 4, total: null },
      // 枠の数が違う・置く編成の間で、同じニケが 2 度出る
      { ...good, id: 7, rows: [{ ...good.rows[0], members: [1, 2] }] },
      { ...good, id: 8, rows: [good.rows[0], { ...good.rows[0] }] },
      { ...good, id: 5, end: 'unknown' },
      { ...good, id: 6, directives: null },
      null,
      // 同じ名前の 2 件目
      good,
    ];
    expect(parseSavedProposals(JSON.stringify({ version: 1, proposals: [good, ...broken] }))).toEqual([good]);
  });

  it('keeps the enemy of each row when the rows have one, and skips a proposal whose enemy is broken', () => {
    const base = proposalOf();
    const rows = base.view.rows.map((r, i) => ({
      ...r,
      enemyKey: `key${i}`,
      enemy: { name: i === 0 ? 'ボス' : '射撃場', element: i === 0 ? ('Fire' as const) : null },
    }));
    const proposal = { ...base, notes: { ...base.notes, mode: 'union' as const }, view: { ...base.view, rows } };
    saveProposal(proposal, 'stamp', 1000);
    const text = localStorage.getItem(storageKeyOf('union'));
    const [read] = parseSavedProposals(text);
    expect(read!.rows.map((r) => r.enemy)).toEqual([
      { key: 'key0', name: 'ボス', element: 'Fire' },
      { key: 'key1', name: '射撃場', element: null },
    ]);
    // 行の敵が違えば、別の提案（もう一度残せる）
    expect(isProposalSaved(proposal, 'stamp', getSavedProposals())).toBe(true);
    const other = { ...proposal, view: { ...proposal.view, rows: rows.map((r) => ({ ...r, enemyKey: 'other' })) } };
    expect(isProposalSaved(other, 'stamp', getSavedProposals())).toBe(false);
    // 読めない敵
    expect(parseSavedProposals(text!.replace('"Fire"', '"Stone"'))).toEqual([]);
    expect(parseSavedProposals(text!.replace('"key0"', '0'))).toEqual([]);
  });

  it('keeps whether it was built with ownOnly, and reads a proposal saved without the field as not', () => {
    const proposal = proposalOf();
    const own = { ...proposal, notes: { ...proposal.notes, skillFilter: { kind: 'ownOnly' as const } } };
    saveProposal(own, 's', 1);
    const [good] = getSavedProposals();
    expect(good!.directives.ownOnly).toBe(true);
    // 指定が違えば、別の提案
    expect(isProposalSaved(proposal, 's', getSavedProposals())).toBe(false);
    const { ownOnly: _, ...old } = good!.directives;
    const read = parseSavedProposals(JSON.stringify({ version: 1, proposals: [{ ...good, directives: old }] }));
    expect(read[0]!.directives).toEqual({ ...old, ownOnly: false });
  });

  it('reads the list again when another tab wrote it, and tells when it cannot write', () => {
    saveProposal(proposalOf(1), 's', 1);
    // ほかのタブが、別の提案を書いた
    const other = { ...getSavedProposals()[0]!, id: 99, total: 999 };
    localStorage.setItem(KEY, JSON.stringify({ version: 1, proposals: [other] }));
    saveProposal(proposalOf(2), 's', 2);
    expect(getSavedProposals().map((p) => p.total)).toEqual([42, 999]);
    removeSavedProposal({ mode: 'solo', id: 99 });
    expect(getSavedProposals().map((p) => p.total)).toEqual([42]);
  });

  it('keeps the proposals of each raid mode under its own key, so a build that only knows solo cannot drop the others', () => {
    const base = proposalOf();
    const union = { ...base, notes: { ...base.notes, mode: 'union' as const } };
    saveProposal(base, 's', 1);
    saveProposal(union, 's', 2);
    expect(storageKeyOf('solo')).toBe(KEY);
    const stored = (mode: 'solo' | 'union') => parseSavedProposals(localStorage.getItem(storageKeyOf(mode)));
    expect(stored('solo').map((p) => p.mode)).toEqual(['solo']);
    expect(stored('union').map((p) => p.mode)).toEqual(['union']);
    // ソロレイドの提案だけを読み書きするビルドのタブが、ソロレイドの鍵を上書きした
    const solo = stored('solo')[0]!;
    localStorage.setItem(KEY, JSON.stringify({ version: 1, proposals: [{ ...solo, id: 50, total: 7 }] }));
    saveProposal(proposalOf(3), 's', 60);
    expect(getSavedProposals().map((p) => [p.mode, p.id])).toEqual([
      ['solo', 60],
      ['solo', 50],
      ['union', 2],
    ]);
    expect(stored('union').map((p) => p.id)).toEqual([2]);
  });

  it('keeps a proposal of each mode when they have the same name, and what could not be written when another key changes', () => {
    const base = proposalOf();
    const union = { ...base, notes: { ...base.notes, mode: 'union' as const } };
    saveProposal(union, 's', 30);
    // ソロレイドの鍵だけを読むタブが、同じ名前でソロレイドの提案を残した
    const solo = { ...getSavedProposals()[0]!, mode: 'solo' as const, id: 30 };
    localStorage.setItem(KEY, JSON.stringify({ version: 1, proposals: [solo] }));
    saveProposal(proposalOf(5), 's', 40);
    expect(getSavedProposals().map((p) => [p.mode, p.id])).toEqual([
      ['solo', 40],
      ['solo', 30],
      ['union', 30],
    ]);
    removeSavedProposal({ mode: 'solo', id: 30 });
    expect(getSavedProposals().map((p) => [p.mode, p.id])).toEqual([
      ['solo', 40],
      ['union', 30],
    ]);
    // ユニオンレイドの鍵に書けない間に残した提案は、ソロレイドの鍵がほかのタブで変わっても、一覧に残る
    const real = localStorage;
    const failing = new Proxy(real, {
      get: (target, name) =>
        name === 'setItem'
          ? (key: string, value: string) => {
              if (key === storageKeyOf('union')) throw new Error('full');
              target.setItem(key, value);
            }
          : (key: string) => target.getItem(key),
    });
    vi.stubGlobal('localStorage', failing);
    try {
      saveProposal({ ...union, extended: 0 }, 's', 50);
      expect(parseSavedProposals(localStorage.getItem(storageKeyOf('union'))).map((p) => p.id)).toEqual([30]);
      // ほかの鍵に書けなかったので、ソロレイドの鍵も書いていない
      localStorage.setItem(KEY, JSON.stringify({ version: 1, proposals: [{ ...solo, id: 45 }] }));
      saveProposal(proposalOf(6), 's', 60);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(getSavedProposals().map((p) => [p.mode, p.id])).toEqual([
      ['solo', 60],
      ['union', 50],
      ['solo', 45],
      ['union', 30],
    ]);
  });

  it('reads the proposals of another mode that were written under the solo key, and moves them on the next write', () => {
    const base = proposalOf();
    saveProposal({ ...base, notes: { ...base.notes, mode: 'union' as const } }, 's', 5);
    const [union] = getSavedProposals();
    resetSavedProposals();
    // 鍵を分ける前の保存: ソロレイドの鍵に、ユニオンレイドの提案もある
    localStorage.setItem(KEY, JSON.stringify({ version: 1, proposals: [{ ...union, id: 9 }] }));
    saveProposal(base, 's', 20);
    expect(getSavedProposals().map((p) => [p.mode, p.id])).toEqual([
      ['solo', 20],
      ['union', 9],
    ]);
    expect(parseSavedProposals(localStorage.getItem(KEY)).map((p) => p.id)).toEqual([20]);
    expect(parseSavedProposals(localStorage.getItem(storageKeyOf('union'))).map((p) => p.id)).toEqual([9]);
  });

  it('makes another stamp when the base or what the fixed parties hold changes', () => {
    const base = 'base';
    const stamp = proposalStamp(base, [[1, [{ resourceId: 3 }], 0]]);
    expect(proposalStamp(base, [[1, [{ resourceId: 3 }], 0]])).toBe(stamp);
    expect(proposalStamp(base, [[1, [{ resourceId: 4 }], 0]])).not.toBe(stamp);
    expect(proposalStamp(base, [])).not.toBe(stamp);
    expect(proposalStamp('base2', [[1, [{ resourceId: 3 }], 0]])).not.toBe(stamp);
    // 鍵の順が違っても、同じ要約
    expect(stableJson({ b: [{ d: 1, c: 2 }], a: null })).toBe(stableJson({ a: null, b: [{ c: 2, d: 1 }] }));
    expect(proposalStamp(base, [{ x: 1, y: 2 }])).toBe(proposalStamp(base, [{ y: 2, x: 1 }]));
  });
});
