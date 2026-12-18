// ダメージの数字（ポップアップ）が生まれた塊を、2 つの画の差から探す純粋な部分（plan/design-damage-popup-position.md）。
// popup-birth.ts が使い、popup-birth-lib.test.ts でテストする。録画は読まない。
// 画は rgb24（1 画素 3 バイト）。胴体の当たりの数字は白、コアの当たりの数字は赤（サーモン色。CORE HIT の字が付く）、会心の数字はオレンジで出る
// （録画 1370・1470）。生まれた直後の数字は大きく、
// その後は小さくなりながら上へ流れるので、前の画に無かった白・オレンジの画素の塊のうち、字の大きさのものを生まれた数字とみる。

export type PopupColor = 'white' | 'orange' | 'red';

export type PopupOptions = {
  /** 白: min(R,G,B) がこれ以上 */
  white: number;
  /** オレンジ: R がこれ以上・G がこの範囲・B がこれ以下 */
  orangeR: number;
  orangeGMin: number;
  orangeGMax: number;
  orangeB: number;
  /** 赤: R がこれ以上・G と B がこの範囲・R − G がこれ以上 */
  redR: number;
  redGMin: number;
  redGMax: number;
  redBMin: number;
  redBMax: number;
  redRG: number;
  /** 探す色（白・オレンジ・赤のどれか。省けば全部） */
  colors: readonly PopupColor[];
  /** 字どうしをつなぐ間（px。塊を数えるときだけ、この分だけ広げてつなぐ） */
  merge: number;
  /** 字の塊の外接矩形の高さ・幅（px）と、矩形の中で色の画素が占める割合の範囲 */
  minHeight: number;
  maxHeight: number;
  minWidth: number;
  maxWidth: number;
  minFill: number;
  maxFill: number;
};

export const DEFAULT_POPUP: PopupOptions = {
  white: 215,
  orangeR: 220,
  orangeGMin: 100,
  orangeGMax: 205,
  orangeB: 90,
  redR: 205,
  redGMin: 70,
  redGMax: 170,
  redBMin: 60,
  redBMax: 160,
  redRG: 70,
  colors: ['white', 'orange', 'red'],
  merge: 4,
  minHeight: 24,
  maxHeight: 90,
  minWidth: 14,
  maxWidth: 260,
  minFill: 0.12,
  maxFill: 0.65,
};

const COLORS: readonly PopupColor[] = ['white', 'orange', 'red'];

/** 0: どれでもない（か探さない色）、1: 白、2: オレンジ、3: 赤 */
export function colorCode(r: number, g: number, b: number, o: PopupOptions): 0 | 1 | 2 | 3 {
  let c: 0 | 1 | 2 | 3 = 0;
  if (Math.min(r, g, b) >= o.white) c = 1;
  else if (r >= o.orangeR && g >= o.orangeGMin && g <= o.orangeGMax && b <= o.orangeB) c = 2;
  else if (r >= o.redR && g >= o.redGMin && g <= o.redGMax && b >= o.redBMin && b <= o.redBMax && r - g >= o.redRG)
    c = 3;
  return c !== 0 && o.colors.includes(COLORS[c - 1]!) ? c : 0;
}

/** cur で探す色の画素のうち、prev の同じ画素が同じ色でないもの（色の番号。0 は無し） */
export function newColorMask(prev: Buffer, cur: Buffer, w: number, h: number, o: PopupOptions): Uint8Array {
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const c = colorCode(cur[i * 3]!, cur[i * 3 + 1]!, cur[i * 3 + 2]!, o);
    if (c === 0) continue;
    if (colorCode(prev[i * 3]!, prev[i * 3 + 1]!, prev[i * 3 + 2]!, o) === c) continue;
    mask[i] = c;
  }
  return mask;
}

export type PopupBlob = {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** 色の画素の数 */
  count: number;
  /** 外接矩形の中心 */
  cx: number;
  cy: number;
  /** 画素の最も多い色 */
  color: PopupColor;
};

/**
 * mask の画素を、merge px 以内でつないだ塊に分ける（8 近傍。つなぐのは塊を決めるときだけで、外接矩形と数はもとの画素で数える）。
 */
export function blobsOf(mask: Uint8Array, w: number, h: number, merge: number): PopupBlob[] {
  const label = new Int32Array(w * h).fill(-1);
  const blobs: PopupBlob[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (mask[start] === 0 || label[start] !== -1) continue;
    const id = blobs.length;
    const blob: PopupBlob = { x0: w, y0: h, x1: -1, y1: -1, count: 0, cx: 0, cy: 0, color: 'white' };
    const byColor = [0, 0, 0, 0];
    label[start] = id;
    stack.push(start);
    while (stack.length > 0) {
      const p = stack.pop()!;
      const x = p % w;
      const y = (p - x) / w;
      blob.count++;
      byColor[mask[p]!]!++;
      if (x < blob.x0) blob.x0 = x;
      if (x > blob.x1) blob.x1 = x;
      if (y < blob.y0) blob.y0 = y;
      if (y > blob.y1) blob.y1 = y;
      for (let dy = -merge - 1; dy <= merge + 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -merge - 1; dx <= merge + 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const q = ny * w + nx;
          if (mask[q] === 0 || label[q] !== -1) continue;
          label[q] = id;
          stack.push(q);
        }
      }
    }
    blob.cx = (blob.x0 + blob.x1) / 2;
    blob.cy = (blob.y0 + blob.y1) / 2;
    const top = [1, 2, 3].reduce((a, c) => (byColor[c]! > byColor[a]! ? c : a), 1);
    blob.color = COLORS[top - 1]!;
    blobs.push(blob);
  }
  return blobs;
}

/** 字の塊らしいか（大きさと、矩形の中の画素の割合。弾の線・照準の輪・火花を除く） */
export function isDigitBlob(b: PopupBlob, o: PopupOptions): boolean {
  const bw = b.x1 - b.x0 + 1;
  const bh = b.y1 - b.y0 + 1;
  if (bh < o.minHeight || bh > o.maxHeight || bw < o.minWidth || bw > o.maxWidth) return false;
  const fill = b.count / (bw * bh);
  return fill >= o.minFill && fill <= o.maxFill;
}

/** prev から cur で生まれた、字の塊らしいもの */
export function bornPopups(
  prev: Buffer,
  cur: Buffer,
  w: number,
  h: number,
  o: PopupOptions = DEFAULT_POPUP,
): PopupBlob[] {
  return blobsOf(newColorMask(prev, cur, w, h, o), w, h, o.merge).filter((b) => isDigitBlob(b, o));
}
