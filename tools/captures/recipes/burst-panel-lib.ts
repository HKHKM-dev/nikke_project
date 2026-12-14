// バースト欄の表示の時刻を、フレームごとの特徴から決める純粋な部分（レシピ burst-panel。plan/design-burst-panel-recipe.md
// 2 節）。特徴は burst-panel.ts が録画から出し、キャッシュ burst-panel@<版>.tsv に置く。

/** 1 フレームの特徴（座標は 1920×1080。下の範囲は右の欄。左の欄は PANEL_GEOMETRY.left） */
export type PanelRow = {
  frame: number;
  /** 六角形（x 1754〜1779・y 428〜451）の平均の色（整数） */
  r: number;
  g: number;
  b: number;
  /** バーの行（x 1800〜1899・y 438〜446）の紫の画素の数（フルバースト） */
  magenta: number;
  /** バーの行の、画面が灰色に沈んでも残る紫の画素（isDimPurple）の数 */
  purple: number;
  /** 六角形の白の画素（min(R,G,B) > WHITE_MIN）の数。段の数字の字。0 なら画面が灰色に沈んでいる（DIM_HEXAGON_WHITE_MAX） */
  hexWhite: number;
  /** 顔の枠（x 1785〜1884・y 465〜554）の白の画素（min(R,G,B) > 215）の数。CT の秒の字 */
  white: number;
  /** 顔の枠の白以外の画素の平均の明るさ（小数 1 桁） */
  dim: number;
};

/** 欄の左右（ゲームのオプション。plan/captures/guide/screen-burst.md「バーストの欄の左右」） */
export type PanelSide = 'right' | 'left';
type Box = { x0: number; x1: number; y0: number; y1: number };
/**
 * 切り出す欄と特徴を測る所（1920×1080）、観測値の説明の名前、特徴のキャッシュの名前（特徴の測り方を変えたら上げる）
 */
export type PanelGeometry = {
  label: string;
  cacheKey: string;
  /** 顔の枠の位置を録画で確かめたか。確かめていない側は CT の明けの観測値を出さない */
  faceVerified: boolean;
  crop: { x: number; y: number; w: number; h: number };
  hexagon: Box;
  bar: Box;
  face: Box;
};
/**
 * 欄の位置。左は V-0703 の録画 1007 で測った（六角形の外形 x 128〜166・y 424〜456、フルバーストのバーの紫 x 10〜143・y 440〜447）。
 * 縦の位置と大きさは右と同じで、六角形とバーの左右が入れ替わる。顔の枠は右を左右に写した位置（CT の明けは確かめていない）
 */
export const PANEL_GEOMETRY: Record<PanelSide, PanelGeometry> = {
  right: {
    label: '右',
    cacheKey: 'burst-panel@2',
    faceVerified: true,
    crop: { x: 1740, y: 400, w: 180, h: 180 },
    hexagon: { x0: 1754, x1: 1780, y0: 428, y1: 452 },
    bar: { x0: 1800, x1: 1900, y0: 438, y1: 447 },
    face: { x0: 1785, x1: 1885, y0: 465, y1: 555 },
  },
  left: {
    label: '左',
    cacheKey: 'burst-panel-left@2',
    faceVerified: false,
    crop: { x: 0, y: 400, w: 180, h: 180 },
    hexagon: { x0: 134, x1: 160, y0: 428, y1: 452 },
    bar: { x0: 15, x1: 115, y0: 438, y1: 447 },
    face: { x0: 35, x1: 135, y0: 465, y1: 555 },
  },
};
/** 白の画素（顔の枠の CT の秒の字） */
export const WHITE_MIN = 215;

/** 紫の画素（バーの行）。フルバースト中のバーの色 */
export function isMagenta(r: number, g: number, b: number): boolean {
  return r > 150 && b > 120 && g < 90;
}

/** フルバーストとみなす紫の画素の数 */
export const MAGENTA_MIN = 100;

/**
 * 画面が灰色に沈んでも残る紫の画素（バーの行）。操作枠が気絶した間（顔のカードに STUNNED）は画面全体が暗く沈み、
 * フルバーストのバーの紫が isMagenta に届かない（V-0911）。赤と青が緑より上にあることで見る（III のタイマーのバーの赤は青が緑より下）
 */
export function isDimPurple(r: number, g: number, b: number): boolean {
  return r - g >= DIM_PURPLE_RED_OVER_GREEN && b - g >= DIM_PURPLE_BLUE_OVER_GREEN;
}
export const DIM_PURPLE_RED_OVER_GREEN = 40;
export const DIM_PURPLE_BLUE_OVER_GREEN = 25;
/**
 * 画面が灰色に沈んだ間に、フルバーストとみなす isDimPurple の画素の数。III の段の最後の六角形も沈んでいたときだけ読む
 * （ふだんの画面では、入りの止まりの後に紫が isMagenta に届く 1f 前から当たる。録画 1183 の f2895）
 */
