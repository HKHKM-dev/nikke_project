// 当たったフレームごとに、ダメージの数字（ポップアップ）が生まれた位置を拾う（plan/design-damage-popup-position.md）。
//   node tools/captures/popup-birth.ts <動画> --hits <ファイル> [--labels a,b] [--lag 1] [--region 0,60,1920,820] [--aim <aim.ts の CSV>] [--colors white,orange,red]
//
// --hits は、当たったフレームの一覧のファイル。1 列目がフレームのタブ区切り（1 行目は見出し）で、レシピ buff-edge の --opt grid の
// 増分ごとの出力（buff-edge-grid.tsv。列は frame・increment・grids）か、hud.ts --mode jumps の出力（列は frame・…）を渡す。
// --labels を書くと、3 列目（grids）がそのどれかの行だけを使う（格子で誰の 1 発か・コアか胴体かが 1 つに決まった増分）。
// 数字は増分のフレームの lag フレーム後に生まれる（録画 1370 で 1。設計書 4.3 節）。そのフレームと 1 つ前のフレームの差で、
// 新しく出た字の塊（色は --colors。胴体の当たりは白・コアの当たりは赤・会心はオレンジ）（popup-birth-lib.ts）を探す。塊が 1 つだけなら、その外接矩形の中心を当たった位置とする。
// 出力（標準出力。タブ区切り）: frame（増分のフレーム）・label・n（生まれた塊の数）・cx・cy・w・h・color（n が 1 の行だけ位置を書く）。
// --aim に aim.ts の CSV を渡すと、同じフレーム（生まれたフレーム）の照準の中心 aim_x・aim_y と、塊の中心からの差 dx・dy を足す。
// --debug-dir を書くと、塊が 1 つだった行の debug-every 行ごとに、生まれたフレームの画に塊の枠（緑）と照準の中心（水色）を描いて書き出す。
// 座標は 1920×1080 の画面の画素。--region の外は見ない（既定は上の HUD と下の顔のカードを除く）。
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeJpeg } from './aim-lib.ts';
import { croppedFrames, parseCrop } from './ffmpeg.ts';
import { bornPopups, DEFAULT_POPUP, type PopupColor } from './popup-birth-lib.ts';
import { cliArgs, fail } from '../../packages/core/scripts/cli.ts';

const { values, positionals } = cliArgs(import.meta.url, {
  allowPositionals: true,
  options: {
    hits: { type: 'string' },
    labels: { type: 'string' },
    lag: { type: 'string', default: '1' },
    region: { type: 'string', default: '0,60,1920,820' },
    aim: { type: 'string' },
    colors: { type: 'string' },
    'debug-dir': { type: 'string' },
    'debug-every': { type: 'string', default: '10' },
  },
});

const video = positionals[0];
if (!video || !values.hits) fail();
const lag = Number(values.lag);
const region = parseCrop(values.region);
const colors = (values.colors?.split(',') ?? DEFAULT_POPUP.colors) as PopupColor[];
if (colors.some((c) => !['white', 'orange', 'red'].includes(c)))
  fail('--colors は white・orange・red をカンマで並べる');
const options = { ...DEFAULT_POPUP, colors };
const labels = values.labels === undefined ? undefined : new Set(values.labels.split(','));

/** 当たったフレーム → ラベル（--hits の 3 列目。無ければ空） */
const hits = new Map<number, string>();
for (const line of readFileSync(values.hits!, 'utf8').trim().split('\n').slice(1)) {
  const cols = line.split('\t');
  const frame = Number(cols[0]);
  const label = cols[2] ?? '';
  if (!Number.isInteger(frame)) continue;
  if (labels !== undefined && !labels.has(label)) continue;
  hits.set(frame, label);
}
if (hits.size === 0) fail('--hits に使える行が無い');

/** 生まれたフレーム → 照準の中心（--aim） */
const aim = new Map<number, { x: number; y: number }>();
if (values.aim) {
  const [head, ...rows] = readFileSync(values.aim, 'utf8').trim().split('\n');
  const cols = head!.split(',');
  const [fi, xi, yi] = ['frame', 'aim_x', 'aim_y'].map((c) => cols.indexOf(c));
  for (const row of rows) {
    const c = row.split(',');
    if (c[xi!] === '' || c[yi!] === '') continue;
    aim.set(Number(c[fi!]), { x: Number(c[xi!]), y: Number(c[yi!]) });
  }
}

const births = new Set([...hits.keys()].map((f) => f + lag));
const first = Math.min(...births) - 1;
const last = Math.max(...births);
const header = ['frame', 'label', 'n', 'cx', 'cy', 'w', 'h', 'color'];
if (values.aim) header.push('aim_x', 'aim_y', 'dx', 'dy');
console.log(header.join('\t'));

if (values['debug-dir']) mkdirSync(values['debug-dir'], { recursive: true });
const debugEvery = Number(values['debug-every']);
let singles = 0;

/** data に矩形の枠を描く（画の外は描かない） */
function drawBox(data: Buffer, x0: number, y0: number, x1: number, y1: number, rgb: [number, number, number]): void {
  for (let y = Math.max(0, y0); y <= Math.min(region.h - 1, y1); y++)
    for (let x = Math.max(0, x0); x <= Math.min(region.w - 1, x1); x++) {
      if (x - x0 > 1 && x1 - x > 1 && y - y0 > 1 && y1 - y > 1) continue;
      data.set(rgb, (y * region.w + x) * 3);
    }
}

let prev: Buffer | undefined;
for await (const { n, data } of croppedFrames(video, first, last, { crop: region })) {
  if (prev !== undefined && births.has(n)) {
    const hit = n - lag;
    const found = bornPopups(prev, data, region.w, region.h, options);
    const row: (string | number)[] = [hit, hits.get(hit)!, found.length];
    if (found.length === 1) {
      const b = found[0]!;
      const cx = b.cx + region.x;
      const cy = b.cy + region.y;
      row.push(cx, cy, b.x1 - b.x0 + 1, b.y1 - b.y0 + 1, b.color);
      const a = aim.get(n);
      if (values.aim) row.push(...(a === undefined ? ['', '', '', ''] : [a.x, a.y, cx - a.x, cy - a.y]));
      if (values['debug-dir'] && singles++ % debugEvery === 0) {
        const img = Buffer.from(data);
        drawBox(img, b.x0, b.y0, b.x1, b.y1, [0, 255, 0]);
        if (a !== undefined) {
          const ax = Math.round(a.x - region.x);
          const ay = Math.round(a.y - region.y);
          drawBox(img, ax - 6, ay - 6, ax + 6, ay + 6, [0, 255, 255]);
        }
        writeJpeg(img, region.w, region.h, join(values['debug-dir'], `${hit}.jpg`), 960);
      }
    }
    console.log(row.join('\t'));
  }
  prev = data;
}
