// クラウドの往復（cloud-sync.ts）を、手元に立てた偽の受け口と仮の置き場所で通しで回す。受け口の決まり（衝突は別名・消すのは
// md5 が合うときだけ・作り直すと更新時刻が変わる）は tools/drive/gateway/Code.gs と同じにする。読みをサービスアカウントで行う形
// （sync-reader.ts）も、同じサーバーに立てた偽の Drive API とトークンの受け口で同じ流れを回す。
import { execFile } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const md5 = (b: Buffer) => createHash('md5').update(b).digest('hex');
/** 偽の Drive の nikke_sync（パス → 中身と更新時刻）と、受けた操作の数 */
const drive = new Map<string, { buf: Buffer; modified: string }>();
const calls: Record<string, number> = {};
let clock = 0;
const setDrive = (path: string, text: string | Buffer) =>
  drive.set(path, { buf: Buffer.from(text), modified: new Date(Date.UTC(2026, 9, 30, 0, 0, clock++)).toISOString() });
/** true なら、合言葉が違うときと同じく全部断る（偽の Drive API は 403） */
let refuse = false;
/** Drive API が全体の CLAUDE.md を探す呼び出しだけを断る */
let refuseClaudeMd = false;
/** Drive API が、ファイルごとに中身の読み取りを初めの何回か、1 分あたりの利用上限で断る */
let limitMedia = 0;
const mediaTries = new Map<string, number>();
/** true なら、受け口が鍵を取れなかったときと同じく、書く操作だけ断る */
let busy = false;
/**
 * あれば、scratch/ の一覧（受け口の snapshot か、Drive API の scratch の中の一覧）を受けた時の中身で答えを作り、arrived を呼んでから
 * release まで返さない
 */
let holdScratch: { arrived: () => void; release: Promise<void> } | null = null;
/** 答えを返す（scratch/ の一覧なら holdScratch で止める） */
function reply(res: ServerResponse, status: number, body: string | Buffer, scratchListing: boolean): void {
  const hold = scratchListing ? holdScratch : null;
  hold?.arrived();
  void (hold?.release ?? Promise.resolve()).then(() => {
    res.writeHead(status, typeof body === 'string' ? { 'content-type': 'application/json' } : {});
    res.end(body);
  });
}

type Req = { op: string; prefix?: string; path?: string; content?: string; baseMd5?: string | null };
function answer(req: Req): Record<string, unknown> {
  calls[req.op] = (calls[req.op] ?? 0) + 1;
  if (refuse) return { ok: false, error: '合言葉が違う' };
  if (busy && (req.op === 'put' || req.op === 'trash'))
    return { ok: false, error: 'ほかの書き込みが終わらないので、書かなかった' };
  const at = req.path === undefined ? undefined : drive.get(req.path)?.buf;
  if (req.op === 'snapshot')
    return {
      ok: true,
      files: [...drive]
        .filter(([p]) => p.startsWith(`${req.prefix}/`))
        .map(([path, f]) => ({ path, size: f.buf.length, modified: f.modified })),
    };
  if (req.op === 'get')
    return at === undefined ? { ok: true, missing: true } : { ok: true, md5: md5(at), content: at.toString('base64') };
  if (req.op === 'put') {
    const b = Buffer.from(req.content!, 'base64');
    if (at !== undefined && md5(at) === md5(b)) return { ok: true, md5: md5(b), path: req.path, unchanged: true };
    if (at !== undefined && md5(at) !== req.baseMd5) {
      const other = req.path!.replace(/(\.[^.]+)$/, '.conflict-cloud$1');
      setDrive(other, b);
      return { ok: true, md5: md5(b), path: other, conflict: true };
    }
    setDrive(req.path!, b);
    return { ok: true, md5: md5(b), path: req.path };
  }
  if (req.op === 'trash') {
    if (at === undefined) return { ok: true, missing: true };
    if (md5(at) !== req.baseMd5) return { ok: true, skipped: 'changed' };
    drive.delete(req.path!);
    return { ok: true };
  }
  return { ok: false, error: `知らない操作: ${req.op}` };
}

