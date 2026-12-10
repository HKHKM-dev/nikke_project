// 1 ヒットの値の計算の形の候補（V-0946「条件」の R・G・C の軸と D。packages/core/src/records/hitForm.ts）を、録画から読んだ
// 通常攻撃の 1 ヒットの整数（指標 hitDamage・hitDamageAtShot の観測値）と比べる。モデルの計算は変えない。
//   npm run records:hit-form -- V-NNNN            その検証記録を source にする観測値を候補と比べ、残る候補を出す
//   npm run records:hit-form -- <観測値 ID>,...    指定の観測値だけ
//   npm run records:hit-form -- --all             全部の観測値（モデルとの差が 1.5 未満のもの。V-0945 の集まり A）の一致の数
//   npm run records:hit-form -- --prediction V-NNNN  予測ファイルの hitDamage の指標ごとに、候補の値の組を出す
// 観測値は、実測が 1 つの整数で、無効でないものだけを使う。同じ因子・同じ実測の観測値は 1 つのセルにまとめる。因子が 1e-4 単位の
// 整数に乗らない観測値（部分チャージの発など）は計算できないので、除いて知らせる。--verbose でセルごとの値の組も出す。
import { existsSync, readFileSync } from 'node:fs';
import { V_ID } from '../src/records/ids.ts';
import {
  HIT_FORM_CANDIDATES,
  HIT_FORM_H,
  decimalHitValue,
  hitFactorsOf,
  hitFormGroupsText,
  hitFormHit,
  hitFormName,
  shotTriggerOf,
  type HitFactors,
} from '../src/records/hitForm.ts';
import { atShotFrame, slotIndexOf, slotOf, type MetricContext } from '../src/records/observations/metrics/context.ts';
import { predictCompare, type ModelCache } from '../src/records/observations/run.ts';
import { buildTeamInput } from '../src/records/observations/teamInput.ts';
import type { CompareSpec, Observation } from '../src/records/observations/types.ts';
import { asRecording, predictionRids, type PredictionFile } from '../src/records/predictions.ts';
import { runSimulation, type SimResult } from '../src/sim/engine.ts';
import type { TeamInput } from '../src/team.ts';
import {
  PREDICTIONS_DIR,
  loadObservations,
  loadRecordingsFile,
  loadRecordsData,
  recordingMap,
  splitIds,
} from './records-data.ts';
import { cliArgs, fail } from './cli.ts';

const { values, positionals } = cliArgs(import.meta.url, {
  allowPositionals: true,
  options: {
    all: { type: 'boolean', default: false },
    prediction: { type: 'string' },
    verbose: { type: 'boolean', default: false },
  },
});

const HIT_METRICS = ['hitDamage', 'hitDamageAtShot'];
/** --all で、計算の形のほかの原因のずれとみて除く差（V-0945「条件」の集まり A） */
const ALL_MAX_DIFF = 1.5;

/** 比べる指定の発の因子（指標 hitDamage と同じ発・同じパターン） */
function factorsOfCompare(
  sim: SimResult,
  input: TeamInput,
  c: Pick<CompareSpec, 'metric' | 'args'>,
): HitFactors | undefined {
  let ctx: MetricContext = { args: c.args, input };
  if (c.metric === 'hitDamageAtShot') ctx = atShotFrame(sim, ctx, Number(c.args.shot));
  let frame = Number(ctx.args.frame);
  if (ctx.args.fullBurst !== undefined) {
    const start = sim.schedule?.fullBurstWindows[Number(ctx.args.fullBurst)]?.start;
    if (start === undefined) throw new Error(`${String(ctx.args.fullBurst)} 回目のフルバーストが無い`);
    frame += start;
  }
  const trigger = shotTriggerOf(sim, slotIndexOf(ctx), frame);
  const distance = c.args.distance === 'model' ? 'model' : c.args.distance === true;
  return hitFactorsOf(trigger, slotOf(input.slots, ctx).character, input.enemy.hasCore, {
    core: c.args.core === true,
    crit: c.args.crit === true,
    distance,
  });
}

if (values.prediction !== undefined) {
  const id = values.prediction;
  if (!V_ID.test(id)) fail(`--prediction は検証記録の ID（V-NNNN）: ${id}`);
  const path = `${PREDICTIONS_DIR}${id}.json`;
  if (!existsSync(path)) fail(`${path} が無い`);
  const file = JSON.parse(readFileSync(path, 'utf8')) as PredictionFile;
  const data = loadRecordsData(loadRecordingsFile(), predictionRids(file));
  const cache = new Map<string, { input: TeamInput; sim: SimResult }>();
  for (const t of file.targets) {
    if (!HIT_METRICS.includes(t.metric)) continue;
    if (t.recording !== undefined) {
      console.log(`${t.id}: 録画を指す指標は未対応（観測値にしてから比べる）`);
      continue;
    }
    const recording = asRecording(file, t.team ?? file.team, t.fixedSpec ?? file.fixedSpec, `:${t.id}`);
    const key = JSON.stringify([recording.team, recording.fixedSpec, t.setup]);
    let run = cache.get(key);
    if (run === undefined) {
      const input = buildTeamInput(recording, t.setup, data);
      run = { input, sim: runSimulation(input) };
      cache.set(key, run);
    }
    const x = factorsOfCompare(run.sim, run.input, { metric: t.metric, args: t.args ?? {} });
    console.log(
      x === undefined
        ? `${t.id}: 因子が 1e-4 単位の整数に乗らない`
        : `${t.id}: D ${Math.round(decimalHitValue(x))}。${hitFormGroupsText(x)}`,
    );
  }
  process.exit(0);
}

