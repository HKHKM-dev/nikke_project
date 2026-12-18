// レシピ dual-rl-cores: 二丁持ちの RL（muzzleCount 2。ノア）単騎・射撃場の、区間ごとのコア命中率と 1 発のコアの数の内訳（V-0708・V-0990）。
//
// - 1 発は 2 ヒット（C-1019）。HUD の総ダメージの増分（hud-jumps のキャッシュ）を、前の増分から --opt merge（既定 3）f 以内なら同じ発に
//   まとめ（2 ヒットが 2 フレームに分かれる発がある）、2 ヒットの格子 胴体 × (2 + コア × k + 会心 × j)（k・j は 0〜2。RL は射撃場で
//   距離ボーナスが乗らない）に差 --opt tol 以内で当てる。2 ヒットの格子に乗らない発（1 ヒットぶんしか当たらない発など）は落として数を出す。
//   1 ヒットだけ当たった発のうち、コア（胴体 × 2）とコア・会心（× 2.5）は 2 ヒットの胴体・胴体と会心の値と同じで、見分けられない（2 ヒットの発として数える）。
// - 発の間（hud-jumps の shotInterval）以上読めなかった後の増分は、数発が混ざりうるので、それを含む発を落として数を出す。
// - 1 つの値が 2 通りに当たる発（胴体 × 3 はコア 1 つか会心 2 つ、× 4 はコア 2 つか、コア 1 つと会心 2 つ）は、会心率 --opt crit（既定 0.15）
//   とコア命中率 p の、ヒットごとの 2 項の重みで分け、区間ごとに p を最尤で決める（V-0706「読み方」と同じ分け方）。
// - 区間（--opt ranges。動画のフレーム）ごとに、最初の発（着地の後の 1 発目。C-0174・C-0530 と同じ数え方）を除く（--opt skipFirst=0 で含める）。
// - 1 発の 2 ヒットはコアがそろう（C-1030）ので、σ は発の数で見積もる（ヒットの数で見ると小さく出すぎる。V-0708）。
// - ヒットごとの 2 項の重みは、2 通りに当たる値を分けるのにだけ使う（V-0708 と同じ数え方で比べるため）。そろうモデルで重みを付けると、
//   コアの数が 1 の発が初めから 0 になり、そろうかどうかを確かめられない。dual-smg-cores の fitDual は区間を SMG の距離帯で決め打ちし、
//   会心率も推定するので使わない（区間は手で与え、会心率は V-0706 の 0.15 に固定する）。
import { readDualIncrement, type DualGrid } from './dual-smg-cores.ts';
import { loadHudJumps } from './hud-jumps.ts';
import { intOption } from './midfar-landing.ts';
import { groupIncrements } from './triggers.ts';
import { observation, parseRanges, roundTo, type Recipe } from './types.ts';

/** 2 ヒットの格子の候補（k はコアの数、j は会心の数） */
export type RlCandidate = { cores: number; crits: number };

export function readRlShot(value: number, body: number, tol: number): RlCandidate[] {
  const grid: DualGrid = { body, core: 1, crits: [0.5], distance: 0, atk: [1], muzzles: 2 };
  return readDualIncrement(value, grid, [0], tol)
    .filter((c) => c.hits === 2)
    .map((c) => ({ cores: c.cores, crits: c.crits }));
}

const binom2 = (k: number, q: number) => (k === 1 ? 2 * q * (1 - q) : k === 2 ? q * q : (1 - q) * (1 - q));

/** 候補の重み（ヒットごとの 2 項。コア p・会心 c） */
const weight = (c: RlCandidate, p: number, crit: number) => binom2(c.cores, p) * binom2(c.crits, crit);

type RlFit = {
  /** コア命中率（最尤） */
  p: number;
  /** 発の数 */
  shots: number;
  /** コアのヒットの期待値 */
  coreHits: number;
  /** 1 発のコアの数が 0・1・2 の発の数（期待値） */
  coreCounts: [number, number, number];
  /** σ（発の数で見積もる） */
  sigma: number;
  /** コアの数が一通りに決まった発の数 */
  determined: number;
};

/** 発ごとの候補から、コア命中率を最尤で決める（0〜1 を 0.0001 刻みで探す） */
export function fitRlCores(shots: readonly RlCandidate[][], crit: number): RlFit {
  const shotLik = (cs: readonly RlCandidate[], p: number) => cs.reduce((a, c) => a + weight(c, p, crit), 0);
  const logLik = (p: number) => shots.reduce((a, cs) => a + Math.log(Math.max(1e-300, shotLik(cs, p))), 0);
  let best = 0;
  let bestLl = -Infinity;
  for (let i = 0; i <= 10000; i++) {
    const p = i / 10000;
    const ll = logLik(p);
    if (ll > bestLl) {
      bestLl = ll;
      best = p;
    }
  }
  const coreCounts: [number, number, number] = [0, 0, 0];
  let determined = 0;
  for (const cs of shots) {
    const ws = cs.map((c) => weight(c, best, crit));
    const total = ws.reduce((a, w) => a + w, 0);
    if (new Set(cs.map((c) => c.cores)).size === 1) determined++;
    cs.forEach((c, i) => {
      coreCounts[c.cores as 0 | 1 | 2] += total > 0 ? ws[i]! / total : 1 / cs.length;
    });
  }
  const n = shots.length;
  return {
    p: best,
    shots: n,
    coreHits: coreCounts[1] + 2 * coreCounts[2],
    coreCounts,
    sigma: n > 0 ? Math.sqrt((best * (1 - best)) / n) : 0,
    determined,
  };
}