const FOLDER = 'application/vnd.google-apps.folder';
/** 偽の Drive API（v3 の files.list と alt=media だけ）。フォルダの ID は d:<パス>（nikke_sync は d:）、ファイルの ID は f:<パス> */
function driveApi(url: URL, res: ServerResponse): void {
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (refuse) return send(403, { error: 'forbidden' });
  const media = /^\/drive\/v3\/files\/(.+)$/.exec(url.pathname);
  if (media !== null) {
    calls['media'] = (calls['media'] ?? 0) + 1;
    const path = decodeURIComponent(media[1]!).slice(2);
    const tries = (mediaTries.get(path) ?? 0) + 1;
    mediaTries.set(path, tries);
    if (tries <= limitMedia)
      return send(403, { error: { errors: [{ domain: 'usageLimits', reason: 'rateLimitExceeded' }] } });
    const f = drive.get(path);
    if (f === undefined) return send(404, { error: 'notFound' });
    res.writeHead(200);
    return void res.end(f.buf);
  }
  calls['list'] = (calls['list'] ?? 0) + 1;
  const q = url.searchParams.get('q') ?? '';
  if (refuseClaudeMd && q.includes("'CLAUDE.md'")) return send(403, { error: 'forbidden' });
  if (q.startsWith("name = 'nikke_sync'"))
    return send(200, { files: [{ id: 'd:', name: 'nikke_sync', mimeType: FOLDER }] });
  const m = /^'d:([^']*)' in parents and trashed = false(?: and name = '([^']*)')?$/.exec(q);
  if (m === null) return send(400, { error: `知らない検索式: ${q}` });
  const at = m[1] === '' ? '' : `${m[1]}/`;
  const kids = new Map<string, Record<string, string>>();
  for (const [path, f] of drive) {
    if (!path.startsWith(at)) continue;
    const [name, ...rest] = path.slice(at.length).split('/');
    if (m[2] !== undefined && name !== m[2]) continue;
    kids.set(
      name!,
      rest.length > 0
        ? { id: `d:${at}${name}`, name: name!, mimeType: FOLDER }
        : {
            id: `f:${path}`,
            name: name!,
            mimeType: 'text/plain',
            size: String(f.buf.length),
            modifiedTime: f.modified,
          },
    );
  }
  reply(res, 200, JSON.stringify({ files: [...kids.values()] }), m[1] === 'scratch' && m[2] === undefined);
}

function serve(req: IncomingMessage, res: ServerResponse): void {
  let body = '';
  req.on('data', (c: Buffer) => (body += c.toString()));
  req.on('end', () => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname.startsWith('/drive/')) return driveApi(url, res);
    if (url.pathname === '/token') return reply(res, 200, JSON.stringify({ access_token: 'token' }), false);
    const parsed = JSON.parse(body) as Req;
    reply(res, 200, JSON.stringify(answer(parsed)), parsed.op === 'snapshot' && parsed.prefix === 'scratch');
  });
}

let server: Server;
let tmp: string;
let env: NodeJS.ProcessEnv;
const repo = () => join(tmp, 'repo');
const state = (name: string) => join(tmp, 'home', '.cache', 'nikke-sync', name);
const script = join(import.meta.dirname, 'cloud-sync.ts');
const run = (flag: string) =>
  new Promise<string>((resolve, reject) =>
    execFile(process.execPath, [script, flag], { env }, (err, stdout) => (err ? reject(err) : resolve(stdout))),
  );
