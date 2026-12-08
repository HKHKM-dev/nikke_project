// 最小構成の検査の感度（plan/design-minimal-relevance.md 4.1 節・10.6 節）を計算し、records/minimal/sensitivity.json を書き直す。
// 対象は、確定の結論の根拠で sim と比べる観測値と、その録画の、根拠が確定でない定義の効果の組。
// 既定は、前の結果の組を鍵と端の範囲が今と同じなら使い回し、違う組のある観測値だけ計算し直す（数秒。
// plan/design-workflow-simplification-5.md 7.2 節）。--all で全部を計算し直す（1 分ほど）。鍵はモデルのコードを含まないので、
// 定期の見直しとモデルを大きく組み直す PR では --all を回し、差が無いことを見る。
// 結果は records:check が読んで plan/minimal.md と claims.md に重ねる。使い方: npm run records:minimal [-- --all]（ルート）。
// 優先度の影響の sim（plan/design-priority.md 5 節。仮説の効果を外した代表の編成の総ダメージの差）も同じ形でここで回し、
// records/priority/impact.json に書く（既定は鍵の変わった仮説だけ。--all で全部。20 秒ほど）。
// 書いた後に records:check（整形も含む）もここで回す（package.json に && で続けると、npm が -- の後の引数を最後のコマンドに
// 足し、--all がここに届かない）。生成物は中身を見るために残す（records:check の --keep-generated）。
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  SENSITIVITY_VERSION,
  relevanceOf,
  type SensitivityEntry,
  type SensitivityIndex,
} from '../src/records/relevance.ts';
import { reusedSensitivity, sensitivityOf, sensitivityTargets } from '../src/records/sensitivity.ts';
import {
  IMPACT_VERSION,
  impactOf,
  impactPlans,
  partnersOf,
  reusedImpact,
  type ImpactEntry,
  type ImpactFile,
} from '../src/records/priorityImpact.ts';
import type { SimResult } from '../src/sim/engine.ts';
import {
  IMPACT_PATH,
  ROOT,
  SENSITIVITY_PATH,
  loadClaims,
  loadImpact,
  loadPriorityConfig,
  loadObservations,
  loadPredictions,
  loadRecordingsFile,
  loadRecordsData,
  loadSensitivity,
  recordingMap,
  type SensitivityFile,
} from './records-data.ts';
import { cliArgs } from './cli.ts';
import { definedSkillIds } from './defined-skills.ts';

const { values } = cliArgs(import.meta.url, { options: { all: { type: 'boolean', default: false } } });
const started = Date.now();
const file = loadRecordingsFile();
const recordings = recordingMap(file);
// 定義のある全キャラも読む（影響の sim の対象・相棒・差し替えの候補）
const data = loadRecordsData(file, [
  ...loadPredictions().flatMap((p) => p.team.map((m) => m.rid)),
  ...definedSkillIds(),
]);
const claims = loadClaims();
const observations = loadObservations();
const ctx = { recordings, ...data, claims };
const targets = sensitivityTargets(observations, ctx);
const previous: SensitivityIndex = values.all ? new Map() : loadSensitivity();
const entries: SensitivityEntry[] = [];
let recomputed = 0;
// 同じ録画の観測値は続けて回し、sim の結果を使い回す（録画が変わったら捨てる）
let cache = new Map<string, SimResult>();
let current = '';
for (const o of [...targets].sort((a, b) => a.recording.localeCompare(b.recording) || a.id.localeCompare(b.id))) {
  const reused = reusedSensitivity(o, ctx, previous);
  if (reused !== undefined) {
    entries.push(...reused);
    continue;
  }
  if (o.recording !== current) {
    cache = new Map();
    current = o.recording;
  }
  recomputed++;
  entries.push(...sensitivityOf(o, ctx, cache));
}
entries.sort((a, b) => a.observation.localeCompare(b.observation) || a.element.localeCompare(b.element));
const out: SensitivityFile = { version: SENSITIVITY_VERSION, entries };
mkdirSync(dirname(SENSITIVITY_PATH), { recursive: true });
writeFileSync(SENSITIVITY_PATH, `${JSON.stringify(out, null, 2)}\n`);
const effective = entries.filter((e) => e.effective).length;
const errors = entries.filter((e) => e.error !== undefined).length;
console.log(
  `感度: 観測値 ${targets.length}（計算し直した ${recomputed}）・組（観測値 × 効果）${entries.length}。効きうる ${effective}（うち計算できない ${errors}）。${((Date.now() - started) / 1000).toFixed(0)} 秒`,
);
// 優先度の影響の sim（plan/design-priority.md 5.4 節）。鍵の同じ仮説は前の結果を使い回す
const impactStarted = Date.now();
const impactCtx = { ...ctx, partners: partnersOf(loadPriorityConfig()) };
const previousImpact = values.all ? new Map<string, ImpactEntry>() : loadImpact(IMPACT_VERSION);
const baseCache = new Map<string, number>();
let impactRecomputed = 0;
const impactEntries = impactPlans(impactCtx)
  .map((p) => {
    const reused = reusedImpact(p, previousImpact);
    if (reused !== undefined) return reused;
    impactRecomputed++;
    return impactOf(p, impactCtx, baseCache);
  })
  .sort((a, b) => a.claim.localeCompare(b.claim));
const impactFile: ImpactFile = { version: IMPACT_VERSION, entries: impactEntries };
mkdirSync(dirname(IMPACT_PATH), { recursive: true });
writeFileSync(IMPACT_PATH, `${JSON.stringify(impactFile, null, 2)}\n`);
console.log(
  `影響: 仮説 ${impactEntries.length}（計算し直した ${impactRecomputed}）。測れないものを含む ${impactEntries.filter((e) => e.unknown !== undefined).length}。${((Date.now() - impactStarted) / 1000).toFixed(0)} 秒`,
);
// 書いた結果で、最小構成の検査が感度を引けない要素が残らないこと（対象の選び方と鍵が検査の引き方とずれると残る）
const unmeasured = relevanceOf(claims, observations, ctx, loadSensitivity()).reduce((n, r) => n + r.unmeasured, 0);
if (unmeasured > 0) {
  console.error(
    `最小構成の検査が感度を引けない要素が ${unmeasured} 件ある（sensitivityTargets・sensitivityKey と relevanceOf のずれ）`,
  );
  process.exit(1);
}
process.exit(
  spawnSync('npm run records:check -- --keep-generated', { cwd: ROOT, stdio: 'inherit', shell: true }).status ?? 1,
);
