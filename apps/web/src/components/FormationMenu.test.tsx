// @vitest-environment happy-dom
// 右上の「編成」のメニュー（FormationMenu.tsx）: 保存・読み込み・削除と、利用者の保存を消さないこと
import type { BuildSnapshot } from '@nikke/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rosterOf, withCharacters } from '../__tests__/team.ts';
import { INITIAL_PARTIES, initialParties, partyOf, type PartiesChange } from '../parties.ts';
import { FORMATION_KEYS, formationOf } from '../savedFormations.ts';
import { INITIAL_TEAM_STATE, TEAM_FORMAT_VERSION } from '../team.ts';
import { FormationMenu } from './FormationMenu.tsx';

const KEY = FORMATION_KEYS.solo;
const index = [1, 2].map((resourceId) => ({ resourceId })) as never;
/** 部隊01 にニケ 1・2 を置いた編成 */
const formation = (name: string) => formationOf(name, INITIAL_PARTIES, withCharacters([1, 2]));
const store = (...list: unknown[]) => localStorage.setItem(KEY, JSON.stringify(list));
const storedNames = (key = KEY) =>
  (JSON.parse(localStorage.getItem(key) ?? '[]') as { name: string }[]).map((f) => f.name);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function open(parties = INITIAL_PARTIES, roster: BuildSnapshot | null = null) {
  const onApply = vi.fn<(next: PartiesChange) => void>();
  render(<FormationMenu team={INITIAL_TEAM_STATE} parties={parties} index={index} roster={roster} onApply={onApply} />);
  press('編成の保存');
  return onApply;
}
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const press = (name: string) => fireEvent.click(button(name));
const save = (name: string) => {
  fireEvent.change(screen.getByLabelText('編成の名前'), { target: { value: name } });
  press('保存');
};

it('上書きの確かめの後に入力を変えても、確かめた名前だけを上書きする', () => {
  open();
  save('A');
  save('A');
  fireEvent.change(screen.getByLabelText('編成の名前'), { target: { value: 'B' } });
  press('上書き');
  expect(button('A を削除')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'B を削除' })).toBeNull();
});

describe('利用者の保存を消さない', () => {
  it('一覧が壊れていたら、保存の欄を出さず、上書きしない', () => {
    localStorage.setItem(KEY, '{壊れた');
    open();
    expect(screen.getByText(/読めません/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '保存' })).toBeNull();
    expect(localStorage.getItem(KEY)).toBe('{壊れた');
  });

  it('開いた後に一覧が壊れても、上書きしない', () => {
    open();
    localStorage.setItem(KEY, '{壊れた');
    save('A');
    expect(localStorage.getItem(KEY)).toBe('{壊れた');
    expect(screen.getByText(/保存できませんでした/)).toBeTruthy();
  });

  it('開いた後にほかのタブが足した編成を、保存でも削除でも残す', () => {
    store(formation('A'));
    open();
    store(formation('A'), formation('ほかのタブ'));
    save('B');
    expect(storedNames()).toEqual(['A', 'ほかのタブ', 'B']);

    store(formation('A'), formation('B'), formation('もう 1 つ'));
    press('A を削除');
    press('消す');
    expect(storedNames()).toEqual(['B', 'もう 1 つ']);
  });

  it('ほかのタブが足した名前も、上書きの前に確かめる', () => {
    open();
    store(formation('A'));
    const before = localStorage.getItem(KEY);
    save('A');
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    press('やめる');
    expect(localStorage.getItem(KEY)).toBe(before);
  });

  it('ユニオンレイドの編成は、ソロレイドと別に保存する', () => {
    store(formation('ソロ'));
    open(initialParties('union'));
    expect(screen.queryByRole('button', { name: 'ソロ を削除' })).toBeNull();
    save('ユニオン');
    expect(storedNames()).toEqual(['ソロ']);
    expect(storedNames(FORMATION_KEYS.union)).toEqual(['ユニオン']);
  });
});

it('確かめてから、選んだ編成だけを削除する', () => {
  store(formation('A'), formation('B'));
  open();
  press('A を削除');
  expect(storedNames()).toEqual(['A', 'B']);
  press('消す');
  expect(storedNames()).toEqual(['B']);
  expect(screen.queryByRole('button', { name: 'A を削除' })).toBeNull();
  expect(button('B を削除')).toBeTruthy();
});

