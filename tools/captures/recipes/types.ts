// 読み取りのレシピ（plan/design-records-automation.md 3.4 節）。
// レシピは「録画 → 観測値の列」の手順を 1 つのモジュールにしたもの。名前と版を持ち、出力の観測値の method.tool に
// `recipe:<名前>@<版>` を書く。目で数える値はレシピの外（観測値の method.note に書く）。
import type {
  Observation,
  ObservationDraft,
  ObservationKind,
} from '../../../packages/core/src/records/observations/types.ts';
import type { RecordingEntry } from '../../../packages/core/src/records/recordings.ts';

/** レシピに渡す文脈 */
export type RecipeContext = {
  recording: RecordingEntry;
  /** 録画の実体のパス */
  video: string;
  /** 中間出力のキャッシュを置く所（録画ごと。追跡しない） */
  derivedDir: string;
  /** 観測値の source に書く検証記録の ID */
  source: string;
  /** 観測値の readAt（YYYY-MM-DD） */
  readAt: string;
  /** レシピごとの引数（--opt key=value） */
  options: Readonly<Record<string, string>>;
  /** 進み具合や注意を出す */
  log: (message: string) => void;
};

/** レシピの出力。id・recording・source・readAt は read.ts が埋める */
export type RecipeObservation = ObservationDraft;

export type Recipe = {
  name: string;
  version: number;
  /** 何を出すか（1〜2 文） */
  describe: string;
  /** --opt で受ける引数の説明（key → 説明） */
  options: Readonly<Record<string, string>>;
  run: (ctx: RecipeContext) => Promise<RecipeObservation[]>;
};

export function toolName(recipe: Pick<Recipe, 'name' | 'version'>): string {
  return `recipe:${recipe.name}@${recipe.version}`;
}

/** 観測値の骨。description と method.note はレシピが埋める */
export function observation(
  recipe: Pick<Recipe, 'name' | 'version'>,
  kind: ObservationKind,
  value: number | number[],
  description: string,
  note: string,
  extra: Partial<Pick<Observation, 'unit' | 'use' | 'spread'>> = {},
): RecipeObservation {
  return {
    kind,
    use: extra.use ?? 'record',
    value,
    ...(extra.unit === undefined ? {} : { unit: extra.unit }),
    ...(extra.spread === undefined ? {} : { spread: extra.spread }),
    description,
    method: { tool: toolName(recipe), note },
  };
}

/** 小数を桁で丸める（観測値に書く割合） */
export function roundTo(value: number, digits: number): number {
  const p = 10 ** digits;
  return Math.round(value * p) / p;
}

/** --opt ranges の区間の並び（a-b,c-d。動画のフレーム。両端を含む） */
export function parseRanges(text: string): { from: number; to: number }[] {
  return text
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '')
    .map((s) => {
      const m = /^(\d+)-(\d+)$/.exec(s);
      if (m === null) throw new Error(`--opt ranges は a-b をカンマで並べる: ${s}`);
      const from = Number(m[1]);
      const to = Number(m[2]);
      if (from > to) throw new Error(`--opt ranges の始めが終わりより後: ${s}`);
      return { from, to };
    });
}

/** --opt の文字を数にする。空の値は 0 でなく NaN（Number('') は 0） */
const toNumber = (raw: string): number => (raw.trim() === '' ? NaN : Number(raw));

/** --opt の有限の数（無ければ fallback） */
export function numOption<T extends number | undefined>(
  ctx: Pick<RecipeContext, 'options'>,
  key: string,
  fallback: T,
): number | T {
  const raw = ctx.options[key];
  if (raw === undefined) return fallback;
  const v = toNumber(raw);
  if (!Number.isFinite(v)) throw new Error(`--opt ${key} は数: ${raw}`);
  return v;
}

/** --opt の必須の正の数。what は、無いときの誤りに出す値の説明 */
export function requiredPositive(ctx: Pick<RecipeContext, 'options'>, key: string, what: string): number {
  const v = numOption(ctx, key, undefined);
  if (v === undefined) throw new Error(`--opt ${key}=<${what}> が要る`);
  if (v <= 0) throw new Error(`--opt ${key} は正の数: ${ctx.options[key]}`);
  return v;
}

/** --opt の min 以上の整数（無ければ fallback） */
export function intOption(
  ctx: Pick<RecipeContext, 'options'>,
  key: string,
  fallback: number | undefined,
  min = 0,
): number | undefined {
  const raw = ctx.options[key];
  if (raw === undefined) return fallback;
  const v = toNumber(raw);
  if (!Number.isInteger(v) || v < min) throw new Error(`--opt ${key} は ${min} 以上の整数: ${raw}`);
  return v;
}
