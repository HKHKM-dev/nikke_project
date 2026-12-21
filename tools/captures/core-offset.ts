// 射撃場の録画の区間から、リロードの間に見えるコアを撃ち終わりへつなぎ、マガジンごとの照準とコアのずれを出す
// （plan/design-midfar-core-offset.md 3.1 節。部品は core-offset-lib.ts）。
//   node tools/captures/core-offset.ts <動画> --from N --to N [--csv out.csv] [--debug-dir DIR]
//
// 1920×1080 の MG（リングの照準）の録画を前提にする。フレーム番号は tools.md「フレーム番号の約束」。
// 区間の全部のコマで照準を読み、照準が FROZEN_MIN コマ以上止まった所をリロード（最初のコマが撃ち終わり）とする。
// リロードの間の、赤い「×」の印（薄れかけも）の無いコマで輪の中のコアの点を探し、撃ち終わりのコマからの胴の動き（照合）を引いて
// 撃ち終わりのコアの位置へ戻す（最初の BRIDGE_N 個の中央値）。
//
// CSV の列（1 行 1 マガジン。座標は画素の番号）:
//   first, last          止まった最初と最後のコマ
//   aim_x, aim_y, aim_r  止まった照準の中心と輪の半径
//   dot_first, n_dot     コアの点が見えた最初のコマ・見えたコマの数
//   core_x, core_y       撃ち終わりのコアの位置。n_bridge: 使った点の数、spread: 戻した点の中央値からの距離の中央値
//   dx, dy               照準 − 撃ち終わりのコア（コアが取れなければ空）
//   noise                コアの点のコマごとの誤差の見積もり（隣り合う 3 コマの 2 階差の RMS ÷ √1.5）
//   err5, err10, err20   胴の照合の誤差: k コマ前のコアの点と胴の動きから予測した位置と、見えたコアの点との差の RMS
//                        （design 4 節の 2。対の数は n5・n10・n20）
// --debug-dir は、マガジンごとに撃ち終わりのコマとコアの点が見えた最初の 7 コマの、照準の周り 100×100 の 4 倍を横に並べた
// 画（照準: マゼンタ、コアの点: 緑、撃ち終わりのコマには戻したコア: 黄）を書く（design 4 節の 1 の目での確かめ）。
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findAim, readFrames, writeJpeg, type Rgb } from './aim-lib.ts';
import {
  bridge,
  findDot,
  grayWindow,
  isStill,
  matchShift,
  xMarkVisible,
  FROZEN_MIN,
  type Pt,
} from './core-offset-lib.ts';
import { cliArgs, fail } from '../../packages/core/scripts/cli.ts';

const { values, positionals } = cliArgs(import.meta.url, {
  allowPositionals: true,
  options: {
    from: { type: 'string' },
    to: { type: 'string' },
    csv: { type: 'string' },
    'debug-dir': { type: 'string' },
  },
});
const video = positionals[0];
if (!video || values.from === undefined || values.to === undefined) fail();
const from = Number(values.from);
const to = Number(values.to);
const debugDir = values['debug-dir'];
if (debugDir) mkdirSync(debugDir, { recursive: true });

const TILE = 100;
const ZOOM = 4;
const TILES = 8;

type Sample = { frame: number; dot: Pt; shift: Pt };
type Run = {
  first: number;
  last: number;
  aim: Pt & { r: number };
  base: ReturnType<typeof grayWindow>;
  samples: Sample[];
  tiles: { img: Uint8Array; marks: { p: Pt; c: [number, number, number] }[] }[];
};

/** 照準の周りの切り抜き（TILE × TILE） */
function crop(img: Rgb, c: Pt): Uint8Array {
  const out = new Uint8Array(TILE * TILE * 3);
  const ox = Math.round(c.x) - TILE / 2;
  const oy = Math.round(c.y) - TILE / 2;
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const sx = Math.min(img.w - 1, Math.max(0, ox + x));
      const sy = Math.min(img.h - 1, Math.max(0, oy + y));
      img.data.copy(out, (y * TILE + x) * 3, (sy * img.w + sx) * 3, (sy * img.w + sx) * 3 + 3);
    }
  return out;
}

function writeStrip(run: Run, file: string): void {
  const W = TILE * ZOOM * TILES;
  const H = TILE * ZOOM;
  const buf = Buffer.alloc(W * H * 3);
  const ox = Math.round(run.aim.x) - TILE / 2;
  const oy = Math.round(run.aim.y) - TILE / 2;
  run.tiles.forEach((t, k) => {
    for (let y = 0; y < H; y++)
      for (let x = 0; x < TILE * ZOOM; x++) {
        const si = (Math.floor(y / ZOOM) * TILE + Math.floor(x / ZOOM)) * 3;
        const di = (y * W + k * TILE * ZOOM + x) * 3;
        buf[di] = t.img[si]!;
        buf[di + 1] = t.img[si + 1]!;
        buf[di + 2] = t.img[si + 2]!;
      }
    for (const m of t.marks) {
      const cx = (m.p.x - ox + 0.5) * ZOOM + k * TILE * ZOOM;
      const cy = (m.p.y - oy + 0.5) * ZOOM;
      for (let d = -6; d <= 6; d++)
        for (const [x, y] of [
          [cx + d, cy],
          [cx, cy + d],
        ]) {
          const xi = Math.round(x!);
          const yi = Math.round(y!);
          if (xi < k * TILE * ZOOM || xi >= (k + 1) * TILE * ZOOM || yi < 0 || yi >= H) continue;
          buf.set(m.c, (yi * W + xi) * 3);
        }
    }
  });
  writeJpeg(buf, W, H, file, W);
}

