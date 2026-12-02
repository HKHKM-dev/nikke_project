// @vitest-environment happy-dom
// 操作ログ（operationLog.ts）: 入れている間だけ、クリック・入力の変更・名前のあるキー（文字の入力は書かない）・ほかの処理の知らせを書く。
// 入り切りはブラウザに保存し、読み込んだときに保存どおりに始める。切っても記録は残り、消去で消える。行の数と画面への重ねは 1 フレームにまとめて直す
import { afterEach, describe, expect, it } from 'vitest';
import {
  clearOperationLog,
  getOperationLogState,
  installOperationLog,
  logOperation,
  operationLogText,
  setOperationLogOverlay,
  setOperationLogRecording,
} from './operationLog.ts';

const RECORDING_KEY = 'nikke-calc.debug.operationLog';

/** 見出しの後の行（先頭の経過秒は外す） */
function entries(): string[] {
  const text = operationLogText();
  const body = text.slice(text.indexOf('\n\n') + 2);
  return body === '' ? [] : body.split('\n').map((line) => line.replace(/^[\d.]+ /, ''));
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

afterEach(() => {
  setOperationLogRecording(false);
  setOperationLogOverlay(false);
  clearOperationLog();
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('操作ログ', () => {
  it('入れていないときは何も書かない', () => {
    document.body.innerHTML = '<button type="button">押す</button>';
    logOperation('センサー');
    document.querySelector('button')!.click();
    expect(entries()).toEqual([]);
  });

  it('入れると、クリック・変更・名前のあるキー・ほかの処理の知らせを書き、文字のキーは書かない', () => {
    document.body.innerHTML =
      '<button type="button" aria-label="設定"><span>絵</span></button>' +
      '<label><input type="checkbox" name="c" />操作ログ</label>' +
      '<label><textarea></textarea>メモ</label>';
    setOperationLogRecording(true);
    expect(getOperationLogState().recording).toBe(true);
    expect(localStorage.getItem(RECORDING_KEY)).toBe('1');
    // 中の絵を押しても、押せる部品（ボタン）の名前を書く
    document.querySelector('span')!.click();
    const box = document.querySelector('input')!;
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    // 文字を書く欄は、中身でなく文字の数だけ書く
    const memo = document.querySelector('textarea')!;
    memo.value = '秘密のメモ';
    memo.dispatchEvent(new Event('change', { bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    logOperation('持ち上げ');
    const lines = entries();
    expect(lines[0]).toMatch(/^操作ログ 開始/);
    expect(lines.slice(1)).toEqual([
      'クリック button「設定」',
      '変更 input「操作ログ」 = on',
      '変更 textarea「メモ」 = （5 文字）',
      'キー Escape -',
      '  持ち上げ',
    ]);
  });

  it('切ると書かなくなるが、それまでの記録は残る。消去で消える', () => {
    document.body.innerHTML = '<button type="button">押す</button>';
    setOperationLogRecording(true);
    setOperationLogRecording(false);
    expect(localStorage.getItem(RECORDING_KEY)).toBeNull();
    document.querySelector('button')!.click();
    expect(entries().at(-1)).toBe('操作ログ 終わり');
    clearOperationLog();
    expect(entries()).toEqual([]);
  });

  it('読み込んだとき、保存してあれば記録を始める', () => {
    localStorage.setItem(RECORDING_KEY, '1');
    installOperationLog();
    expect(getOperationLogState().recording).toBe(true);
  });

  it('行の数と画面への重ねは、次のフレームで直す', async () => {
    setOperationLogRecording(true);
    setOperationLogOverlay(true);
    logOperation('持ち上げ');
    await nextFrame();
    expect(getOperationLogState().count).toBe(2);
    const overlay = document.body.lastElementChild as HTMLElement;
    expect(overlay.getAttribute('aria-hidden')).toBe('true');
    expect(overlay.textContent).toContain('持ち上げ');
    setOperationLogOverlay(false);
    await nextFrame();
    expect(overlay.isConnected).toBe(false);
  });
});
