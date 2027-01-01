// 録画の取り込み（intake.ts）の純粋な部分: 番号の割り当てと、引数の検査。intake.ts が使い、intake-lib.test.ts でテストする。
// ファイルも git も読まない（使った番号の一覧とキャラの宝物の有無は呼ぶ側が渡す）。不正な引数は Error（intake.ts が使い方と一緒に出す）。
import { RECORDING_ID } from '../../packages/core/src/ids.ts';

/** --id の形（4 桁の番号）。違えば Error */
export function checkRecordingId(id: string): void {
  if (!RECORDING_ID.test(id)) throw new Error('--id は 4 桁の数字（0001〜9999）');
}

/** first から順に n 個の 4 桁の番号（最後が 9999 を超えるなら Error） */
function idsFrom(first: number, n: number): string[] {
  if (first + n - 1 > 9999) throw new Error(`録画の番号が 9999 を超える（${first} から ${n} 本）`);
  return Array.from({ length: n }, (_, i) => String(first + i).padStart(4, '0'));
}

/**
 * 使った番号（手元の録画の JSON とどのブランチの番号。3 桁の古い番号も数として比べる）の最大の次から n 個。数字でない番号
 * （L-AN など）は数えない
 */
export function nextRecordingIds(n: number, used: readonly string[]): string[] {
  return idsFrom(Math.max(0, ...used.filter((x) => /^\d+$/.test(x)).map(Number)) + 1, n);
}

/** --id から順に n 個 */
export function sequentialRecordingIds(start: string, n: number): string[] {
  checkRecordingId(start);
  return idsFrom(Number(start), n);
}

/**
 * まとめて取り込むときの、録画ごとの識別子と注記。--name は元ファイルと同じ数を , で並べ、--note は無いか、1 つ（全部に同じ）か、
 * 元ファイルと同じ数
 */
export function batchNamesAndNotes(
  count: number,
  name: string,
  notes: readonly string[],
): { names: string[]; notes: (string | undefined)[] } {
  const names = name.split(',').map((s) => s.trim());
  if (names.length !== count)
    throw new Error(`--name は元ファイルと同じ数（${count}）を , で並べる（${names.length} 個あった）`);
  if (notes.length > 1 && notes.length !== count)
    throw new Error(`--note は 1 つか、元ファイルと同じ数（${count}）を繰り返す（${notes.length} 個あった）`);
  return { names, notes: names.map((_, i) => (notes.length === 1 ? notes[0] : notes[i])) };
}

/** まとめて取り込むときに、録画ごとに書ける引数 */
export const PER_RECORDING_FLAGS = ['rid', 'controlled', 'treasure'] as const;

/**
 * まとめて取り込むときの、録画ごとの値（PER_RECORDING_FLAGS）。; で区切って録画ごとに書くか、区切らずに全部に同じ値を書く。
 * 区切るときは元ファイルと同じ数。値が無ければ全部 undefined
 */
export function perRecording(flag: string, value: string | undefined, count: number): (string | undefined)[] {
  if (value === undefined || !value.includes(';')) return Array.from({ length: count }, () => value);
  const parts = value.split(';').map((s) => s.trim());
  if (parts.length !== count)
    throw new Error(`${flag} を ; で区切るときは元ファイルと同じ数（${count}）を並べる（${parts.length} 個あった）`);
  return parts.map((s) => (s === '' ? undefined : s));
}

/** intake.ts の引数（parseArgs の options）。子のプロセスへ渡す引数（childArgs）も、この形で読まれる */
export const INTAKE_OPTIONS = {
  id: { type: 'string' },
  name: { type: 'string' },
  folder: { type: 'string', default: 'range' },
  date: { type: 'string' },
  rid: { type: 'string' },
  controlled: { type: 'string' },
  target: { type: 'string' },
  level: { type: 'string' },
  element: { type: 'string' },
  mode: { type: 'string' },
  'fixed-spec': { type: 'string' },
  'build-snapshot': { type: 'string' },
  'auto-fire': { type: 'string' },
  'auto-burst': { type: 'string' },
  treasure: { type: 'string' },
  note: { type: 'string', multiple: true, default: [] as string[] },
  copy: { type: 'boolean', default: false },
  'no-backup': { type: 'boolean', default: false },
  'no-push': { type: 'boolean', default: false },
  unfinished: { type: 'boolean', default: false },
  'list-record': { type: 'boolean', default: false },
  // 1 本ずつの取り込み（まとめて取り込む親が渡す。人は使わない）
  child: { type: 'boolean', default: false },
} as const;

/**
 * まとめて取り込むときに、1 本ずつの子のプロセス（--child）へ渡す引数。値は --キー=値 で渡し（--rid -,-,300 や - で始まる --note を、
 * 子の parseArgs が引数の名前と取り違えないように）、元ファイルは -- の後に置く。値の無い（undefined の）キーは渡さない
 */
export function childArgs(input: {
  src: string;
  id: string;
  name: string;
  note: string | undefined;
  /** 全部の録画に同じに渡す --キーと値 */
  shared: readonly (readonly [string, string | undefined])[];
  /** 値の無いフラグ（--copy など） */
  flags: readonly string[];
}): string[] {
  const valued: (readonly [string, string | undefined])[] = [
    ['--id', input.id],
    ['--name', input.name],
    ['--note', input.note],
    ...input.shared,
  ];
  return [
    '--child',
    ...valued.flatMap(([k, v]) => (v === undefined ? [] : [`${k}=${v}`])),
    ...input.flags,
    '--',
    input.src,
  ];
}

/** 識別子（命名規約。英小文字・数字・-・_・+、頭は英小文字か数字）か */
export function isRecordingName(name: string): boolean {
  return /^[a-z0-9][a-z0-9_+-]*$/.test(name);
}

