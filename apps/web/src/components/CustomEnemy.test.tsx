// @vitest-environment happy-dom
// 敵情報の枠の敵の選び方（射撃場・ボス・カスタム。plan/design-union-raid.md 10.2 節・plan/design-union-raid-presets.md 3 節）と、
// スロットの詳細設定の射撃条件の欄
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadEnemyMaster, withBoss } from '../__tests__/team.ts';
import { bossGroupOf, enemyMasterForMode } from '../parties.ts';
import {
  emptySlot,
  initialTeamState,
  resolveEnemy,
  type Downtime,
  type ManualConditionFields,
  type SlotState,
  type TeamEnemyPart,
} from '../team.ts';
import { NotesSummary } from './NotesSummary.tsx';
import { SlotOptions } from './SlotOptions.tsx';
import { TeamSettingsForm } from './TeamSettingsForm.tsx';

afterEach(cleanup);

const master = enemyMasterForMode(loadEnemyMaster(), 'union')!;
const SINISTER = { defence: 11607, element: 'Water' as const, hasCore: true };

/** ユニオンレイドのモードの敵情報の枠。loaded = false は、敵のデータの読み込み前 */
function form(over: Partial<TeamEnemyPart> = {}, loaded = true) {
  const team = { ...initialTeamState(), ...over };
  const dispatch = vi.fn();
  const enemies = loaded ? master : null;
  render(
    <TeamSettingsForm
      enemy={resolveEnemy(team, enemies)}
      bossGroup={bossGroupOf(enemies, 'union')}
      fixedSpec={team.fixedSpec}
      consoleInput={team.console}
      synchroLevel={team.synchroLevel}
      durationSeconds={team.durationSeconds}
      rangeJump={team.rangeJump}
      rosterCommon={null}
      dispatch={dispatch}
    />,
  );
  return dispatch;
}

describe('敵情報の枠のカスタムの敵', () => {
  it('射撃場の敵では、防御力とコアの欄を出さず、敵の選択で選び方を変える', () => {
    const dispatch = form();
    expect(screen.queryByLabelText('防御力')).toBeNull();
    expect(screen.queryByLabelText('コア')).toBeNull();
    fireEvent.change(screen.getByLabelText('敵'), { target: { value: 'custom' } });
    expect(dispatch).toHaveBeenCalledWith({ type: 'setEnemyKind', enemyKind: 'custom' });
    fireEvent.click(screen.getByRole('button', { name: '詳細設定' }));
    expect(screen.getByLabelText('ジャンプ移動')).toBeTruthy();
  });

  it('カスタムの敵では、防御力・属性・コアを変えてもほかの値を残し、ジャンプ移動の欄を出さない', () => {
    const enemy = { defence: 11607, element: 'Wind' as const, hasCore: true };
    const dispatch = form({ enemyKind: 'custom', enemy });
    fireEvent.click(screen.getByRole('button', { name: '詳細設定' }));
    fireEvent.change(screen.getByLabelText('防御力'), { target: { value: '12181' } });
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'setEnemy', enemy: { ...enemy, defence: 12181 } });
    fireEvent.change(screen.getByLabelText('コア'), { target: { value: 'no' } });
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'setEnemy', enemy: { ...enemy, hasCore: false } });
    fireEvent.change(screen.getByLabelText('属性'), { target: { value: '' } });
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'setEnemy', enemy: { ...enemy, element: null } });
    expect(screen.getByLabelText('戦闘時間（秒）')).toBeTruthy();
    expect(screen.queryByLabelText('ジャンプ移動')).toBeNull();
  });
});