const restLog = () => (existsSync(state('pull-rest.log')) ? readFileSync(state('pull-rest.log'), 'utf8') : '');
/** --pull を回し、裏の --pull-rest が終わるまで待つ（ログに 1 行足したら終わり）。--pull の出力と、ログに足した行を返す */
async function pull(): Promise<{ out: string; rest: string }> {
  const lines = restLog().split('\n').length;
  const out = await run('--pull');
  for (let i = 0; i < 100; i++) {
    const log = restLog().split('\n');
    if (log.length > lines) return { out, rest: log.slice(lines - 1).join('\n') };
    await sleep(100);
  }
  throw new Error('--pull-rest が終わらない');
}

/** 手元で変え・増やし・消し、Drive 側でも同じファイルを変えてから --push を回す（--pull の後に呼ぶ）。--push の出力を返す */
async function editAndPush(): Promise<{ systemMessage: string }> {
  writeFileSync(join(repo(), 'private/owner.md'), 'owner edited\n');
  writeFileSync(join(repo(), 'scratch/made.md'), 'made\n');
  rmSync(join(repo(), 'scratch/old.md'));
  setDrive('scratch/notes/new.md', 'changed on desktop\n');
  writeFileSync(join(repo(), 'scratch/notes/new.md'), 'changed in cloud\n');
  return JSON.parse(await run('--push')) as { systemMessage: string };
}

/**
 * 読みの道ごとに、同じ流れを回す。テストはどの順でも通るように、仮の置き場所・偽の Drive・受けた操作の数を beforeEach で作り直し、
 * 前の段の状態（--pull や --push の後）が要るテストは、自分の中でその段を回す
 */
