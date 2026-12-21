// 中遠の照準とコアのずれを読む部品（core-offset.ts が使う。plan/design-midfar-core-offset.md 3.1 節）。
// リロードの間は照準が止まり、輪の中にコアが赤い点で見える。そのコアを、的の胴の照合で撃ち終わり（照準が止まった
// 最初のコマ）へさかのぼってつなぎ、止まった照準との差をマガジンごとのずれにする。
import { isCoreRed, median, pixel, type Aim, type Rgb } from './aim-lib.ts';

export type Pt = { x: number; y: number };

// ---------------------------------------------------------------------------------------------------------------------
// リロードの区間

/** 照準が止まっているとみなす、隣のコマとの差（px） */
export const FROZEN_EPS = 0.5;
/** リロードとみなす、止まったコマの続きの長さ（f） */
export const FROZEN_MIN = 20;

/** 照準が前のコマから止まっているか（x・y とも FROZEN_EPS 以下の差） */
export function isStill(a: Pt | null, b: Pt | null): boolean {
  return !!a && !!b && Math.abs(a.x - b.x) <= FROZEN_EPS && Math.abs(a.y - b.y) <= FROZEN_EPS;
}

// ---------------------------------------------------------------------------------------------------------------------
// 輪の中のコアの点

/** 輪の線から内側に空ける幅（px） */
export const RING_MARGIN = 3;
/** 赤さの山の周りで重心を取る半径（px） */
export const PEAK_R = 5;
/** コアの点とみなす、山の周りのコアの赤（isCoreRed）の画素の数の下限 */
export const DOT_MIN = 6;
/** MG の赤い「×」の印の位置（中心から斜めに px。aim-lib.ts の refineRing と同じ） */
export const X_MARK = 8.5;

export type Dot = Pt & { n: number };

const redness = (img: Rgb, x: number, y: number): number => {
  const [r, g, b] = pixel(img, x, y);
  return Math.max(0, r - Math.max(g, b));
};

/** 赤い「×」の印が（薄れかけも含めて）残っているか: 斜め 4 か所のうち 2 か所以上で赤さが 45 以上 */
export function xMarkVisible(img: Rgb, aim: Pt): boolean {
  let n = 0;
  for (const [sx, sy] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ] as const)
    if (redness(img, Math.round(aim.x + sx * X_MARK), Math.round(aim.y + sy * X_MARK)) >= 45) n += 1;
  return n >= 2;
}

/**
 * 止まった照準の輪の内側（半径 aim.size − RING_MARGIN）で、赤さ（R − max(G,B)）を 5×5 の箱で 2 回ぼかした山の
 * 頂点を探し、頂点から PEAK_R の中の赤さの重心をコアの点とする。コアの赤い光は広く薄いことがあるので、塊の全体ではなく
 * 山の頂点の周りだけを使う。頂点の周りのコアの赤の画素が DOT_MIN 未満なら null。
 * 輪の内側だけを見るので、照準の右の赤い文字と腕の赤い円盤は入らない。赤い「×」の印は呼ぶ側で除く（xMarkVisible）。
 */
export function findDot(img: Rgb, aim: Pick<Aim, 'x' | 'y' | 'size'>): Dot | null {
  const rIn = aim.size - RING_MARGIN;
  const x0 = Math.max(0, Math.floor(aim.x - rIn));
  const y0 = Math.max(0, Math.floor(aim.y - rIn));
  const w = Math.min(img.w - 1, Math.ceil(aim.x + rIn)) - x0 + 1;
  const h = Math.min(img.h - 1, Math.ceil(aim.y + rIn)) - y0 + 1;
  const inside = (x: number, y: number): boolean => Math.hypot(x + x0 - aim.x, y + y0 - aim.y) <= rIn;
  let m = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside(x, y)) m[y * w + x] = redness(img, x + x0, y + y0);
  for (let pass = 0; pass < 2; pass++) {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx >= 0 && yy >= 0 && xx < w && yy < h) s += m[yy * w + xx]!;
          }
        out[y * w + x] = s / 25;
      }
    m = out;
  }
  let bi = -1;
  for (let i = 0; i < w * h; i++) if (inside(i % w, Math.floor(i / w)) && (bi < 0 || m[i]! > m[bi]!)) bi = i;
  if (bi < 0) return null;
  const px = (bi % w) + x0;
  const py = Math.floor(bi / w) + y0;
  let sx = 0;
  let sy = 0;
  let sw = 0;
  let n = 0;
  for (let y = py - PEAK_R; y <= py + PEAK_R; y++)
    for (let x = px - PEAK_R; x <= px + PEAK_R; x++) {
      if (x < 0 || y < 0 || x >= img.w || y >= img.h) continue;
      if (Math.hypot(x - px, y - py) > PEAK_R || Math.hypot(x - aim.x, y - aim.y) > rIn) continue;
      const v = redness(img, x, y);
      sx += x * v;
      sy += y * v;
      sw += v;
      if (isCoreRed(...pixel(img, x, y))) n += 1;
    }
  if (n < DOT_MIN || sw === 0) return null;
  return { x: sx / sw, y: sy / sw, n };
}

