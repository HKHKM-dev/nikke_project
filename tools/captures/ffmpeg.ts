// ffmpeg / ffprobe の薄いラッパ。録画解析ツールが共有する。
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, createReadStream, openSync, readSync, statSync } from 'node:fs';

export type Probe = {
  codec: string;
  width: number;
  height: number;
  durationSec: number;
  nbFrames: number;
  avgFps: number;
  sizeBytes: number;
};

function parseRatio(value: string | undefined): number {
  if (!value) return 0;
  const [num, den] = value.split('/');
  const n = Number(num);
  const d = den === undefined ? 1 : Number(den);
  return d === 0 ? 0 : n / d;
}

export function ffprobe(file: string): Probe {
  const result = spawnSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=codec_name,width,height,avg_frame_rate,nb_frames',
      '-show_entries',
      'format=duration',
      '-of',
      'json',
      file,
    ],
    { encoding: 'utf8' },
  );
  if (result.status !== 0) throw new Error(`ffprobe failed for ${file}: ${result.stderr}`);
  const json = JSON.parse(result.stdout) as {
    streams?: { codec_name?: string; width?: number; height?: number; avg_frame_rate?: string; nb_frames?: string }[];
    format?: { duration?: string };
  };
  const stream = json.streams?.[0];
  if (!stream) throw new Error(`no video stream in ${file}`);
  return {
    codec: stream.codec_name ?? '?',
    width: stream.width ?? 0,
    height: stream.height ?? 0,
    durationSec: Number(json.format?.duration ?? 0),
    nbFrames: Number(stream.nb_frames ?? 0),
    avgFps: parseRatio(stream.avg_frame_rate),
    sizeBytes: statSync(file).size,
  };
}

/**
 * 撮影を終えた mp4 か: いちばん外の箱に moov と mdat があり（撮り始めは moov だけがある）、断片（moof）が無く、どの箱も終わりまである。OBS は撮影中は断片の並びで書き、
 * 終えると 1 つの mdat と moov に直す
 */
export function mp4Finished(file: string): boolean {
  const total = statSync(file).size;
  const fd = openSync(file, 'r');
  try {
    const head = Buffer.alloc(16);
    const types = new Set<string>();
    for (let at = 0; at < total;) {
      const n = readSync(fd, head, 0, 16, at);
      if (n < 8) return false;
      const type = head.toString('latin1', 4, 8);
      if (type === 'moof') return false;
      types.add(type);
      // 大きさの 1 は後ろの 8 バイトに書くしるし、0 はファイルの終わりまで
      const short = head.readUInt32BE(0);
      if (short === 1 && n < 16) return false;
      const size = short === 1 ? Number(head.readBigUInt64BE(8)) : short === 0 ? total - at : short;
      if (size < 8 || at + size > total) return false;
      at += size;
    }
    return types.has('moov') && types.has('mdat');
  } finally {
    closeSync(fd);
  }
}

