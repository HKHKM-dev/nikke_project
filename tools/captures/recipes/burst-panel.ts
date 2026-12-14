// レシピ burst-panel: バースト欄の表示の時刻（I・II の六角形の替わり目、III のタイマーの 00.00、段ごとの CT の明け）を
// 観測値にする（plan/design-burst-panel-recipe.md）。欄を全フレーム切り出して特徴をキャッシュし（burst-panel@<版>.tsv）、
// 事象は burst-panel-lib.ts で決める。欄を左に出した録画（plan/captures/guide/screen-burst.md「バーストの欄の左右」）は --opt side=left で読む。
import { cropFilter, rawFrames } from '../ffmpeg.ts';
import {
  CT_END_LEAD_MAX,
  DIM_PURPLE_BLUE_OVER_GREEN,
  DIM_PURPLE_MIN,
  DIM_PURPLE_RED_OVER_GREEN,
  FB_END_BLUE_JUMP,
  FB_END_GREEN_JUMP,
  FB_END_MIN_FRAMES,
  PANEL_GEOMETRY,
  type PanelGeometry,
  WHITE_MIN,
  formatPanelTsv,
  isDimPurple,
  isMagenta,
  MAGENTA_MIN,
  MAX_GAP,
  panelEvents,
  parsePanelTsv,
  type PanelRow,
  type StageChange,
} from './burst-panel-lib.ts';
import { derived } from './cache.ts';
import { observation, type Recipe, type RecipeObservation } from './types.ts';

/** 6: CT 待ちの III の 00.00 を、字のある III の六角形の最後の次にする（特徴のキャッシュは burst-panel@2 のまま。V-0951） */
const VERSION = 6;
async function measure(video: string, panel: PanelGeometry): Promise<string> {
  const { x: X, y: Y, w: W, h: H } = panel.crop;
  const args = ['-v', 'error', '-i', video, '-vf', cropFilter(panel.crop), '-fps_mode', 'passthrough'];
  args.push('-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1');
  const rows: PanelRow[] = [];
  let frame = 0;
  for await (const buf of rawFrames(args, W * H * 3)) {
    const at = (x: number, y: number) => ((y - Y) * W + (x - X)) * 3;
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    let hexWhite = 0;
    for (let y = panel.hexagon.y0; y < panel.hexagon.y1; y++)
      for (let x = panel.hexagon.x0; x < panel.hexagon.x1; x++) {
        const i = at(x, y);
        r += buf[i]!;
        g += buf[i + 1]!;
        b += buf[i + 2]!;
        if (Math.min(buf[i]!, buf[i + 1]!, buf[i + 2]!) > WHITE_MIN) hexWhite++;
        n++;
      }
    let magenta = 0;
    let purple = 0;
    for (let y = panel.bar.y0; y < panel.bar.y1; y++)
      for (let x = panel.bar.x0; x < panel.bar.x1; x++) {
        const i = at(x, y);
        if (isMagenta(buf[i]!, buf[i + 1]!, buf[i + 2]!)) magenta++;
        if (isDimPurple(buf[i]!, buf[i + 1]!, buf[i + 2]!)) purple++;
      }
    let white = 0;
    let other = 0;
    let otherSum = 0;
    for (let y = panel.face.y0; y < panel.face.y1; y++)
      for (let x = panel.face.x0; x < panel.face.x1; x++) {
        const i = at(x, y);
        const p0 = buf[i]!;
        const p1 = buf[i + 1]!;
        const p2 = buf[i + 2]!;
        if (Math.min(p0, p1, p2) > WHITE_MIN) white++;
        else {
          other++;
          otherSum += (p0 + p1 + p2) / 3;
        }
      }
    rows.push({
      frame,
      r: Math.round(r / n),
      g: Math.round(g / n),
      b: Math.round(b / n),
      magenta,
      purple,
      hexWhite,
      white,
      dim: other === 0 ? 0 : Math.round((otherSum / other) * 10) / 10,
    });
    frame++;
  }
  return formatPanelTsv(rows);
}

/** 替わり目ごとの白い光り（前の色の最後の次 → 新しい色の最初）の長さ */
function gaps(changes: readonly StageChange[]): string {
  return changes.map((c) => c.firstColor - c.frame).join('・');
}