const all = values.all;
const ids = positionals.flatMap((p) => splitIds(p));
if (!all && ids.length === 0) fail('検証記録の ID・観測値の ID・--all・--prediction のどれかが要る');
const sources = new Set(ids.filter((id) => V_ID.test(id)));
const picked = new Set(ids.filter((id) => !V_ID.test(id)));
const observations = loadObservations().filter((o) => {
  const c = o.compare;
  if (c === undefined || o.use !== 'compare' || o.invalid !== undefined) return false;
  if (!HIT_METRICS.includes(c.metric) || (c.args.source ?? 'normal') !== 'normal') return false;
  if (typeof o.value !== 'number' || !Number.isInteger(o.value)) return false;
  return all || sources.has(o.source) || picked.has(o.id);
});
const missing = [...picked].filter((id) => !observations.some((o) => o.id === id));
if (missing.length > 0) fail(`通常攻撃の 1 ヒットの整数の観測値でない（か無い）: ${missing.join('・')}`);
if (observations.length === 0) fail('比べる観測値（指標 hitDamage・hitDamageAtShot、実測が整数）が無い');

const recordingsFile = loadRecordingsFile();
const recordings = recordingMap(recordingsFile);
const data = loadRecordsData(recordingsFile);
const cache: ModelCache = new Map();
type Cell = { x: HitFactors; value: number; ids: string[] };
const cells = new Map<string, Cell>();
const skipped: string[] = [];
for (const o of observations as (Observation & { value: number })[]) {
  const c = o.compare!;
  const p = predictCompare(o.recording, recordings.get(o.recording), c, data, cache);
  if ('error' in p || Array.isArray(p.predicted)) {
    skipped.push(`${o.id}（${'error' in p ? p.error : '値が列'}）`);
    continue;
  }
  if (all && Math.abs(p.predicted - o.value) >= ALL_MAX_DIFF) continue;
  const run = cache.get(`${o.recording}:${JSON.stringify(c.setup)}`)!;
  let x: HitFactors | undefined;
  try {
    x = factorsOfCompare(run.sim!, run.input, c);
  } catch (e) {
    skipped.push(`${o.id}（${(e as Error).message}）`);
    continue;
  }
  if (x === undefined) {
    skipped.push(`${o.id}（因子が 1e-4 単位の整数に乗らない）`);
    continue;
  }
  const key = JSON.stringify([x, o.value]);
  const cell = cells.get(key);
  if (cell === undefined) cells.set(key, { x, value: o.value, ids: [o.id] });
  else cell.ids.push(o.id);
}

const list = [...cells.values()];
const okD = (cell: Cell): boolean => Math.round(decimalHitValue(cell.x)) === cell.value;
const results = HIT_FORM_CANDIDATES.map((candidate) => {
  const misses = list.filter((cell) => hitFormHit(cell.x, candidate) !== cell.value);
  return { candidate, ok: list.length - misses.length, misses };
}).sort((a, b) => b.ok - a.ok);

if (!all || values.verbose)
  for (const cell of list) {
    const ok = results.filter((r) => !r.misses.includes(cell)).length;
    const head = `${cell.ids.join('・')}: 実測 ${cell.value}、D ${okD(cell) ? '合う' : `外れ（${Math.round(decimalHitValue(cell.x))}）`}、合う候補 ${ok}/${results.length}`;
    console.log(values.verbose || !all ? `${head}。${hitFormGroupsText(cell.x)}` : head);
  }
console.log(`セル ${list.length}（観測値 ${list.reduce((n, c) => n + c.ids.length, 0)}）`);
console.log(`D（いまのモデルの四捨五入）: ${list.filter(okD).length}`);
console.log(
  `H（${hitFormName(HIT_FORM_H)}）: ${results.find((r) => hitFormName(r.candidate) === hitFormName(HIT_FORM_H))!.ok}`,
);
const survivors = results.filter((r) => r.misses.length === 0);
if (survivors.length > 0)
  console.log(`全部のセルで合う候補 ${survivors.length}: ${survivors.map((r) => hitFormName(r.candidate)).join(' ')}`);
else {
  console.log('全部のセルで合う候補は無い。一致の多い候補:');
  for (const r of results.slice(0, 5))
    console.log(
      `  ${hitFormName(r.candidate)}: ${r.ok}${r.misses.length <= 8 ? `（外れ: ${r.misses.map((m) => m.ids[0]).join('・')}）` : ''}`,
    );
}
if (skipped.length > 0) console.log(`除いた観測値 ${skipped.length}: ${skipped.join('、')}`);