export const DIM_PURPLE_MIN = 300;
/**
 * 画面が灰色に沈んだとみなす、六角形の白の画素の数の上限。ふだんの六角形には段の数字の白い字があり、沈むと字が灰色になって
 * 白の画素が無くなる（V-0911 の録画 1387・1388）
 */
export const DIM_HEXAGON_WHITE_MAX = 0;
/**
 * 画面が灰色に沈んだ間の、六角形の色とみなす明るさと彩度（色がおよそ 0.55 倍に暗くなる。V-0911）。I の緑と III の赤だけに使う
 * （沈んだ II の橙は HEXAGON_MAX_MIN・HEXAGON_SATURATION_MIN に届く。フルバーストの背景と入りの止まりの暗い橙を II に読まない）
 */
export const DIM_HEXAGON_MAX_MIN = 90;
export const DIM_HEXAGON_SATURATION_MIN = 50;
/** 六角形の色とみなす明るさ（最大の成分）と彩度（最大 − 最小） */
export const HEXAGON_MAX_MIN = 120;
export const HEXAGON_SATURATION_MIN = 75;
/** 段の替わり目の前後の読めないフレーム（白い光り）の長さの上限 */
export const MAX_GAP = 40;
/** CT の明け: 白以外の明るさの上がり（前のフレームとの差と比）と、前のフレームの秒の字の白の画素の数 */
export const CT_END_RISE = 8;
export const CT_END_RATIO = 1.25;
export const CT_DIGITS_WHITE_MIN = 300;
/** 前のフレームの明るさがその前のこの比より下なら、顔が滑り込んだ途中とみて CT の明けにしない */
export const SLIDE_IN_DROP = 0.8;
/** CT の明けを段の表示の事象（I は I → II、II は II → III、III は 00.00）の前とみなす長さ（plan/design-burst-panel-recipe.md 6 節の 2） */
export const CT_END_LEAD_MAX = 15;

/**
 * フルバーストの終わり（plan/design-skill-stage21.md 3.1 節・論点 5）。六角形の所がフルバーストの背景（橙）から次の段の
 * 灰色に替わるフレーム（青が FB_END_BLUE_JUMP 以上・緑が FB_END_GREEN_JUMP 以上上がり、青が FB_END_BLUE_MIN 以上・バーの紫が 0）。
 * 00.00 の FB_END_MIN_FRAMES 後から探す（バーの紫は窓の終わりより前に尽きるので、紫の切れ目は使わない。録画 0542〜0544）
 */
export const FB_END_BLUE_JUMP = 30;
export const FB_END_GREEN_JUMP = 15;
export const FB_END_BLUE_MIN = 130;
export const FB_END_MIN_FRAMES = 300;

/** フレームの分類。1・2・3 は I・II・III の六角形、F はフルバースト（00.00 からのバーの紫）、- は読めない */
export type PanelClass = '1' | '2' | '3' | 'F' | '-';

function hueOf(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return h * 60 < 0 ? h * 60 + 360 : h * 60;
}

/** 画面が灰色に沈んでいる（六角形に段の数字の白い字が無い）。六角形が出ていない間も当たる */
function dimmed(row: PanelRow): boolean {
  return row.hexWhite <= DIM_HEXAGON_WHITE_MAX;
}

/**
 * 00.00 の行の添字。字のある III の六角形の最後（lastBrightIII）から MAX_GAP 以内に紫が出て（fullBurst）、その間がどれも六角形に
 * 字の無いフレームなら、字のある III の最後の次にする。CT が律速で III を待った回は、00.00 で六角形が消えても紫は欄の外の短い線
 * だけで、FULL BURST の演出と入りの止まりの後に紫が出る（録画 0414 の 2〜4 回目で 25〜26f 後。V-0951）。六角形が消えた直後の
 * 暗い色は、沈んだ III の色（DIM_HEXAGON_*）に読めることがあるので、字の有無で見る
 */
function fullBurstStart(rows: readonly PanelRow[], lastBrightIII: number, fullBurst: number): number {
  if (lastBrightIII < 0 || fullBurst - lastBrightIII > MAX_GAP) return fullBurst;
  for (let j = lastBrightIII + 1; j < fullBurst; j++) if (!dimmed(rows[j]!)) return fullBurst;
  return lastBrightIII + 1;
}

function hueClass(r: number, g: number, b: number): PanelClass {
  const h = hueOf(r, g, b);
  if (h >= 90 && h <= 160) return '1';
  if (h >= 25 && h <= 70) return '2';
  if (h < 25 || h > 330) return '3';
  return '-';
}