export const burstPanel: Recipe = {
  name: 'burst-panel',
  version: VERSION,
  describe:
    'バースト欄（右か左。--opt side）の I → II・II → III の六角形の替わり目、III のタイマーの 00.00、フルバーストの終わりと長さ、I・II・III の段の CT の明けのフレーム（timing・interval。事象のある件だけ）',
  options: {
    side: 'バースト欄の左右（right（既定）か left。ゲームのオプションで欄を左に出した録画は left）',
  },
  async run(ctx) {
    const side = ctx.options.side ?? 'right';
    if (side !== 'right' && side !== 'left') throw new Error(`side は right か left: ${side}`);
    const panel = PANEL_GEOMETRY[side];
    const { crop, cacheKey, label: sideName } = panel;
    const sha = 'sha256' in ctx.recording ? ctx.recording.sha256 : undefined;
    const text = await derived(ctx.derivedDir, cacheKey, ctx.video, sha, () => measure(ctx.video, panel), ctx.log);
    const ev = panelEvents(parsePanelTsv(text));
    const how = `${sideName}の欄（${crop.x},${crop.y} から ${crop.w}×${crop.h}）のフレームごとの特徴（キャッシュ ${cacheKey}）。`;
    const out: RecipeObservation[] = [];
    const change = (list: readonly StageChange[], from: string, to: string) => {
      if (list.length === 0) return;
      out.push(
        observation(
          this,
          'timing',
          list.map((c) => c.frame),
          `${sideName}のバースト欄の六角形が ${from} から ${to} に替わったフレーム（${from} の色の最後のフレームの次）`,
          `${how}${to} の色が出るまでの読めないフレーム（白い光り）: ${gaps(list)}f`,
          { unit: 'f' },
        ),
      );
    };
    change(ev.oneToTwo, 'I', 'II');
    change(ev.twoToThree, 'II', 'III');
    if (ev.fullBurst.length > 0)
      out.push(
        observation(
          this,
          'timing',
          ev.fullBurst,
          `${sideName}のバースト欄の III のタイマーが 00.00 になったフレーム（フルバーストの始まり。バーの行が紫になった最初のフレームか、その前に III の六角形が消えたフレーム）`,
          `${how}II → III の替わり目の後、最初にバーの行の紫の画素が ${MAGENTA_MIN} 以上になったフレーム（III の六角形が灰色に沈んでいた回は、沈んだ紫（R − G ≥ ${DIM_PURPLE_RED_OVER_GREEN}・B − G ≥ ${DIM_PURPLE_BLUE_OVER_GREEN}）の画素が ${DIM_PURPLE_MIN} 以上になったフレームでもよい）。字のある III の六角形の最後から ${MAX_GAP}f 以内で、間がどれも六角形の字の無いフレームなら、字のある III の最後の次（CT 待ちの回は、六角形が消えてから入りの止まりの後まで紫が出ない）`,
          { unit: 'f' },
        ),
      );
    // フルバーストの終わりと、00.00 からの長さ。読めなかった窓から先は出さない（並びを 00.00 とそろえる）
    const unread = ev.fullBurstEnd.indexOf(null);
    const ends = (unread < 0 ? ev.fullBurstEnd : ev.fullBurstEnd.slice(0, unread)) as number[];
    if (ends.length > 0) {
      const rest = unread < 0 ? '' : `。${unread + 1} 回目の窓の終わりが読めなかったので、そこから先は出さない`;
      out.push(
        observation(
          this,
          'timing',
          ends,
          `${sideName}のバースト欄の六角形の所が、フルバーストの背景の橙から次の段の灰色に替わったフレーム（フルバーストの終わり。00.00 と同じ並び）`,
          `${how}00.00 の ${FB_END_MIN_FRAMES}f 後から、青と緑が一度に上がり（青 ${FB_END_BLUE_JUMP}・緑 ${FB_END_GREEN_JUMP} 以上）、バーの紫が 0 になったフレーム${rest}`,
          { unit: 'f' },
        ),
      );
      out.push(
        observation(
          this,
          'interval',
          ends.map((e, k) => e - ev.fullBurst[k]!),
          `${sideName}のバースト欄の III のタイマーの 00.00 から、フルバーストの終わり（六角形の所が灰色に替わったフレーム）までの動画のフレーム（入りの止まりを含む）`,
          `${how}上の 00.00 と終わりの差${rest}`,
          { unit: 'f' },
        ),
      );
    }
    const next = ['I → II の替わり目', 'II → III の替わり目', '00.00'];
    ev.ctEnd.forEach((frames, i) => {
      if (frames.length === 0 || !panel.faceVerified) return;
      const s = ['I', 'II', 'III'][i]!;
      const other = ev.ctEndOther[i]!;
      out.push(
        observation(
          this,
          'timing',
          frames,
          `${sideName}のバースト欄の ${s} の段の顔（候補の 1 人目）の CT の秒の表示が消えたフレーム（CT の明け）のうち、` +
            `${next[i]}の ${CT_END_LEAD_MAX}f 前までにあるもの（CT が律速の発動の明け）`,
          `${how}顔の枠の白以外の明るさが上がり、前の 2 フレームに秒の字（白の画素）があったフレーム（顔が動く形を除く）。` +
            `${next[i]}の前にない候補（ゲージを待つ間の明けなど。偽物が混ざるので画で確かめる）: ` +
            `${other.length === 0 ? 'なし' : other.map((f) => `f${f}`).join('・')}`,
          { unit: 'f' },
        ),
      );
    });
    return out;
  },
};
