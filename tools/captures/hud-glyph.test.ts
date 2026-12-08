import { describe, expect, it } from 'vitest';
import { glyphs, holes, type Component, type Glyph, type GlyphRules } from './hud-glyph.ts';

/** 文字の絵（# が前景）を成分にする。左上を (10, 5) に置く */
function component(rows: string[]): Component {
  const pixels: [number, number][] = [];
  rows.forEach((row, y) => [...row].forEach((ch, x) => ch === '#' && pixels.push([10 + x, 5 + y])));
  const xs = pixels.map(([x]) => x);
  const ys = pixels.map(([, y]) => y);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys), pixels };
}

describe('holes', () => {
  it('0 は穴が 1 個', () => {
    expect(holes(component(['.####.', '##..##', '##..##', '##..##', '##..##', '.####.']))).toBe(1);
  });

  it('8 は穴が 2 個', () => {
    expect(holes(component(['.####.', '##..##', '.####.', '##..##', '##..##', '.####.']))).toBe(2);
  });

  it('穴の無い数字は 0 個', () => {
    expect(holes(component(['..##', '.###', '..##', '..##', '####']))).toBe(0);
  });

  it('minArea より小さい穴（ノイズ）は数えない', () => {
    const zeroWithSpeck = component(['.####.', '##..##', '##..##', '##..##', '#.#.##', '.####.']);
    expect(holes(zeroWithSpeck)).toBe(2);
    expect(holes(zeroWithSpeck, 2)).toBe(1);
  });

  it('斜めにだけつながる背景は、外とつながらない穴として数える（背景は 4 近傍）', () => {
    expect(holes(component(['###', '#.#', '##.']))).toBe(1);
    expect(holes(component(['###', '#..', '###']))).toBe(0);
  });
});

/** 塗りつぶした矩形の成分（左上 (x, y)、幅 w、高さ h） */
function box(x: number, y: number, w: number, h: number): Component {
  const pixels: [number, number][] = [];
  for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) pixels.push([x + dx, y + dy]);
  return { minX: x, maxX: x + w - 1, minY: y, maxY: y + h - 1, pixels };
}

/** 数字（高さ 20・幅 12）とカンマ（高さ 6・幅 4。数字の下に寄せる）を、left から 4px の間を空けて並べる。'1,234' のように書く */
function row(text: string, left: number): Component[] {
  const out: Component[] = [];
  let x = left;
  for (const ch of text) {
    if (ch === ',') {
      out.push(box(x, 16, 4, 6));
      x += 4 + 4;
    } else {
      out.push(box(x, 2, 12, 20));
      x += 12 + 4;
    }
  }
  return out;
}

const plain: GlyphRules = { digitMaxAspect: 1, commaMinHeight: 0, commaMaxWidth: 0.5, centered: false };
const centered: GlyphRules = { ...plain, commaMinHeight: 0.2, commaMaxWidth: 0.35, centered: true };
const kinds = (gs: Glyph[]) => gs.map((g) => (g.kind === 'digit' ? 'd' : ',')).join('');

describe('glyphs', () => {
  it('数字とカンマを左から並べる（成分の順は問わない）', () => {
    expect(kinds(glyphs(row('1,234', 10).reverse(), 20, plain, null))).toBe('d,ddd');
  });

  it('離れた塊（間が数字の高さより広い）のうち、数字の多い並びを取る', () => {
    const noise = row('12', 0);
    const value = row('3,456', 100);
    expect(glyphs([...noise, ...value], 20, plain, null).map((g) => g.c)).toEqual(value);
  });

  it('数字の高さが分からなければ、いちばん多い高さ（10px 以上）を数字の高さとみなす', () => {
    expect(kinds(glyphs(row('12,345', 10), null, plain, null))).toBe('dd,ddd');
    expect(glyphs([box(0, 0, 4, 6), box(10, 0, 4, 6)], null, plain, null)).toEqual([]);
  });

  it('高さが数字の 0.8〜1.2 倍から外れる塊・幅が digitMaxAspect を超える塊は数字にしない', () => {
    expect(glyphs([box(0, 0, 12, 15)], 20, plain, null)).toEqual([]);
    expect(glyphs([box(0, 0, 21, 20)], 20, plain, null)).toEqual([]);
    expect(kinds(glyphs([box(0, 0, 21, 20)], 20, { ...plain, digitMaxAspect: 1.4 }, null))).toBe('d');
  });

  it('カンマは高さが数字の半分以下・幅が commaMaxWidth 以下・3px 以上の塊。commaMinHeight より低い塊は外す', () => {
    const digits = row('1', 0);
    const at = (c: Component) => kinds(glyphs([...digits, c], 20, plain, null));
    expect(at(box(16, 16, 4, 6))).toBe('d,');
    expect(at(box(16, 16, 4, 11))).toBe('d');
    expect(at(box(16, 16, 11, 6))).toBe('d');
    expect(at(box(16, 16, 2, 1))).toBe('d');
    expect(kinds(glyphs([...digits, box(16, 16, 4, 3)], 20, { ...plain, commaMinHeight: 0.2 }, null))).toBe('d');
  });

  it('centered でなければ、並びの端のカンマの大きさの塊も残す', () => {
    expect(kinds(glyphs([box(0, 16, 4, 6), ...row('123', 8)], 20, plain, null))).toBe(',ddd');
  });

  it('centered なら並びの端のカンマを外し、数字が無ければ空', () => {
    const cs = [box(0, 16, 4, 6), ...row('1,234', 8), box(80, 16, 4, 6)];
    expect(kinds(glyphs(cs, 20, centered, null))).toBe('d,ddd');
    expect(glyphs([box(0, 16, 4, 6)], 20, centered, null)).toEqual([]);
  });

  it('centered で frameWidth があれば、並びの中心が切り出しの中央から数字の高さの 0.2 倍を超えて外れた読みを捨てる', () => {
    // '1,234' は 10〜77 に並び、中心は 43.5
    const cs = row('1,234', 10);
    expect(kinds(glyphs(cs, 20, centered, 95))).toBe('d,ddd');
    expect(glyphs(cs, 20, centered, 96)).toEqual([]);
    expect(kinds(glyphs(cs, 20, plain, 200))).toBe('d,ddd');
  });
});
