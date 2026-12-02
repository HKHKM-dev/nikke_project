// @vitest-environment happy-dom
// 設定の「デバッグ」の欄（DebugSettings.tsx）: 操作ログを入れると、画面に出す・コピー・消去を出す。
// コピーできなかったときは、記録を欄に出して手で写してもらう
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearOperationLog, setOperationLogOverlay, setOperationLogRecording } from '../operationLog.ts';
import { DebugSettings } from './DebugSettings.tsx';

const nextFrame = () => act(() => new Promise((resolve) => requestAnimationFrame(resolve)));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  act(() => {
    setOperationLogRecording(false);
    setOperationLogOverlay(false);
    clearOperationLog();
  });
  localStorage.clear();
});

describe('DebugSettings', () => {
  it('操作ログを入れると、行の数とコピー・消去を出す', async () => {
    render(<DebugSettings />);
    expect(screen.queryByRole('button', { name: 'コピー' })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: '操作ログ' }));
    await nextFrame();
    expect(screen.getByRole('checkbox', { name: '画面に出す' })).toBeTruthy();
    expect(screen.getByText(/^\d+ 行$/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '消去' }));
    await nextFrame();
    expect(screen.getByText('0 行')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'コピー' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('コピーできたら知らせ、できなかったら記録を欄に出す', async () => {
    render(<DebugSettings />);
    fireEvent.click(screen.getByRole('checkbox', { name: '操作ログ' }));
    await nextFrame();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'コピー' })));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('操作ログ 開始'));
    expect(screen.getByText('コピーしました')).toBeTruthy();

    writeText.mockRejectedValue(new Error('denied'));
    document.execCommand = vi.fn().mockReturnValue(false);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'コピー' })));
    expect(screen.getByText(/コピーできませんでした/)).toBeTruthy();
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toContain('操作ログ 開始');
  });
});