describe('敵情報の枠のボス', () => {
  const options = () => [...screen.getByLabelText<HTMLSelectElement>('敵').options].map((o) => o.textContent);

  it('選択欄に、射撃場・ボス（グループ）・カスタムを出し、ボスを選ぶと、その値の写しを送る', () => {
    const dispatch = form();
    expect(options()).toEqual([
      '射撃場BigArms',
      'シニスター',
      'リビルドスプーキー',
      'モダニア',
      'マザーホエール',
      'ヘビーメタル',
      'カスタム',
    ]);
    expect(screen.getByRole('group', { name: 'ユニオンレイド（ハード）' })).toBeTruthy();
    expect(screen.queryByText(/射撃条件（コア命中率/)).toBeNull();
    fireEvent.change(screen.getByLabelText('敵'), { target: { value: 'boss:union-hard-sinister' } });
    expect(dispatch).toHaveBeenCalledWith({
      type: 'selectBoss',
      boss: { id: 'union-hard-sinister', values: SINISTER },
    });
  });

  it('ボスでは、敵のデータの値を欄に出し、書き換えるとその値を元に送る（カスタムに切り替わる）。射撃条件の注意を出す', () => {
    const dispatch = form(withBoss(initialTeamState(), master, 'union-hard-sinister'));
    expect(screen.getByLabelText<HTMLSelectElement>('敵').value).toBe('boss:union-hard-sinister');
    fireEvent.click(screen.getByRole('button', { name: '詳細設定' }));
    expect(screen.getByLabelText<HTMLInputElement>('防御力').value).toBe('11607');
    expect(screen.getByLabelText<HTMLSelectElement>('属性').value).toBe('Water');
    expect(screen.getByText(/射撃条件（コア命中率.*各スロットの詳細設定/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('コア'), { target: { value: 'no' } });
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'setEnemy', enemy: { ...SINISTER, hasCore: false } });
    expect(screen.queryByLabelText('ジャンプ移動')).toBeNull();
  });

  it('敵のデータの読み込み前は、選んであるボスだけを選択欄に出し、写しの値を欄に出す', () => {
    const copy = { defence: 123, element: 'Iron' as const, hasCore: false };
    form({ enemyKind: 'boss', enemyBoss: { id: 'union-hard-sinister', values: copy } }, false);
    expect(options()).toEqual(['射撃場BigArms', 'ボス', 'カスタム']);
    expect(screen.getByLabelText<HTMLSelectElement>('敵').value).toBe('boss:union-hard-sinister');
    fireEvent.click(screen.getByRole('button', { name: '詳細設定' }));
    expect(screen.getByLabelText<HTMLInputElement>('防御力').value).toBe('123');
  });

  it('敵のデータに無いボスは、写しの値のカスタムの敵として出す', () => {
    const copy = { defence: 123, element: 'Iron' as const, hasCore: false };
    const dispatch = form({ enemyKind: 'boss', enemyBoss: { id: 'gone', values: copy } });
    expect(screen.getByLabelText<HTMLSelectElement>('敵').value).toBe('custom');
    fireEvent.click(screen.getByRole('button', { name: '詳細設定' }));
    fireEvent.change(screen.getByLabelText('防御力'), { target: { value: '456' } });
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'setEnemy', enemy: { ...copy, defence: 456 } });
  });
});

describe('ニケの Lv を固定するボス（plan/design-solo-raid-presets.md 2 節）', () => {
  const all = loadEnemyMaster();
  const synchro = () => screen.getByLabelText<HTMLInputElement>('シンクロ LV');
  const show = (id: string, fixedSpec = false) => {
    const team = withBoss({ ...initialTeamState(), fixedSpec }, all, id);
    render(
      <TeamSettingsForm
        enemy={resolveEnemy(team, all)}
        bossGroup={bossGroupOf(all, 'solo')}
        fixedSpec={team.fixedSpec}
        consoleInput={team.console}
        synchroLevel={team.synchroLevel}
        durationSeconds={team.durationSeconds}
        rangeJump={team.rangeJump}
        rosterCommon={null}
        dispatch={vi.fn()}
      />,
    );
  };

  it('シンクロ LV の欄に固定の LV を出して押せなくし、固定中であることを知らせる', () => {
    show('solo-challenge-goddess-of-victory');
    expect(synchro().value).toBe('400');
    expect(synchro().readOnly).toBe(true);
    expect(screen.getByText(/このボスでは LV400 に固定して計算します/)).toBeTruthy();
    expect(screen.getByRole('option', { name: '勝利の女神（風圧）' })).toBeTruthy();
  });

  it('スペック固定が優先し、Lv を固定しないボスではシンクロ LV を出す', () => {
    show('solo-challenge-goddess-of-victory', true);
    expect(screen.queryByText(/に固定して計算します/)).toBeNull();
    cleanup();
    show('union-hard-sinister');
    expect(synchro().value).toBe(String(initialTeamState().synchroLevel));
    expect(synchro().readOnly).toBe(false);
  });
});

