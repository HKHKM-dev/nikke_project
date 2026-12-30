// @vitest-environment happy-dom
// どの表示（クラシック・モダン・コックピット）にも、選んでいる編成のバーストの撃つ順のボタンがあること
import { cleanup, configure, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { coreDataFetch } from '../__tests__/coreData.ts';
import { installFakeWorker } from '../__tests__/fakeWorker.ts';
import { App } from '../App.tsx';
import { UI_MODE_LABEL, UI_MODE_STORAGE_KEY } from '../uiMode.ts';

configure({ asyncUtilTimeout: 5000 });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it.each(Object.keys(UI_MODE_LABEL))('%s', async (mode) => {
  localStorage.setItem(UI_MODE_STORAGE_KEY, mode);
  installFakeWorker();
  vi.stubGlobal('fetch', coreDataFetch(import.meta.env.BASE_URL));
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'バースト順: オート' }));
  expect(screen.getByText('編成01のバースト順')).toBeTruthy();
});
