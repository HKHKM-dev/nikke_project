const compactFormatter = new Intl.NumberFormat('ja-JP', { notation: 'compact', maximumFractionDigits: 2 });

/** ダメージの短い表記（「21.01億」「1179.06万」） */
export function formatCompact(value: number): string {
  return compactFormatter.format(value);
}

/**
 * 画面のダメージの値。値が無い（計算中で前の結果も無い・エラー・空）か、ちょうど 0 なら「—」。丸めて 0 になる値は「0」のまま出す
 */
export function formatDamage(value: number | null): string {
  return value === null || value === 0 ? '—' : formatCompact(value);
}

/** 基準との差（％。「+12.3%」「-4.5%」）。基準が無い（null・0）なら「—」 */
export function percentDiff(value: number, base: number | null): string {
  if (base === null || base === 0) return '—';
  const p = ((value - base) / base) * 100;
  return `${p >= 0 ? '+' : ''}${p.toFixed(1)}%`;
}