export async function sha256(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

export type Crop = { x: number; y: number; w: number; h: number };

/** `x,y,w,h` 形式を解釈する（ffmpeg の crop=w:h:x:y とは並びが違うので注意）。 */
export function parseCrop(value: string): Crop {
  const parts = value.split(',').map((v) => Number(v.trim()));
  if (parts.length !== 4 || parts.some((v) => !Number.isFinite(v))) {
    throw new Error(`--crop は x,y,w,h 形式で指定する（受け取った値: ${value}）`);
  }
  const [x, y, w, h] = parts as [number, number, number, number];
  return { x, y, w, h };
}

export function cropFilter(crop: Crop): string {
  return `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}`;
}

/** fromEnd: 録画の末尾から何秒の所から読むか（-sseof）。そのとき frame はそこから数えた番号 */
export type StillOptions = { crop?: Crop; scale?: number; quality?: number; fromEnd?: number };

/**
 * フレーム番号を指定して静止画を 1 枚書き出す。
 * -ss（時間指定）ではなく select=eq(n,N) を使う。録画にはフレーム落ちがあり、
 * 時間とフレーム番号が比例しないため、番号で取らないと解析結果と対応が取れない。
 */
export function writeStill(video: string, frame: number, out: string, options: StillOptions = {}): void {
  // コンマをフィルタ区切りと解釈させないよう、式全体を単引用符で囲む。
  const filters = [`select='eq(n,${frame})'`];
  if (options.crop) filters.push(cropFilter(options.crop));
  if (options.scale) filters.push(`scale=${options.scale}:-1:flags=lanczos`);
  const seek = options.fromEnd === undefined ? [] : ['-sseof', `-${options.fromEnd}`];
  const args = ['-v', 'error', ...seek, '-i', video, '-vf', filters.join(','), '-fps_mode', 'vfr', '-frames:v', '1'];
  if (options.quality !== undefined) args.push('-q:v', String(options.quality));
  args.push('-y', out);
  const result = spawnSync('ffmpeg', args, { stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`ffmpeg failed writing ${out} (frame ${frame} of ${video})`);
}

/** ffmpeg を起動し、生バイト列を frameBytes 単位で切り出して順に返す。 */
export async function* rawFrames(args: string[], frameBytes: number): AsyncGenerator<Buffer, void, undefined> {
  const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  // 終了の待ち受けは起動時に作る。読み終える前に ffmpeg が終わる（短い区間）と、後から付けた 'close' は来ない
  const done = new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with ${code}: ${stderr}`));
    });
  });
  done.catch(() => {});

  let buffer = Buffer.alloc(0);
  for await (const chunk of child.stdout) {
    buffer = Buffer.concat([buffer, chunk as Buffer]);
    while (buffer.length >= frameBytes) {
      yield buffer.subarray(0, frameBytes);
      buffer = buffer.subarray(frameBytes);
    }
  }
  await done;
}

/** select の式。first〜last（含む。last が無ければ最後まで）を every 枚ごとに選ぶ。コンマはフィルタの区切りと取られないよう \, にする */
export function selectExpr(first: number, last: number | undefined, every = 1): string {
  const range = last === undefined ? `gte(n\\,${first})` : `between(n\\,${first}\\,${last})`;
  return every > 1 ? `${range}*not(mod(n-${first}\\,${every}))` : range;
}

export type FrameReadOptions = {
  /** 切り出し。省くと画面全体（そのときは scale が要る） */
  crop?: Crop;
  /** 切り出した後の大きさと拡大・縮小の方式。省くと切り出したままの大きさ */
  scale?: { w: number; h: number; flags: 'bicubic' | 'area' };
  /** 画素の形式（既定 rgb24）。gray は 1 画素 1 バイト */
  pixFmt?: 'rgb24' | 'gray';
  /**
   * 切り出す前に pixFmt に変える。yuv420p の録画では crop が奇数の幅・位置を偶数に丸める（フレームの区切りもずれる）が、
   * 変えた後なら奇数のまま切れる。変える前と後で切り出す画素の位置が違いうるので、既定は false（切り出してから変える）
   */
  formatFirst?: boolean;
  /** every 枚ごとに取る（既定 1） */
  every?: number;
};

/** croppedFrames の ffmpeg の引数と、1 フレームのバイト数 */
export function croppedFramesArgs(
  video: string,
  first: number,
  last: number | undefined,
  options: FrameReadOptions,
): { args: string[]; frameBytes: number } {
  const { crop, scale, pixFmt = 'rgb24', formatFirst = false, every = 1 } = options;
  const size = scale ?? crop;
  if (size === undefined) throw new Error('croppedFrames: crop か scale が要る');
  if (!Number.isInteger(every) || every < 1)
    throw new Error(`croppedFrames: every は 1 以上の整数（受け取った値: ${every}）`);
  if (last !== undefined && last < first) throw new Error(`croppedFrames: 終わり（${last}）が始め（${first}）より前`);
  const filters = [`select='${selectExpr(first, last, every)}'`];
  if (formatFirst) filters.push(`format=${pixFmt}`);
  if (crop) filters.push(cropFilter(crop));
  if (scale) filters.push(`scale=${scale.w}:${scale.h}:flags=${scale.flags}`);
  const args = ['-v', 'error', '-i', video, '-vf', filters.join(','), '-fps_mode', 'passthrough'];
  // 終わりがあれば、選んだ枚数を出したところで止める（録画の終わりまでデコードしない）
  if (last !== undefined) args.push('-frames:v', String(Math.floor((last - first) / every) + 1));
  args.push('-f', 'rawvideo', '-pix_fmt', pixFmt, 'pipe:1');
  return { args, frameBytes: size.w * size.h * (pixFmt === 'gray' ? 1 : 3) };
}

/**
 * 録画の first〜last（含む。last が無ければ最後まで）のフレームを、切り出して生の画素で返す。n はフレームの番号
 * （tools.md「フレーム番号の約束」）。select を必ず通す（通さないと番号がずれる）
 */
export async function* croppedFrames(
  video: string,
  first: number,
  last: number | undefined,
  options: FrameReadOptions,
): AsyncGenerator<{ n: number; data: Buffer }> {
  const { args, frameBytes } = croppedFramesArgs(video, first, last, options);
  const every = options.every ?? 1;
  let n = first;
  for await (const data of rawFrames(args, frameBytes)) {
    yield { n, data };
    n += every;
  }
}
