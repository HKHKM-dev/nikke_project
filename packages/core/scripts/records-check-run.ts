// npm run records:check の本体。生成物を作り直して検査し、終わりに（途中で落ちても）書き換えた生成物を HEAD の版へ戻す
// （回す前から書き換わっていたものは除く。generated.ts）。--keep-generated で残す（records:minimal は中身を見るために残す）。戻す生成物は整えない。
// 整えの段は、前の段が落ちても回す。records-check.ts は予測の表を詰めた形で手書きのファイルに書き、整えるのはこの段なので、飛ばすと
// 詰めた形が残る（`records:check | head` で head が先に終わると、前の段が出力の所で EPIPE で落ちる）。整えの段の出力は受け取ってから書く。
//   npm run records:check [-- --keep-generated]
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { formatRetry } from '../../../tools/format-retry-lib.ts';
import { dirtyGenerated, restoreGenerated } from './generated.ts';
import { ROOT } from './records-data.ts';
import { cliArgs } from './cli.ts';

const { values } = cliArgs(import.meta.url, { options: { 'keep-generated': { type: 'boolean', default: false } } });
const keep = values['keep-generated'];
// 回す前から書き換わっていた生成物（手で回した records:minimal の結果など）は戻さない
const dirtyAtStart = dirtyGenerated();
/**
 * 手書きのファイル（予測の表・結論の印の付け替えを records:check が書き込む。予測・観測値は、手で書いた JSON の書式で pr:prep の確かめが
 * 落ちないように整える。plan/design-workflow-simplification-15.md 8 節）
 */
const HAND = [
  'records/claims',
  'records/backlog',
  'records/verifications',
  'records/recordings',
  'records/predictions',
  'records/observations',
  'records/priority/config.json',
  'records/priority/claims.json',
];
/** prettier で整える生成物 */
const GENERATED = [
  'plan/claims.md',
  'plan/claims',
  'plan/verifications.md',
  'plan/verifications',
  'plan/skills.md',
  'plan/skills',
  'plan/minimal.md',
  'plan/backlog.md',
  'plan/priority.md',
  'records/minimal',
  'records/priority/impact.json',
];
const STEPS: readonly (readonly string[])[] = [
  ['packages/core/scripts/records-table.ts'],
  ['packages/core/scripts/skill-catalog.ts'],
  ['packages/core/scripts/records-check.ts'],
];

// 出力の先が閉じていても、整えと生成物の戻しまで回す
for (const stream of [process.stdout, process.stderr]) stream.on('error', () => {});
let status = 0;
for (const [script, ...args] of STEPS) {
  status = spawnSync(process.execPath, [`${ROOT}${script}`, ...args], { cwd: ROOT, stdio: 'inherit' }).status ?? 1;
  if (status !== 0) break;
}
// 前の段が落ちたときは繰り返さない（壊れたファイルを残して落ちたなら、繰り返しはキャッシュを消すだけで直らない）
// 生成物のうち無いもの（records:minimal を回す前の impact.json など）は渡さない（prettier が一致するファイル無しで落ちる）
const formatted = formatRetry([...(keep ? GENERATED.filter((p) => existsSync(`${ROOT}${p}`)) : []), ...HAND], {
  cwd: ROOT,
  pipeOutput: true,
  attempts: status === 0 ? 3 : 1,
});
if (status === 0) status = formatted;
if (!keep && !restoreGenerated(dirtyAtStart) && status === 0) status = 1;
process.exit(status);
