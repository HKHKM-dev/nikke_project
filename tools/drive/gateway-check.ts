// Apps Script の受け口の動作確認（plan/design-cloud-environment.md 9 節の段 ②）。公開した後に 1 回回す。
//   npm run drive:gateway-check    （NIKKE_DRIVE_GATEWAY_URL・NIKKE_DRIVE_GATEWAY_KEY を入れて）
// nikke_sync/scratch/_gateway-check/ と nikke_project_captures/frames/ に試しのファイルを作り、一覧・読み出し・衝突・大きさ・移動・ごみ箱を
// 確かめて片付ける（フォルダは空で残る）。クラウドの始めのフックと同じく、一覧は中身なしで取り、中身は 1 件ずつ取る。
// scratch/ 全体の一覧は、始めのフックと同じ道（sync-reader.ts）で見る。サービスアカウントの鍵が無く、受け口の一覧が CALL_MS で返らない
// ときは、受け口の故障ではないので NG にせず知らせる。
import { randomBytes } from 'node:crypto';
import { CALL_MS, md5, reason } from './cloud-lib.ts';
import { gateway, get, move, put, snapshot, trash } from './gateway.ts';
import { syncReader } from './sync-reader.ts';

const DIR = 'scratch/_gateway-check';
const TXT = `${DIR}/check.txt`;
const BIG = `${DIR}/3mb.bin`;

let failed = 0;
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'OK ' : 'NG '} ${name}${detail ? `（${detail}）` : ''}`);
  if (!ok) failed++;
};

const small = Buffer.from(`gateway check ${new Date().toISOString()}\n`);
const p1 = await put('sync', TXT, small, null);
check('書き込み（nikke_sync）', p1.md5 === md5(small));
check(
  '一覧',
  (await snapshot('sync', DIR)).files.some((f) => f.path === TXT && f.size === small.length),
);
const got = await get('sync', TXT);
check('中身', got?.md5 === md5(small) && got.buf.equals(small));
const viaAccount = Boolean(process.env['NIKKE_DRIVE_SA_KEY']?.trim());
const started = Date.now();
const scratch = await syncReader()
  .list('scratch', CALL_MS)
  .then(
    (files) => `${files.length} 件`,
    (e: unknown) => new Error(reason(e)),
  );
const listed = typeof scratch === 'string';
const took = `${listed ? scratch : scratch.message}、${((Date.now() - started) / 1000).toFixed(1)} 秒`;
if (listed || viaAccount) check(`scratch/ の一覧（${viaAccount ? 'サービスアカウント' : '受け口'}）`, listed, took);
else console.log(`注意 鍵（NIKKE_DRIVE_SA_KEY）の無いクラウドでは scratch/ を取れない（${took}）`);
const changed = Buffer.from('changed elsewhere\n');
const c = await put('sync', TXT, changed, 'not-the-current-md5');
check('衝突は別名で置く', c.conflict === true, c.path);
const same = await put('sync', TXT, small, p1.md5);
check('同じ中身は何もしない', same.unchanged === true);
const big = randomBytes(3_000_000);
const b = await put('sync', BIG, big, null);
check('3MB を書ける', b.md5 === md5(big));
const f = await put('captures', 'frames/_gateway-check.png', small, null);
check('証拠フレームの下に書ける', f.md5 === md5(small));
const m = await move('captures', 'frames/_gateway-check.png', 'frames/_gateway-check-moved.png');
check('移動・改名', m.how === 'move' || m.how === 'copy', m.how);
let denied = false;
try {
  await put('captures', 'range/_gateway-check.mp4', small, null);
} catch {
  denied = true;
}
check('録画の上には書けない', denied);
let wrongKey = false;
try {
  await gateway('snapshot', { key: 'wrong', root: 'sync', prefix: DIR, maxBytes: 0 });
} catch {
  wrongKey = true;
}
check(
  '合言葉が違えば断る',
  wrongKey || process.env['NIKKE_DRIVE_GATEWAY_KEY'] === undefined,
  wrongKey ? '' : '合言葉はプロキシが付けている',
);
// 片付け（ごみ箱へ）
await trash('sync', TXT, md5(small));
if (c.path) await trash('sync', c.path, md5(changed));
await trash('sync', BIG, md5(big));
await trash('captures', 'frames/_gateway-check-moved.png', md5(small));
console.log(failed === 0 ? '受け口は動いている（試しのファイルはごみ箱へ移した）' : `${failed} 件が NG`);
process.exit(failed === 0 ? 0 : 1);