// ---------------------------------------------------------------------------------------------------------------------
// 胴の照合

/**
 * 照合に使う窓（止まった照準の中心からの相対の px）。輪の上の、的の胴と腕の付け根。照準に付いて動かない表示
 * （左の残弾の枠・右の赤い文字・下のリロードのバー）は、輪の高さとその下にあるので入れない。
 */
export const BODY_WIN = { x0: -110, x1: 110, y0: -110, y1: -40 };
/** 探すずれの範囲（±px） */
export const SHIFT_MAX = 20;

/** 窓の灰色の値（3 チャンネルの和）。窓は画像の端で切る */
export function grayWindow(
  img: Rgb,
  c: Pt,
  win = BODY_WIN,
  pad = SHIFT_MAX,
): { data: Float32Array; w: number; h: number; ox: number; oy: number } {
  const ox = Math.round(c.x) + win.x0 - pad;
  const oy = Math.round(c.y) + win.y0 - pad;
  const w = win.x1 - win.x0 + 1 + 2 * pad;
  const h = win.y1 - win.y0 + 1 + 2 * pad;
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = Math.min(img.w - 1, Math.max(0, ox + x));
      const sy = Math.min(img.h - 1, Math.max(0, oy + y));
      const i = (sy * img.w + sx) * 3;
      data[y * w + x] = img.data[i]! + img.data[i + 1]! + img.data[i + 2]!;
    }
  }
  return { data, w, h, ox, oy };
}

/**
 * a の窓（中央の、パッドを除いた部分）が、b の中でどれだけ動いたか（b − a。px）。
 * 平均を引いた差の絶対値の和が最小の整数のずれを取り、両隣との放物線で 1px より細かくする。
 * a と b は同じ中心・同じ大きさで grayWindow したもの。
 */
export function matchShift(
  a: ReturnType<typeof grayWindow>,
  b: ReturnType<typeof grayWindow>,
  pad = SHIFT_MAX,
): Pt & { cost: number } {
  const tw = a.w - 2 * pad;
  const th = a.h - 2 * pad;
  const mean = (g: typeof a, dx: number, dy: number): number => {
    let s = 0;
    for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) s += g.data[(pad + dy + y) * g.w + pad + dx + x]!;
    return s / (tw * th);
  };
  const ma = mean(a, 0, 0);
  const size = 2 * pad + 1;
  const cost = new Float64Array(size * size);
  for (let dy = -pad; dy <= pad; dy++) {
    for (let dx = -pad; dx <= pad; dx++) {
      const mb = mean(b, dx, dy);
      let s = 0;
      for (let y = 0; y < th; y++) {
        const ra = (pad + y) * a.w + pad;
        const rb = (pad + dy + y) * b.w + pad + dx;
        for (let x = 0; x < tw; x++) s += Math.abs(a.data[ra + x]! - ma - (b.data[rb + x]! - mb));
      }
      cost[(dy + pad) * size + dx + pad] = s / (tw * th);
    }
  }
  let bi = 0;
  for (let i = 1; i < cost.length; i++) if (cost[i]! < cost[bi]!) bi = i;
  const bx = bi % size;
  const by = Math.floor(bi / size);
  const sub = (l: number | undefined, c: number, r: number | undefined): number => {
    if (l === undefined || r === undefined) return 0;
    const den = l - 2 * c + r;
    return den > 0 ? (0.5 * (l - r)) / den : 0;
  };
  const c = cost[bi]!;
  const fx = sub(bx > 0 ? cost[bi - 1] : undefined, c, bx < size - 1 ? cost[bi + 1] : undefined);
  const fy = sub(by > 0 ? cost[bi - size] : undefined, c, by < size - 1 ? cost[bi + size] : undefined);
  return { x: bx - pad + fx, y: by - pad + fy, cost: c };
}

// ---------------------------------------------------------------------------------------------------------------------
// つなぎ

/** 撃ち終わりへつなぐのに使う、コアの点が見えた最初のコマの数 */
export const BRIDGE_N = 5;

/**
 * 撃ち終わりのコアの位置。コアの点が見えたコマ i（frame・dot）ごとに、撃ち終わりから i までの胴の動き（shift）を
 * 引いて撃ち終わりへ戻し、最初の BRIDGE_N 個の x・y の中央値を取る。spread は戻した点の、中央値からの距離の中央値。
 */
export function bridge(samples: readonly { dot: Pt; shift: Pt }[]): (Pt & { n: number; spread: number }) | null {
  const use = samples.slice(0, BRIDGE_N).map((s) => ({ x: s.dot.x - s.shift.x, y: s.dot.y - s.shift.y }));
  if (use.length === 0) return null;
  const x = median(use.map((p) => p.x));
  const y = median(use.map((p) => p.y));
  return { x, y, n: use.length, spread: median(use.map((p) => Math.hypot(p.x - x, p.y - y))) };
}