describe.each(['受け口', 'サービスアカウント'] as const)('drive/cloud-sync（読みは%s）', (via) => {
  let origin: string;
  let key: string;
  beforeAll(async () => {
    server = createServer(serve);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      type: 'pkcs8',
      format: 'pem',
    }) as string;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    drive.clear();
    for (const k of Object.keys(calls)) delete calls[k];
    refuse = false;
    refuseClaudeMd = false;
    limitMedia = 0;
    mediaTries.clear();
    busy = false;
    holdScratch = null;
    tmp = mkdtempSync(join(tmpdir(), 'cloud-sync-'));
    env = {
      PATH: process.env['PATH'],
      HOME: join(tmp, 'home'),
      // Windows の os.homedir() は HOME でなく USERPROFILE を見る
      USERPROFILE: join(tmp, 'home'),
      CLAUDE_CODE_REMOTE: 'true',
      CLAUDE_PROJECT_DIR: repo(),
      CLAUDE_CONFIG_DIR: join(tmp, 'claude'),
      NIKKE_CAPTURES_DIR: join(tmp, 'captures'),
      NIKKE_DRIVE_GATEWAY_URL: `${origin}/exec`,
      ...(via === 'サービスアカウント'
        ? {
            NIKKE_DRIVE_SA_KEY: JSON.stringify({
              client_email: 'sa@example',
              private_key: key,
              token_uri: `${origin}/token`,
            }),
            NIKKE_DRIVE_API: `${origin}/drive/v3`,
          }
        : {}),
    };
    mkdirSync(repo(), { recursive: true });
    setDrive('private/owner.md', 'owner\n');
    setDrive('claude/CLAUDE.md', '# 言語設定\n');
    setDrive('claude/projects/D--nikke-project/memory/MEMORY.md', '- [a](a.md) — x\n');
    setDrive('scratch/old.md', 'old\n');
    setDrive('scratch/notes/new.md', 'new\n');
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  /** 中身を読んだ回数（受け口の get か、Drive API の alt=media） */
  const reads = () => (via === '受け口' ? calls['get'] : calls['media']) ?? 0;

  it('--pull は private/・CLAUDE.md を置き（メモリの写しは置かない）、裏の --pull-rest が scratch/ を置く', async () => {
    const { out, rest } = await pull();
    expect(out).toContain('Drive から private/ を 1 件置いた');
    expect(out).toContain('scratch/ は、裏の --pull-rest が新しいものから Drive に合わせている');
    expect(readFileSync(join(repo(), 'private/owner.md'), 'utf8')).toBe('owner\n');
    expect(existsSync(join(tmp, 'claude', 'projects'))).toBe(false);
    const claudeMd = readFileSync(join(tmp, 'claude', 'CLAUDE.md'), 'utf8');
    expect(claudeMd.startsWith('# 言語設定')).toBe(true);
    expect(claudeMd).toContain('# クラウドのセッション');
    expect(rest).toContain('2 件置いた（取るものは 2 件）');
    expect(readFileSync(join(repo(), 'scratch/notes/new.md'), 'utf8')).toBe('new\n');
    expect(Object.keys(JSON.parse(readFileSync(state('base.json'), 'utf8')).files)).toHaveLength(3);
    expect(existsSync(state('lock'))).toBe(false);
    expect(existsSync(state('pull-rest.pid'))).toBe(false);
  });

  it('動かない環境では、手で回す --pull-rest だけが理由を出し、フックの --pull・--push は黙って終わる', async () => {
    const full = env;
    for (const [missing, why] of [
      ['CLAUDE_CODE_REMOTE', 'Claude Code のクラウドのセッションではない'],
      ['NIKKE_DRIVE_GATEWAY_URL', 'NIKKE_DRIVE_GATEWAY_URL'],
    ] as const) {
      env = { ...full, [missing]: undefined };
      expect(await run('--pull-rest')).toContain(why);
      expect(await run('--pull')).toBe('');
      expect(await run('--push')).toBe('');
    }
    expect(calls).toEqual({});
  });

  it('Drive で変わっていなければ、取り直すのは全体の CLAUDE.md だけ', async () => {
    await pull();
    const before = reads();
    const { out, rest } = await pull();
    expect(out).toContain('Drive から private/ を 0 件置いた');
    expect(rest).toContain('0 件置いた（取るものは 0 件）');
    expect(reads()).toBe(before + 1);
  });

  it('--push は変えた・増やした・消したものだけを戻し、Drive 側も変わっていれば別名で置く', async () => {
    await pull();
    const out = await editAndPush();
    expect(out.systemMessage).toContain('Drive に戻した: 3 件、ごみ箱へ: 1 件');
    expect(drive.get('private/owner.md')?.buf.toString()).toBe('owner edited\n');
    expect(drive.get('scratch/made.md')?.buf.toString()).toBe('made\n');
    expect(drive.has('scratch/old.md')).toBe(false);
    expect(drive.get('scratch/notes/new.conflict-cloud.md')?.buf.toString()).toBe('changed in cloud\n');
    // 変わっていなければ何も送らない
    const before = calls['put'];
    expect(await run('--push')).toBe('');
    expect(calls['put']).toBe(before);
  });

  it('置き場所のフォルダごと手元に無ければ、その下を Drive から消さない', async () => {
    await pull();
    rmSync(join(repo(), 'scratch'), { recursive: true });
    rmSync(join(repo(), 'private/owner.md'));
    const out = JSON.parse(await run('--push')) as { systemMessage: string };
    expect(out.systemMessage).toContain('ごみ箱へ: 1 件');
    expect(out.systemMessage).toContain('消していない: 2 件（手元に置き場所のフォルダが無い: scratch/）');
    expect(drive.has('private/owner.md')).toBe(false);
    expect(drive.has('scratch/old.md')).toBe(true);
    expect(drive.has('scratch/notes/new.md')).toBe(true);
    // 次の取り直しで手元に戻る
    await pull();
    expect(readFileSync(join(repo(), 'scratch/old.md'), 'utf8')).toBe('old\n');
  });

  it('前の版が基準に残したメモリの写しを、手元に無くても Drive から消さない（使い回された VM）', async () => {
    await pull();
    const path = 'claude/projects/D--nikke-project/memory/MEMORY.md';
    const sum = md5(drive.get(path)!.buf);
    const base = JSON.parse(readFileSync(state('base.json'), 'utf8'));
    base.files[path] = sum;
    writeFileSync(state('base.json'), JSON.stringify(base));
    expect(await run('--push')).toBe('');
    expect(drive.has(path)).toBe(true);
  });

  it('全体の CLAUDE.md を取れなければ、前に書いたものを残して知らせる', async () => {
    await pull();
    const at = join(tmp, 'claude', 'CLAUDE.md');
    const before = readFileSync(at, 'utf8');
    if (via === 'サービスアカウント') {
      // 通信の失敗を「無い」と取り違えない
      refuseClaudeMd = true;
      expect((await pull()).out).toMatch(/全体の CLAUDE\.md を取れなかった: .*403/);
      refuseClaudeMd = false;
    }
    drive.delete('claude/CLAUDE.md');
    expect((await pull()).out).toMatch(/全体の CLAUDE\.md を取れなかった: .*(Drive に無い|がありません)/);
    expect(readFileSync(at, 'utf8')).toBe(before);
  });

  it('次の取り直しは、衝突として送った版を Drive の版で上書きし、Drive で消えたものを手元からも消す', async () => {
    await pull();
    await editAndPush();
    drive.delete('scratch/made.md');
    expect((await pull()).rest).toContain('件置いた');
    expect(readFileSync(join(repo(), 'scratch/notes/new.md'), 'utf8')).toBe('changed on desktop\n');
    expect(readFileSync(join(repo(), 'scratch/notes/new.conflict-cloud.md'), 'utf8')).toBe('changed in cloud\n');
    expect(existsSync(join(repo(), 'scratch/made.md'))).toBe(false);
    expect(readFileSync(join(repo(), 'private/owner.md'), 'utf8')).toBe('owner edited\n');
  });

  it('断られたら、手元をそのままにして、何を確かめるかを 1 つにまとめて知らせる', async () => {
    await pull();
    await editAndPush();
    const base = readFileSync(state('base.json'), 'utf8');
    refuse = true;
    try {
      const { out, rest } = await pull();
      expect(out).toContain(
        via === '受け口'
          ? 'private/を取れなかった: 受け口が断った（snapshot）: 合言葉が違う。合言葉'
          : 'private/を取れなかった: サービスアカウントで読めなかった: Drive API /files が失敗（403）',
      );
      expect(out).toContain('確かめ方は plan/cloud-guide.md「困ったとき」');
      expect(out).not.toContain('Drive から private/ を');
      expect(rest).toContain('private/・scratch/を取れなかった');
      expect(readFileSync(join(repo(), 'private/owner.md'), 'utf8')).toBe('owner edited\n');
      expect(JSON.parse(readFileSync(state('base.json'), 'utf8'))).toEqual(JSON.parse(base));
    } finally {
      refuse = false;
    }
  });

  describe.runIf(via === 'サービスアカウント')('Drive の 1 分あたりの利用上限（待ちは 1/1000 に縮めて回す）', () => {
    const shortWaits = `import t from 'node:timers/promises'; import { syncBuiltinESMExports } from 'node:module';
      const wait = t.setTimeout; t.setTimeout = (ms) => wait(ms / 1000); syncBuiltinESMExports();`;
    const runShort = (flag: string) =>
      promisify(execFile)(process.execPath, [script, flag], {
        env: { ...env, NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(shortWaits)}` },
      });

    it('--pull-rest は、枠が空くまで待って全部取る', async () => {
      limitMedia = 3;
      const { stdout, stderr } = await runShort('--pull-rest');
      expect(stderr).toContain('65 秒待って再試行する');
      expect(stdout).toContain('3 件置いた（取るものは 3 件）');
      expect(stdout).not.toContain('失敗');
    });

    it('待っても取れなければ、共有や鍵でなく、取り直しを案内する', async () => {
      limitMedia = Infinity;
      const { stdout } = await runShort('--pull-rest');
      expect(stdout).toContain('3 件が失敗した');
      expect(stdout).toContain('利用上限に当たった。1 分ほどおいて取り直す');
      expect(stdout).not.toContain('NIKKE_DRIVE_SA_KEY');
    });

    it('始めのフックの --pull は、枠が空くまで待たない', async () => {
      limitMedia = Infinity;
      const { stdout, stderr } = await runShort('--pull');
      expect(stderr).toContain('5 秒待って再試行する');
      expect(stderr).not.toContain('65 秒');
      expect(stdout).toContain('利用上限に当たった。1 分ほどおいて取り直す');
      // 裏の --pull-rest が終わってから、仮の置き場所を片付ける
      await expect.poll(restLog, { timeout: 10_000 }).toContain('裏の取り寄せ');
    });
  });

  it('受け口が鍵を取れずに断ったら、基準を進めず、次の応答の終わりに同じものを送る', async () => {
    await pull();
    const files = () => (JSON.parse(readFileSync(state('base.json'), 'utf8')) as { files: unknown }).files;
    const before = files();
    writeFileSync(join(repo(), 'private/owner.md'), 'owner edited\n');
    rmSync(join(repo(), 'scratch/old.md'));
    busy = true;
    const out = JSON.parse(await run('--push')) as { systemMessage: string };
    expect(out.systemMessage).not.toContain('Drive に戻した');
    expect(out.systemMessage).toContain('Drive に戻す: 1 件が失敗した（次の応答の終わりにやり直す）');
    expect(out.systemMessage).toContain('ごみ箱へ移す: 1 件が失敗した（次の応答の終わりにやり直す）');
    expect(files()).toEqual(before);
    expect(drive.get('private/owner.md')?.buf.toString()).toBe('owner\n');
    busy = false;
    const again = JSON.parse(await run('--push')) as { systemMessage: string };
    expect(again.systemMessage).toBe('Drive との往復: Drive に戻した: 1 件、ごみ箱へ: 1 件');
    expect(drive.get('private/owner.md')?.buf.toString()).toBe('owner edited\n');
    expect(drive.has('scratch/old.md')).toBe(false);
  });

  it('裏の --pull-rest が一覧を取った後に --push が送ったものは、一覧に無くても手元から消さない', async () => {
    await pull();
    let arrived!: () => void;
    let release!: () => void;
    const listed = new Promise<void>((resolve) => (arrived = resolve));
    holdScratch = { arrived, release: new Promise<void>((resolve) => (release = resolve)) };
    try {
      const rest = run('--pull-rest');
      await listed;
      // 一覧（race.md の無い中身）を返す前に、最初の応答で作ったものを応答の終わりに送る
      writeFileSync(join(repo(), 'scratch/race.md'), 'race\n');
      expect((JSON.parse(await run('--push')) as { systemMessage: string }).systemMessage).toContain(
        'Drive に戻した: 1 件',
      );
      release();
      expect(await rest).toContain('件置いた');
    } finally {
      release();
      holdScratch = null;
    }
    expect(readFileSync(join(repo(), 'scratch/race.md'), 'utf8')).toBe('race\n');
    expect(JSON.parse(readFileSync(state('base.json'), 'utf8')).files['scratch/race.md']).toBe(
      md5(Buffer.from('race\n')),
    );
    // 次の応答の終わりに送り直さない
    expect(await run('--push')).toBe('');
  });

  it('読みに使わないほうの道は呼ばない（サービスアカウントで読むときは、受け口は書くことにだけ使う）', async () => {
    await pull();
    await editAndPush();
    await pull();
    if (via === '受け口') expect(calls['list'] ?? 0).toBe(0);
    else expect([calls['snapshot'] ?? 0, calls['get'] ?? 0]).toEqual([0, 0]);
  });
});