/** on・off の引数（無ければ null） */
export function parseOnOff(value: string | undefined, flag: string): boolean | null {
  if (value === undefined) return null;
  if (value === 'on') return true;
  if (value === 'off') return false;
  throw new Error(`${flag} は on か off`);
}

/**
 * --rid 271,-,870 を、枠の順の rid の並びにする（- は空枠で null。plan/design-rouge.md 2.1 節）。省略は空の並び。枠は 1〜5 で、
 * 最後の枠は埋まっていること
 */
export function parseRidArg(arg: string | undefined): (number | null)[] {
  if (arg === undefined) return [];
  const rids = arg.split(',').map((s) => {
    const t = s.trim();
    if (t === '-') return null;
    if (!/^[1-9]\d*$/.test(t)) throw new Error(`--rid は rid（正の整数）か空枠の - を , で並べる（${t}）`);
    return Number(t);
  });
  if (rids.length > 5) throw new Error(`--rid は 5 枠まで（${rids.length} 枠）`);
  if (rids[rids.length - 1] === null) throw new Error('--rid の最後の枠が空枠（後ろの空枠は書かない）');
  return rids;
}

/** --controlled <枠> を枠の番号にする。省略は null。枠は --rid の埋まった枠（--rid が無ければ範囲は見ない） */
export function parseControlledArg(arg: string | undefined, rids: readonly (number | null)[]): number | null {
  if (arg === undefined) return null;
  const slot = Number(arg);
  if (!Number.isInteger(slot) || slot < 1 || (rids.length > 0 && (rids[slot - 1] ?? null) === null))
    throw new Error(`--controlled の枠 ${arg} が --rid の埋まった枠でない`);
  return slot;
}

/**
 * --treasure <枠>:<段階>,...（段階は 0〜3。0 は宝物なし）を、枠（1 始まり）→ 段階にする。枠は --rid の中で、そのキャラが宝物を持つこと
 * （hasTreasure は rid で引く）
 */
export function parseTreasureArg(
  arg: string | undefined,
  rids: readonly (number | null)[],
  hasTreasure: (rid: number) => boolean,
): Map<number, number> {
  const phases = new Map<number, number>();
  for (const t of arg?.split(',') ?? []) {
    const m = /^(\d+):([0-3])$/.exec(t.trim());
    if (!m) throw new Error(`--treasure は <枠>:<段階（0〜3。0 は宝物なし）> を , で並べる（${t}）`);
    const slot = Number(m[1]);
    const rid = rids[slot - 1] ?? null;
    if (rid === null) throw new Error(`--treasure の枠 ${slot} が --rid に無い`);
    if (!hasTreasure(rid)) throw new Error(`--treasure の枠 ${slot}（rid ${rid}）のキャラは宝物を持たない`);
    phases.set(slot, Number(m[2]));
  }
  return phases;
}

/** 押さえた番号の並びの名前（commit の題名。「録画 0640」「録画 0640〜0644」） */
export function reservedLabel(ids: readonly string[]): string {
  return `録画 ${ids[0]}${ids.length > 1 ? `〜${ids[ids.length - 1]}` : ''}`;
}

/** drive: の取り込み元が撮影の途中までの版だったとき、次に Drive の版を見るまで待つ長さ */
export const UPLOAD_POLL_MS = 30_000;

/** Drive の版を見直す回数の上限（10 分。終わりまでの版は、撮り終わりの 9 分後に上がったことがある。録画 1127） */
export const UPLOAD_POLL_LIMIT = 20;

/** 取り寄せた版。version は中身のハッシュ、finished は撮影を終えた（取り込んでよい）版か */
export type Fetched = { version: string; finished: boolean };

/**
 * 撮影を終えた版が取れるまで待つ（intake.ts の drive:）。fetch で取り寄せ、終えていなければ UPLOAD_POLL_MS ごとに current（Drive の
 * いまの版）を見て、替わっていたら取り寄せ直す。UPLOAD_POLL_LIMIT 回見ても取れなければ null。待つ間の retryable が true の失敗は
 * 1 回に数えて続け、ほかの失敗はそのまま投げる
 */
export async function waitFinished<T extends Fetched>(
  fetch: () => Promise<T>,
  current: () => Promise<string>,
  {
    sleep,
    retryable,
    log,
  }: {
    sleep: (ms: number) => Promise<unknown>;
    retryable: (error: unknown) => boolean;
    log: (line: string) => void;
  },
): Promise<T | null> {
  let got = await fetch();
  for (let i = 1; !got.finished; i++) {
    if (i > UPLOAD_POLL_LIMIT) return null;
    log(
      `撮影の途中までの版なので、${UPLOAD_POLL_MS / 1000} 秒待って Drive の版を見直す（${i}/${UPLOAD_POLL_LIMIT} 回目）`,
    );
    await sleep(UPLOAD_POLL_MS);
    try {
      if ((await current()) !== got.version) got = await fetch();
    } catch (error) {
      if (!retryable(error)) throw error;
      log(`Drive を読めなかった: ${(error as Error).message}`);
    }
  }
  return got;
}

/**
 * Drive の版が version のままなら move で移し、移した後も同じ版かを見る（移した後も Drive for desktop が新しい版を上げうる）。
 * 違う版があれば、移す前（moved が null）か後かと、その版を返す
 */
export async function moveSameVersion<R>(
  version: string,
  before: () => Promise<string>,
  move: () => Promise<R>,
  after: (moved: R) => Promise<string>,
): Promise<{ moved: R; other: null } | { moved: R | null; other: string }> {
  const now = await before();
  if (now !== version) return { moved: null, other: now };
  const moved = await move();
  const then = await after(moved);
  return { moved, other: then === version ? null : then };
}