export function classOf(row: PanelRow): PanelClass {
  if (row.magenta >= MAGENTA_MIN) return 'F';
  const max = Math.max(row.r, row.g, row.b);
  const sat = max - Math.min(row.r, row.g, row.b);
  const k = hueClass(row.r, row.g, row.b);
  if (max >= HEXAGON_MAX_MIN && sat >= HEXAGON_SATURATION_MIN) return k;
  const dimColor = dimmed(row) && max >= DIM_HEXAGON_MAX_MIN && sat >= DIM_HEXAGON_SATURATION_MIN;
  return dimColor && (k === '1' || k === '3') ? k : '-';
}

/** 段ごとに読む六角形の色（その段・次の段と、新しいチェーンの I の緑） */
const READS: Record<PanelClass, readonly PanelClass[]> = {
  '-': ['1'],
  '1': ['1', '2'],
  '2': ['2', '3', '1'],
  '3': ['3', 'F', '1'],
  F: ['1'],
};

/** 段の替わり目 1 つ。frame は前の段の色の最後のフレームの次、firstColor は新しい段の色が出た最初のフレーム */
export type StageChange = { frame: number; firstColor: number };

export type PanelEvents = {
  /** I → II の替わり目 */
  oneToTwo: StageChange[];
  /** II → III の替わり目 */
  twoToThree: StageChange[];
  /** III のタイマーの 00.00（フルバーストの紫が出た最初のフレーム） */
  fullBurst: number[];
  /**
   * フルバーストの終わり（六角形の所が橙から灰色に替わったフレーム）。fullBurst と同じ並びで、読めなかった窓は null
   * （次の 00.00 か録画の終わりまでに見つからない）
   */
  fullBurstEnd: (number | null)[];
  /**
   * 段ごとの CT の明け（顔の枠の CT の秒が消えたフレーム）のうち、その段の表示の事象の CT_END_LEAD_MAX 前までにあるもの
   * （CT が律速の発動の明け）。添字 0・1・2 が I・II・III の段
   */
  ctEnd: [number[], number[], number[]];
  /** 段ごとの CT の明けの候補のうち、表示の事象の前にないもの（ゲージを待つ間の明けなど。偽物が混ざる） */
  ctEndOther: [number[], number[], number[]];
  /** 段の外（最初の I の緑の前）で捨てた CT の明けの候補 */
  ctEndOutside: number[];
};

