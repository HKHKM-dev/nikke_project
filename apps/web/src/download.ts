/** 書き出しの URL を無効にするまでの時間（ミリ秒） */
export const REVOKE_DELAY_MS = 60_000;

// 文字列をファイルにしてブラウザに落とす（育成状況・読めなかった編成の保存の書き出し）
export function downloadText(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  // すぐ無効にすると、保存を遅れて始めるブラウザで書き出しが失敗しうる
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}