const num = (text: string | undefined, fallback: number, name: string): number => {
  if (text === undefined) return fallback;
  const v = Number(text);
  if (!Number.isFinite(v)) throw new Error(`--opt ${name} は数`);
  return v;
};

export const dualRlCores: Recipe = {
  name: 'dual-rl-cores',
  version: 1,
  describe:
    '二丁持ちの RL（ノア）単騎・射撃場の、区間（--opt ranges）ごとのフルチャージの発のヒットのコア命中率（最尤。rate）と、1 発のコアの数 0・1・2 の内訳',
  options: {
    body: '1 ヒットの胴体（非会心・非コア。要る）',
    ranges: '区間（動画のフレーム a-b をカンマ区切りで。要る）',
    names: '区間の名前（カンマ区切り。説明に書く。既定は 1 区間目・2 区間目…）',
    crit: '会心率（既定 0.15）',
    tol: '格子との差の許し（既定 2。2 ヒット目に +0.5）',
    merge: '同じ発にまとめる増分の間（既定 3f）',
    skipFirst: '区間の最初の発（着地の後の 1 発目）を除く（既定 1。0 で含める）',
  },
  async run(ctx) {
    if (ctx.options.body === undefined) throw new Error('--opt body=<1 ヒットの胴体> が要る');
    const body = num(ctx.options.body, 0, 'body');
    if (ctx.options.ranges === undefined) throw new Error('--opt ranges=a-b,... が要る');
    const ranges = parseRanges(ctx.options.ranges);
    const names = (ctx.options.names ?? '').split(',').filter((s) => s !== '');
    const nameOf = (i: number) => names[i] ?? `${i + 1} 区間目`;
    const crit = num(ctx.options.crit, 0.15, 'crit');
    const tol = num(ctx.options.tol, 2, 'tol');
    const merge = intOption(ctx, 'merge', 3)!;
    const skipFirst = intOption(ctx, 'skipFirst', 1)! !== 0;

    const { rows, shotInterval } = await loadHudJumps(ctx);
    const lumpedFrames = rows.filter((r) => (r.readGap ?? 1) >= shotInterval).map((r) => r.frame);
    // 発の刻みは使わない（まとめた組の発の数を見ないので 1 を渡す）
    const shots = groupIncrements(rows, 1, merge + 1);
    const parts = ranges.map(({ from, to }) => {
      const inRange = shots.filter((s) => s.frame >= from && s.frame <= to);
      const first = skipFirst ? inRange[0] : undefined;
      const read: RlCandidate[][] = [];
      const dropped: typeof shots = [];
      const lumped: typeof shots = [];
      for (const s of inRange.slice(skipFirst ? 1 : 0)) {
        if (lumpedFrames.some((f) => f >= s.frame && f <= s.last)) {
          lumped.push(s);
          continue;
        }
        const cs = readRlShot(s.increment, body, tol);
        if (cs.length > 0) read.push(cs);
        else dropped.push(s);
      }
      if (read.length === 0) throw new Error(`区間 f${from}〜${to} に読めた発が無い（--opt ranges を確かめる）`);
      return { from, to, first, dropped, lumped, fit: fitRlCores(read, crit) };
    });
    const who = ctx.recording.team.map((m) => m.name).join('・');
    const detail = parts
      .map(
        ({ from, to, first, dropped, lumped, fit }, i) =>
          `${nameOf(i)} ${roundTo(fit.coreHits, 1)}/${fit.shots * 2}（f${from}〜${to} の ${fit.shots} 発。σ ${roundTo(fit.sigma, 3)}` +
          `${first !== undefined ? `。除いた最初の発 f${first.frame}` : ''}` +
          `${lumped.length > 0 ? `。読めなかった間の後で落とした発 ${lumped.map((s) => `f${s.frame}`).join('・')}` : ''}` +
          `${dropped.length > 0 ? `。2 ヒットの格子に乗らず落とした発 ${dropped.map((s) => `f${s.frame}（胴体の ${roundTo(s.increment / body, 3)} 倍）`).join('・')}` : ''}` +
          `。コア 0・1・2 の発 ${fit.coreCounts.map((c) => roundTo(c, 1)).join('/')}）`,
      )
      .join('・');
    const note =
      `増分を ${merge}f 以内でまとめた発を、胴体 ${body} × (2 + コア × k + 会心 0.5 × j) の格子に差 ${tol}（2 ヒット目に +0.5）以内で当て、` +
      `2 通りに当たる発は会心率 ${crit} とコア命中率 p のヒットごとの 2 項の重みで分け、区間ごとに p を最尤で決めた` +
      `（コアの数が一通りに決まった発は ${parts.map((x) => `${x.fit.determined}/${x.fit.shots}`).join('・')}）。σ は発の数で見積もった`;
    return [
      {
        ...observation(
          this,
          'rate',
          parts.map((x) => roundTo(x.fit.p, 3)),
          `${who}（二丁持ちの RL）単騎の、区間ごとのフルチャージの発のヒットのコア命中率（コアのヒット / 当たったヒット。最尤。` +
            `${skipFirst ? '区間の最初の発（着地の後の 1 発目）を除く。' : ''}コアのヒットは期待値）。${detail}`,
          note,
        ),
        scope: { slot: 1, source: 'normal' },
      },
    ];
  },
};