/** k コマ離れた 2 つの点の、胴の動きでの予測の誤差の RMS と対の数 */
function predictionError(s: readonly Sample[], k: number): { rms: number; n: number } {
  const byFrame = new Map(s.map((v) => [v.frame, v]));
  let ss = 0;
  let n = 0;
  for (const a of s) {
    const b = byFrame.get(a.frame + k);
    if (!b) continue;
    const ex = b.dot.x - (a.dot.x + b.shift.x - a.shift.x);
    const ey = b.dot.y - (a.dot.y + b.shift.y - a.shift.y);
    ss += ex * ex + ey * ey;
    n += 1;
  }
  return { rms: n ? Math.sqrt(ss / n) : NaN, n };
}

/** 隣り合う 3 コマの 2 階差から見積もった、コアの点のコマごとの誤差（1 軸ではなく 2 次元の RMS） */
function dotNoise(s: readonly Sample[]): number {
  const byFrame = new Map(s.map((v) => [v.frame, v.dot]));
  let ss = 0;
  let n = 0;
  for (const v of s) {
    const a = byFrame.get(v.frame - 1);
    const b = byFrame.get(v.frame + 1);
    if (!a || !b) continue;
    ss += (v.dot.x - (a.x + b.x) / 2) ** 2 + (v.dot.y - (a.y + b.y) / 2) ** 2;
    n += 1;
  }
  return n ? Math.sqrt(ss / n / 1.5) : NaN;
}

const fmt = (v: number | undefined, d = 1): string => (v === undefined || !Number.isFinite(v) ? '' : v.toFixed(d));
const rows = [
  'first,last,aim_x,aim_y,aim_r,dot_first,n_dot,core_x,core_y,n_bridge,spread,dx,dy,noise,err5,n5,err10,n10,err20,n20',
];
const done: Run[] = [];
let run: Run | null = null;
let prev: { frame: number; img: Rgb; aim: (Pt & { r: number }) | null } | null = null;

function close(): void {
  if (run && run.last - run.first + 1 >= FROZEN_MIN) done.push(run);
  run = null;
}

for await (const { frame, img } of readFrames(video, from, to, 1)) {
  const { aim: a } = findAim(img);
  const aim = a && a.type === 'ring' ? { x: a.x, y: a.y, r: a.size } : null;
  if (prev && isStill(aim, prev.aim)) {
    if (!run) {
      run = {
        first: prev.frame,
        last: frame,
        aim: prev.aim!,
        base: grayWindow(prev.img, prev.aim!),
        samples: [],
        tiles: debugDir ? [{ img: crop(prev.img, prev.aim!), marks: [{ p: prev.aim!, c: [255, 0, 255] }] }] : [],
      };
    }
    run.last = frame;
    const dot =
      a!.redMarks || xMarkVisible(img, run.aim) ? null : findDot(img, { x: run.aim.x, y: run.aim.y, size: run.aim.r });
    if (dot) {
      const shift = matchShift(run.base, grayWindow(img, run.aim));
      run.samples.push({ frame, dot, shift });
      if (debugDir && run.tiles.length < TILES)
        run.tiles.push({
          img: crop(img, run.aim),
          marks: [
            { p: run.aim, c: [255, 0, 255] },
            { p: dot, c: [0, 255, 0] },
          ],
        });
    }
  } else {
    close();
  }
  prev = { frame, img, aim };
}
close();

for (const r of done) {
  const core = bridge(r.samples);
  const e = [5, 10, 20].map((k) => predictionError(r.samples, k));
  rows.push(
    [
      r.first,
      r.last,
      fmt(r.aim.x),
      fmt(r.aim.y),
      fmt(r.aim.r),
      r.samples[0]?.frame ?? '',
      r.samples.length,
      fmt(core?.x),
      fmt(core?.y),
      core?.n ?? 0,
      fmt(core?.spread),
      core ? fmt(r.aim.x - core.x) : '',
      core ? fmt(r.aim.y - core.y) : '',
      fmt(dotNoise(r.samples)),
      ...e.flatMap((v) => [fmt(v.rms), v.n]),
    ].join(','),
  );
  if (debugDir && core) {
    r.tiles[0]!.marks.push({ p: core, c: [255, 230, 0] });
    writeStrip(r, join(debugDir, `f${r.first}.jpg`));
  }
}
const text = rows.join('\n') + '\n';
if (values.csv) writeFileSync(values.csv, text);
else process.stdout.write(text);
console.error(`止まった区間 ${done.length}・コアを戻せた区間 ${done.filter((r) => r.samples.length).length}`);