it('確かめてから、選んだ編成を育成状況の値で読み込んで閉じる', () => {
  store(formationOf('空', INITIAL_PARTIES, INITIAL_TEAM_STATE), formation('A'));
  const onApply = open(INITIAL_PARTIES, rosterOf({ 2: [4, 5, 6] }));
  press('A を読込');
  expect(onApply).not.toHaveBeenCalled();
  press('読込');
  expect(onApply).toHaveBeenCalledOnce();
  const { slots } = onApply.mock.calls[0]![0].team;
  expect(slots.map((s) => s.resourceId)).toEqual([1, 2, null, null, null]);
  expect(slots[1]!.skillLevels).toEqual({ skill1: 4, skill2: 5, burst: 6 });
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('読めない編成は、読み込めないが削除できる', () => {
  store({ ...formation('新しい版'), formatVersion: TEAM_FORMAT_VERSION + 1 }, formation('A'));
  open();
  expect(button('新しい版 を読込').disabled).toBe(true);
  expect(button('A を読込').disabled).toBe(false);
  press('新しい版 を削除');
  press('消す');
  expect(storedNames()).toEqual(['A']);
});

it('書けなかったら知らせ、打った名前を残す', () => {
  open();
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => {
      throw new Error('満杯');
    },
  });
  save('A');
  expect(screen.getByText(/保存できませんでした/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'A を削除' })).toBeNull();
  expect(screen.getByLabelText<HTMLInputElement>('編成の名前').value).toBe('A');
});

describe('部隊を空にする', () => {
  /** 部隊01 と 部隊02 にニケがいる状態で開く */
  function openFilled() {
    const parties = {
      ...INITIAL_PARTIES,
      parties: INITIAL_PARTIES.parties.map((p, i) =>
        i === 1 ? { ...p!, ...partyOf(withCharacters([2]), 'solo') } : p,
      ),
    };
    const onApply = vi.fn<(next: PartiesChange) => void>();
    render(
      <FormationMenu team={withCharacters([1])} parties={parties} index={index} roster={null} onApply={onApply} />,
    );
    press('編成の保存');
    return onApply;
  }
  const ids = ({ parties, team }: PartiesChange) => [
    team.slots.map((s) => s.resourceId).filter((id) => id !== null),
    parties.parties[1]!.slots.map((s) => s.resourceId).filter((id) => id !== null),
  ];

  it('選んでいる部隊だけを、確かめてから空にする', () => {
    const onApply = openFilled();
    press('部隊01を空にする');
    expect(onApply).not.toHaveBeenCalled();
    press('空にする');
    expect(ids(onApply.mock.calls[0]![0])).toEqual([[], [2]]);
  });

  it('全部隊を空にする', () => {
    const onApply = openFilled();
    press('全部隊を空にする');
    press('空にする');
    expect(ids(onApply.mock.calls[0]![0])).toEqual([[], []]);
  });
});

it('名前を変えると順番と中身はそのままで、ほかの編成と同じ名前にはしない', () => {
  store(formation('A'), formation('B'));
  open();
  const renameA = (to: string) => {
    fireEvent.change(screen.getByLabelText('A の新しい名前'), { target: { value: to } });
    press('決定');
  };
  press('A の名前変更');
  renameA('B');
  expect(screen.getByText('同じ名前の編成があります。')).toBeTruthy();
  renameA(' C ');
  expect(storedNames()).toEqual(['C', 'B']);
  expect(button('C を読込').disabled).toBe(false);
});

it('壊れた保存があっても、ダメージの計算つきでメニューが開き、部隊を空にできる', () => {
  vi.stubGlobal('fetch', () => new Promise(() => {}));
  localStorage.setItem(KEY, '{');
  render(
    <FormationMenu
      team={withCharacters([1])}
      parties={INITIAL_PARTIES}
      index={index}
      roster={null}
      onApply={() => {}}
      damage={{ masters: null, enemyMaster: null, baseUrl: '/' }}
    />,
  );
  press('編成の保存');
  expect(button('部隊01を空にする').disabled).toBe(false);
});