describe('ダメージが入らない・減る時間の欄（plan/design-boss-downtime-input.md 7.1 節）', () => {
  const row: Downtime = { start: 56, seconds: 2, kind: 'untargetable' };
  const late: Downtime = { start: 200, seconds: 9, kind: 'untargetable' };

  it('射撃場の敵では出さず、ボスでは行を足せる', () => {
    form();
    fireEvent.click(screen.getByRole('button', { name: '詳細設定' }));
    expect(screen.queryByRole('group', { name: 'ダメージが入らない・減る時間' })).toBeNull();
    cleanup();
    const dispatch = form(withBoss(initialTeamState(), master, 'union-hard-sinister'));
    fireEvent.click(screen.getByRole('button', { name: '詳細設定' }));
    fireEvent.click(screen.getByRole('button', { name: '＋ 追加' }));
    expect(dispatch).toHaveBeenLastCalledWith({
      type: 'setDowntimes',
      downtimes: [{ start: 60, seconds: 10, kind: 'untargetable' }],
    });
  });

  it('行を書き換え・消せて、残り時間と、閉じたボタンの合計の秒数を出す', () => {
    const dispatch = form({ enemyKind: 'custom', downtimes: [row, late] });
    fireEvent.click(screen.getByRole('button', { name: '詳細設定（撃てない 2 秒）' }));
    expect(screen.getByText('残り 2:04')).toBeTruthy();
    expect(screen.getByText('戦闘時間の後')).toBeTruthy();
    // 戦闘時間より後の行は、欄を通っても丸めない
    fireEvent.blur(screen.getByLabelText('2 行目の始まり'));
    expect(dispatch).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('2 行目の始まり'), { target: { value: '61' } });
    expect(dispatch).toHaveBeenLastCalledWith({
      type: 'setDowntimes',
      downtimes: [row, { ...late, start: 61 }],
    });
    fireEvent.click(screen.getByRole('button', { name: '2 行目を消す' }));
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'setDowntimes', downtimes: [row] });
  });

  it('種類を選べて、コードバリアでは通る属性（初めは敵の弱点）も選べる', () => {
    const boss = withBoss(initialTeamState(), master, 'union-hard-mother-whale');
    const dispatch = form({ ...boss, downtimes: [row] });
    fireEvent.click(screen.getByRole('button', { name: '詳細設定（撃てない 2 秒）' }));
    expect(screen.queryByLabelText('1 行目のバリアを通る属性')).toBeNull();
    fireEvent.change(screen.getByLabelText('1 行目の種類'), { target: { value: 'barrier' } });
    const barrier: Downtime = { start: 56, seconds: 2, kind: 'barrier', passes: 'Iron' };
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'setDowntimes', downtimes: [barrier] });
    cleanup();
    const next = form({ ...boss, downtimes: [barrier] });
    fireEvent.click(screen.getByRole('button', { name: '詳細設定（バリア 2 秒）' }));
    fireEvent.change(screen.getByLabelText('1 行目のバリアを通る属性'), { target: { value: 'Wind' } });
    expect(next).toHaveBeenLastCalledWith({ type: 'setDowntimes', downtimes: [{ ...barrier, passes: 'Wind' }] });
  });

  it('受けるダメージが減る行では、防御率の増加（初めは 60%）を入れられ、倍率を出す', () => {
    const dispatch = form({ enemyKind: 'custom', downtimes: [row] });
    fireEvent.click(screen.getByRole('button', { name: '詳細設定（撃てない 2 秒）' }));
    fireEvent.change(screen.getByLabelText('1 行目の種類'), { target: { value: 'damageReduction' } });
    const reduction: Downtime = { start: 56, seconds: 2, kind: 'damageReduction', percent: 60 };
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'setDowntimes', downtimes: [reduction] });
    cleanup();
    const next = form({ enemyKind: 'custom', downtimes: [reduction] });
    fireEvent.click(screen.getByRole('button', { name: '詳細設定（ダメージ減 2 秒）' }));
    expect(screen.getByText(/0\.4 倍/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/防御率/), { target: { value: '30' } });
    expect(next).toHaveBeenLastCalledWith({ type: 'setDowntimes', downtimes: [{ ...reduction, percent: 30 }] });
  });

  it('未対応の一覧に、行を入れたときだけ、その種類の注記を出し、ジャンプの注記は出さない', () => {
    const jump = { level: 'approx' as const, code: 'enemy-untargetable', message: { ja: 'ジャンプの文', en: '' } };
    const notes = (over: Partial<TeamEnemyPart>) => {
      cleanup();
      const enemy = resolveEnemy({ ...initialTeamState(), ...over }, master);
      render(<NotesSummary slots={[]} enemyNotes={[jump]} enemy={enemy} />);
    };
    notes({ enemyKind: 'custom', downtimes: [row] });
    expect(screen.getByText(/減る時間は手入力/)).toBeTruthy();
    expect(screen.getByText(/隠れている間のスキルのダメージも入らない/)).toBeTruthy();
    expect(screen.queryByText(/コードバリアは、選んだ属性/)).toBeNull();
    expect(screen.queryByText(/ジャンプの文/)).toBeNull();
    notes({ enemyKind: 'custom', downtimes: [{ ...row, kind: 'barrier', passes: 'Iron' }] });
    expect(screen.getByText(/コードバリアは、選んだ属性の攻撃.*仮説/)).toBeTruthy();
    expect(screen.queryByText(/隠れている間のスキル/)).toBeNull();
    notes({ enemyKind: 'custom', downtimes: [{ ...row, kind: 'damageReduction', percent: 60 }] });
    expect(screen.getByText(/防御率 N% 増加.*仮説/)).toBeTruthy();
    notes({ enemyKind: 'custom' });
    expect(screen.queryByText(/減る時間/)).toBeNull();
    notes({});
    expect(screen.getByText(/ジャンプの文/)).toBeTruthy();
  });
});

