// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { INITIAL_PARTIES } from '../parties.ts';
import { INITIAL_TEAM_STATE } from '../team.ts';
import { FormationMenu } from './FormationMenu.tsx';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it('上書きの確かめの後に入力を変えても、確かめた名前だけを上書きする', () => {
  render(
    <FormationMenu team={INITIAL_TEAM_STATE} parties={INITIAL_PARTIES} index={[]} roster={null} onApply={vi.fn()} />,
  );
  fireEvent.click(screen.getByRole('button', { name: '編成の保存' }));
  const save = (name: string) => {
    fireEvent.change(screen.getByLabelText('編成の名前'), { target: { value: name } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
  };
  save('A');
  save('A');
  fireEvent.change(screen.getByLabelText('編成の名前'), { target: { value: 'B' } });
  fireEvent.click(screen.getByRole('button', { name: '上書き' }));
  expect(screen.getByRole('button', { name: 'A を削除' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'B を削除' })).toBeNull();
});