/** フレームの列（frame が 0 から 1 ずつ）から事象を出す。行は frame の順に並んでいること */
export function panelEvents(rows: readonly PanelRow[]): PanelEvents {
  const raw = rows.map(classOf);
  // 前後と違う 1 フレームだけの六角形の色は読めないにする
  const cls = raw.map((k, i) => (k !== 'F' && k !== '-' && raw[i - 1] !== k && raw[i + 1] !== k ? '-' : k));
  const out: PanelEvents = {
    oneToTwo: [],
    twoToThree: [],
    fullBurst: [],
    fullBurstEnd: [],
    ctEnd: [[], [], []],
    ctEndOther: [[], [], []],
    ctEndOutside: [],
  };
  /**
   * フレームごとの段。段は I → II → III → フルバーストの順にだけ進み（替わり目からは新しい段）、各段ではその段と次の段の色と
   * 新しいチェーンの I の緑だけを読む（READS）。フルバースト中の背景の橙を II・III の色と、画面が赤みがかった回の I → II の白い
   * 光りが II の色に戻る途中を III と取り違える（録画 0735 の 3 回目のチェーン）。- は段の外（I の緑の前）
   */
  const stage: PanelClass[] = [];
  /** 00.00 の行の添字（fullBurst と同じ並び。フルバーストの終わりを探す起点） */
  const fullBurstAt: number[] = [];
  let phase = '-' as PanelClass;
  let last: PanelClass = '-';
  let lastAt = -1;
  /** 字のある（沈んでいない）III の六角形を最後に読んだ行（00.00 の起点。fullBurstStart） */
  let lastBrightIII = -1;
  for (let i = 0; i < cls.length; i++) {
    // 最後に読んだ III の六角形が沈んでいたら、沈んだ紫も 00.00（DIM_PURPLE_MIN）。III の段でなければ F は READS で読まない
    const dimFullBurst: boolean =
      last === '3' && dimmed(rows[lastAt]!) && dimmed(rows[i]!) && rows[i]!.purple >= DIM_PURPLE_MIN;
    const k: PanelClass = dimFullBurst ? 'F' : cls[i]!;
    if (READS[phase].includes(k)) {
      const near = k !== last && i - lastAt <= MAX_GAP;
      const change = () => ({ frame: rows[lastAt + 1]!.frame, firstColor: rows[i]!.frame });
      // 替わり目からは新しい段
      const relabel = (to: PanelClass) => {
        for (let j = lastAt + 1; j < i; j++) stage[j] = to;
      };
      if (near && phase === '1' && last === '1' && k === '2') {
        out.oneToTwo.push(change());
        relabel('2');
        phase = '2';
      } else if (near && phase === '2' && last === '2' && k === '3') {
        out.twoToThree.push(change());
        relabel('3');
        phase = '3';
      } else if (near && phase === '3' && last === '3' && k === 'F') {
        // 紫が isMagenta に届かない 00.00（画面が灰色に沈んだ間の沈んだ紫）は戻さない（字の無いフレームが気絶の始まりから続く）
        const at = rows[i]!.magenta >= MAGENTA_MIN ? fullBurstStart(rows, lastBrightIII, i) : i;
        for (let j = at; j < i; j++) stage[j] = 'F';
        out.fullBurst.push(rows[at]!.frame);
        fullBurstAt.push(at);
        phase = 'F';
      } else if (k === '1') phase = '1';
      if (k === '3' && !dimmed(rows[i]!)) lastBrightIII = i;
      last = k;
      lastAt = i;
    }
    stage.push(phase);
  }
  // フルバーストの終わり（00.00 の FB_END_MIN_FRAMES 後から、次の 00.00 の前まで）
  fullBurstAt.forEach((at, k) => {
    const from = at + FB_END_MIN_FRAMES;
    const to = fullBurstAt[k + 1] ?? rows.length;
    let end: number | null = null;
    for (let i = Math.max(from, 1); i < to; i++) {
      const p = rows[i - 1]!;
      const q = rows[i]!;
      if (
        q.magenta === 0 &&
        q.b - p.b >= FB_END_BLUE_JUMP &&
        q.g - p.g >= FB_END_GREEN_JUMP &&
        q.b >= FB_END_BLUE_MIN
      ) {
        end = q.frame;
        break;
      }
    }
    out.fullBurstEnd.push(end);
  });
  const rises = (i: number) => {
    const now = rows[i];
    const prev = rows[i - 1];
    const before = rows[i - 2];
    if (!now || !prev || !before) return false;
    return (
      now.dim - prev.dim >= CT_END_RISE &&
      now.dim >= prev.dim * CT_END_RATIO &&
      prev.white >= CT_DIGITS_WHITE_MIN &&
      before.white >= CT_DIGITS_WHITE_MIN
    );
  };
  const changes = new Set([...out.oneToTwo, ...out.twoToThree].map((c) => c.frame));
  const displays = [out.oneToTwo.map((c) => c.frame), out.twoToThree.map((c) => c.frame), out.fullBurst];
  for (let i = 2; i < rows.length; i++) {
    if (!rises(i)) continue;
    // 偽の上がり（plan/design-burst-panel-recipe.md 1 節）: 2 フレーム続けて上がる（段の待ちが切れて顔が秒を残したまま
    // 滑り出す）・前のフレームで顔が暗くなったばかり（次の段の顔が滑り込む）・替わり目の前後 2f（顔が入れ替わる）・六角形の分類の切り替わり
    if (rises(i - 1) || rises(i + 1)) continue;
    if (rows[i - 1]!.dim < rows[i - 2]!.dim * SLIDE_IN_DROP) continue;
    // 六角形の分類がこのフレームか前のフレームで切り替わった（段の待ちが切れて六角形が消える・光りが終わる。顔も動く）
    if (raw[i] !== raw[i - 1] || raw[i - 1] !== raw[i - 2]) continue;
    const f = rows[i]!.frame;
    if ([-2, -1, 0, 1, 2].some((d) => changes.has(f + d))) continue;
    const s = stage[i];
    if (s !== '1' && s !== '2' && s !== '3') {
      out.ctEndOutside.push(f);
      continue;
    }
    const at = Number(s) - 1;
    const led = displays[at]!.some((e) => e - f >= 0 && e - f <= CT_END_LEAD_MAX);
    (led ? out.ctEnd : out.ctEndOther)[at]!.push(f);
  }
  return out;
}

const COLUMNS = ['frame', 'r', 'g', 'b', 'magenta', 'purple', 'hexWhite', 'white', 'dim'] as const;

export function formatPanelTsv(rows: readonly PanelRow[]): string {
  return `${COLUMNS.join('\t')}\n${rows.map((r) => COLUMNS.map((c) => r[c]).join('\t')).join('\n')}\n`;
}

export function parsePanelTsv(text: string): PanelRow[] {
  const lines = text.trim().split('\n');
  if (lines[0] !== COLUMNS.join('\t')) throw new Error('burst-panel の TSV の見出しが違う');
  return lines.slice(1).map((line) => {
    const [frame, r, g, b, magenta, purple, hexWhite, white, dim] = line.split('\t').map(Number) as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    return { frame, r, g, b, magenta, purple, hexWhite, white, dim };
  });
}