describe('スロットの詳細設定の射撃条件', () => {
  function options(manualCondition: ManualConditionFields, slot: SlotState = emptySlot()) {
    const dispatch = vi.fn();
    render(
      <SlotOptions
        slotIndex={1}
        slot={slot}
        usesHpRatio={false}
        manualCondition={manualCondition}
        dispatch={dispatch}
      />,
    );
    return dispatch;
  }

  it('射撃場の敵では出さない', () => {
    options(null);
    expect(screen.queryByLabelText('コア命中率（%）')).toBeNull();
    expect(screen.queryByLabelText('弾丸命中率（%）')).toBeNull();
    expect(screen.queryByLabelText('距離ボーナス')).toBeNull();
  });

  it('カスタムの敵では、スロットの射撃条件を出して書き換える', () => {
    const slot = { ...emptySlot(), condition: { coreHitRate: 0.3, distanceBonus: true } };
    const dispatch = options({ hasCore: true }, slot);
    expect(screen.getByLabelText<HTMLInputElement>('コア命中率（%）').value).toBe('30');
    // 弾丸命中率の欠落は 100%
    expect(screen.getByLabelText<HTMLInputElement>('弾丸命中率（%）').value).toBe('100');
    fireEvent.change(screen.getByLabelText('コア命中率（%）'), { target: { value: '10' } });
    expect(dispatch).toHaveBeenLastCalledWith({
      type: 'setSlotCondition',
      index: 1,
      condition: { coreHitRate: 0.1, distanceBonus: true },
    });
    fireEvent.change(screen.getByLabelText('弾丸命中率（%）'), { target: { value: '80' } });
    expect(dispatch).toHaveBeenLastCalledWith({
      type: 'setSlotCondition',
      index: 1,
      condition: { coreHitRate: 0.3, distanceBonus: true, hitRate: 0.8 },
    });
    fireEvent.click(screen.getByLabelText('距離ボーナス'));
    expect(dispatch).toHaveBeenLastCalledWith({
      type: 'setSlotCondition',
      index: 1,
      condition: { coreHitRate: 0.3, distanceBonus: false },
    });
  });

  it('コアの無い敵では、コア命中率の欄を出さない', () => {
    options({ hasCore: false });
    expect(screen.queryByLabelText('コア命中率（%）')).toBeNull();
    expect(screen.getByLabelText('弾丸命中率（%）')).toBeTruthy();
  });
});
