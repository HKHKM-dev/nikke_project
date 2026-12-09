import { describe, expect, it } from 'vitest';
import { croppedFramesArgs, selectExpr } from './ffmpeg.ts';

describe('selectExpr', () => {
  it('終わりがあれば between、無ければ gte', () => {
    expect(selectExpr(100, 130)).toBe('between(n\\,100\\,130)');
    expect(selectExpr(100, undefined)).toBe('gte(n\\,100)');
  });

  it('every が 2 以上なら、first から数えて every 枚ごとに選ぶ', () => {
    expect(selectExpr(100, 130, 10)).toBe('between(n\\,100\\,130)*not(mod(n-100\\,10))');
    expect(selectExpr(5, undefined, 3)).toBe('gte(n\\,5)*not(mod(n-5\\,3))');
  });
});

describe('croppedFramesArgs', () => {
  const crop = { x: 760, y: 524, w: 400, h: 10 };

  it('切り出して rgb24 で読む。終わりがあれば選んだ枚数で止める', () => {
    const { args, frameBytes } = croppedFramesArgs('v.mp4', 10, 19, { crop });
    expect(args).toEqual([
      '-v',
      'error',
      '-i',
      'v.mp4',
      '-vf',
      "select='between(n\\,10\\,19)',crop=400:10:760:524",
      '-fps_mode',
      'passthrough',
      '-frames:v',
      '10',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      'pipe:1',
    ]);
    expect(frameBytes).toBe(400 * 10 * 3);
  });

  it('終わりが無ければ -frames:v を付けない', () => {
    const { args } = croppedFramesArgs('v.mp4', 10, undefined, { crop });
    expect(args).not.toContain('-frames:v');
    expect(args).toContain("select='gte(n\\,10)',crop=400:10:760:524");
  });

  it('拡大した後の大きさで 1 フレームのバイト数を出す', () => {
    const scale = { w: 1200, h: 30, flags: 'bicubic' as const };
    const { args, frameBytes } = croppedFramesArgs('v.mp4', 0, 0, { crop, scale });
    expect(args).toContain("select='between(n\\,0\\,0)',crop=400:10:760:524,scale=1200:30:flags=bicubic");
    expect(frameBytes).toBe(1200 * 30 * 3);
  });

  it('切り出さずに縮小した灰色（1 画素 1 バイト）', () => {
    const { args, frameBytes } = croppedFramesArgs('v.mp4', 0, 9, {
      scale: { w: 192, h: 108, flags: 'area' },
      pixFmt: 'gray',
    });
    expect(args).toContain("select='between(n\\,0\\,9)',scale=192:108:flags=area");
    expect(args.slice(-3)).toEqual(['-pix_fmt', 'gray', 'pipe:1']);
    expect(frameBytes).toBe(192 * 108);
  });

  it('formatFirst なら切り出す前に形式を変える', () => {
    const bar = { x: 1793, y: 442, w: 113, h: 2 };
    const { args, frameBytes } = croppedFramesArgs('v.mp4', 0, undefined, {
      crop: bar,
      pixFmt: 'gray',
      formatFirst: true,
    });
    expect(args).toContain("select='gte(n\\,0)',format=gray,crop=113:2:1793:442");
    expect(frameBytes).toBe(113 * 2);
  });

  it('every 枚ごとなら、終わりまでに選ぶ枚数で止める', () => {
    const { args } = croppedFramesArgs('v.mp4', 4300, 7800, { crop, every: 35 });
    expect(args).toContain("select='between(n\\,4300\\,7800)*not(mod(n-4300\\,35))',crop=400:10:760:524");
    expect(args[args.indexOf('-frames:v') + 1]).toBe(String(Math.floor(3500 / 35) + 1));
  });

  it('crop も scale も無ければ大きさが決まらないので止める', () => {
    expect(() => croppedFramesArgs('v.mp4', 0, 1, {})).toThrow();
  });

  it('every が 1 未満か、終わりが始めより前なら止める', () => {
    expect(() => croppedFramesArgs('v.mp4', 0, 100, { crop, every: 0 })).toThrow();
    expect(() => croppedFramesArgs('v.mp4', 10, 9, { crop })).toThrow();
  });
});
