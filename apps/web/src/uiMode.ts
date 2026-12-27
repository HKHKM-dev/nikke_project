import { useEffect, useState } from 'react';
import { readStorage, writeStorage } from './storage.ts';

export type UiMode = 'classic' | 'modern' | 'cockpit';

export const UI_MODE_STORAGE_KEY = 'nikke-calc.ui-mode';

export const UI_MODE_LABEL: Record<UiMode, string> = {
  classic: 'クラシック',
  modern: 'モダン',
  cockpit: 'コックピット',
};

export function parseUiMode(value: string | null): UiMode {
  return value === 'modern' || value === 'cockpit' ? value : 'classic';
}

export function readUiMode(): UiMode {
  return parseUiMode(readStorage(UI_MODE_STORAGE_KEY));
}

/** クラシックのほかは、ルート要素の data-app-ui に表示の名前を付け、modern.css・cockpit.css（ページの背景と部品の色・形）を効かせる */
export function applyUiMode(mode: UiMode) {
  if (mode === 'classic') document.documentElement.removeAttribute('data-app-ui');
  else document.documentElement.setAttribute('data-app-ui', mode);
}

export function useUiMode(): [UiMode, (mode: UiMode) => void] {
  const [mode, setMode] = useState<UiMode>(readUiMode);

  // 読み込んだときの分は、最初の描画の前に main.tsx が当てている
  useEffect(() => {
    writeStorage(UI_MODE_STORAGE_KEY, mode);
    applyUiMode(mode);
  }, [mode]);

  return [mode, setMode];
}
