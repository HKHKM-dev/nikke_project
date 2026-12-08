// HUD の総ダメージの数字の塊の純粋な部分（穴の数・数字の並びの選び方）。hud.ts が使い、hud-glyph.test.ts でテストする。録画は読まない。

/** 2 値の画の連結成分（前景は 8 近傍でつなぐ） */
export type Component = { minX: number; maxX: number; minY: number; maxY: number; pixels: [number, number][] };

/**
 * 成分の穴（外とつながらない背景の塊。背景は 4 近傍でつなぐ）のうち、minArea px 以上のものの数。
 * 0 は 1 個、8 は 2 個で、見本との照合で分けにくい 0 と 8 を分けるのに使う（V-0299）
 */
export function holes(c: Component, minArea = 1): number {
  // 外枠を 1px 足し、外の背景を 1 つの塊にする
  const w = c.maxX - c.minX + 3;
  const h = c.maxY - c.minY + 3;
  const fg = new Uint8Array(w * h);
  for (const [x, y] of c.pixels) fg[(y - c.minY + 1) * w + (x - c.minX + 1)] = 1;
  const seen = new Uint8Array(w * h);
  let count = 0;
  for (let start = 0; start < w * h; start++) {
    if (fg[start] || seen[start]) continue;
    let area = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length > 0) {
      const i = stack.pop()!;
      area++;
      const x = i % w;
      const y = (i - x) / w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j >= 0 && !fg[j] && !seen[j]) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    // 左上の画素から始まる最初の塊は外の背景
    if (start > 0 && area >= minArea) count++;
  }
  return count;
}

/** 数字の並びの 1 つの塊 */
export type Glyph = { kind: 'digit' | 'comma'; c: Component };

/** 画面ごとの、数字とカンマの見分け方（hud.ts の Screen） */
export type GlyphRules = {
  /** 数字の塊の幅の上限（数字の高さに対する比） */
  digitMaxAspect: number;
  /** カンマとみなす塊の高さの下限と幅の上限（数字の高さに対する比） */
  commaMinHeight: number;
  commaMaxWidth: number;
  /** 数値の並びの端のカンマを外し、並びが切り出しの中央にあることを確かめる（パネルの後ろを演出が通る画面） */
  centered: boolean;
};

/** 数値の並びの中心が、切り出しの中央から外れてよい幅（数字の高さに対する比。読めた並びのずれは 2px 以内。V-0934） */
const CENTER_TOLERANCE = 0.2;

/** いちばん多い高さ（10px 以上の塊のうち。同数なら高いほう）。無ければ null */
function modeHeight(heights: number[]): number | null {
  const tall = heights.filter((h) => h >= 10);
  if (tall.length === 0) return null;
  const mode = new Map<number, number>();
  for (const h of tall) mode.set(h, (mode.get(h) ?? 0) + 1);
  return [...mode.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]![0];
}

/**
 * 数字の並び（左から）。digitHeight が分かっていれば高さで数字とカンマを分け、互いに近い塊のうち数字の最も多いものを取る。
 * 分からない（見本を作るとき）なら、いちばん多い高さを数字の高さとみなす。
 * rules.centered のときは並びの端のカンマを外し、frameWidth があれば並びの中心が frameWidth の中央から外れたものを捨てる
 * （frameWidth が null なら中心を確かめない）
 */
export function glyphs(
  cs: readonly Component[],
  digitHeight: number | null,
  rules: GlyphRules,
  frameWidth: number | null,
): Glyph[] {
  const dh = digitHeight ?? modeHeight(cs.map((c) => c.maxY - c.minY + 1));
  if (dh === null) return [];
  const out: Glyph[] = [];
  for (const c of cs) {
    const h = c.maxY - c.minY + 1;
    const w = c.maxX - c.minX + 1;
    if (h >= dh * 0.8 && h <= dh * 1.2 && w <= dh * rules.digitMaxAspect) out.push({ kind: 'digit', c });
    else if (
      h >= Math.max(2, dh * rules.commaMinHeight) &&
      h <= dh * 0.5 &&
      w <= dh * rules.commaMaxWidth &&
      c.pixels.length >= 3
    )
      out.push({ kind: 'comma', c });
  }
  out.sort((a, b) => a.c.minX + a.c.maxX - (b.c.minX + b.c.maxX));
  // 互いに近い（間が数字の高さより狭い）塊ごとに分け、数字の多いものを取る
  const groups: Glyph[][] = [];
  for (const g of out) {
    const last = groups.at(-1);
    if (last && g.c.minX - last.at(-1)!.c.maxX <= dh) last.push(g);
    else groups.push([g]);
  }
  const digitsIn = (gs: Glyph[]) => gs.filter((g) => g.kind === 'digit').length;
  const best = groups.sort((a, b) => digitsIn(b) - digitsIn(a))[0] ?? [];
  if (!rules.centered) return best;
  // 数字の並びの外（左右の端）にあるカンマの大きさの塊は、パネルの後ろの演出なので外す
  const from = best.findIndex((g) => g.kind === 'digit');
  if (from < 0) return [];
  const trimmed = best.slice(from, best.findLastIndex((g) => g.kind === 'digit') + 1);
  // 数値はパネルの中央にそろう。中央から外れた並びは、ポップアップに隠れて一部だけ読めたものなので捨てる
  if (frameWidth === null) return trimmed;
  const center = (trimmed[0]!.c.minX + trimmed.at(-1)!.c.maxX) / 2;
  return Math.abs(center - frameWidth / 2) <= dh * CENTER_TOLERANCE ? trimmed : [];
}
