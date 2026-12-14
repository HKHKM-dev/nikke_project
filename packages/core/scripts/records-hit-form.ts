// 1 ヒットの値の計算の形の候補（V-0946「条件」の R・G・C の軸と D。packages/core/src/records/hitForm.ts）を、録画から読んだ
// 通常攻撃の 1 ヒットの整数（指標 hitDamage・hitDamageAtShot の観測値）と比べる。モデルの計算は変えない。
//   npm run records:hit-form -- V-NNNN            その検証記録を source にする観測値を候補と比べ、残る候補を出す
//   npm run records:hit-form -- <観測値 ID>,...    指定の観測値だけ（録画 id でも引ける）
//   npm run records:hit-form -- --all             全部の観測値（モデルとの差が 1.5 未満のもの。V-0945 の集まり A）の一致の数
//   npm run records:hit-form -- --prediction V-NNNN  予測ファイルの hitDamage の指標ごとに、候補の値の組を出す
//   npm run records:hit-form -- --skill --all     倍率ダメージの 1 ヒット（指標 burstHitDamage・skillHitDamage・dotHitDamage。モデルとの差が
//                                                3 未満のもの。V-0945 の集まり B）で同じ比べをする。--skill は V-NNNN・観測値 ID にも付けられる
// D・H（C-1675）・C-1688 の形の一致の数と、この 3 つの間で整数が分かれるセルの数（受けるダメージ▲の値ごと）も出す。倍率ダメージの因子の
// 当てはめは V-0959「条件」（効果が 1 つの倍率ダメージ・追加ダメージだけ。分配・防御力無視・持続ダメージ▲の乗る tick・確率のきっかけ・
// 分かれたヒットのバースト・蓄積して爆発するダメージは除く）。
// 観測値は、実測が 1 つの整数で、無効でないものだけを使う。同じ因子・同じ実測の観測値は 1 つのセルにまとめる。因子が 1e-4 単位の
// 整数に乗らない観測値（部分チャージの発など）と、発の並び（shot "1,7,13"）は計算できないので、除いて知らせる。取り出した因子の D が
// モデルの値（指標の値）と合わないときも除いて知らせる（因子の取り出しがモデルの式とずれている）。--verbose で、--all でもセルごとの
// 値の組と、D と C-1688 の形で分かれるセルを出す。--prediction は指標の setup だけでモデルを回す（仮説の override は当てない。録画を指す指標は未対応）。
import { existsSync, readFileSync } from 'node:fs';
import { hitShareOf } from '../src/burst/schedule.ts';
import { V_ID } from '../src/records/ids.ts';
import {
  HIT_FORM_C1688,
  HIT_FORM_C1688_DECIMAL,
  HIT_FORM_CANDIDATES,
  HIT_FORM_H,
  decimalHitValue,
  hitFactorsOf,
  isPartialChargeShot,
  hitFormGroupsText,
  hitFormHit,
  hitFormName,
  shotTriggerOf,
  skillHitFactorsOf,
  type HitFactors,
} from '../src/records/hitForm.ts';
import {
  atShotFrame,
  nthActivationOf,
  slotIndexOf,
  slotOf,
  type MetricContext,
} from '../src/records/observations/metrics/context.ts';
import { burstHitOf, dotTickOf, skillHitOf } from '../src/records/observations/metrics/damage.ts';
import { METRICS } from '../src/records/observations/metrics/index.ts';
import { buildTeamInput, type RecordsData } from '../src/records/observations/teamInput.ts';
import type { CompareSpec, Observation } from '../src/records/observations/types.ts';
import { asRecording, predictionRids, withPlannedValues, type PredictionFile } from '../src/records/predictions.ts';
import type { RecordingEntry } from '../src/records/recordings.ts';
import { runSimulation, type SimResult } from '../src/sim/engine.ts';
import type { TeamInput } from '../src/team.ts';
import {
  PREDICTIONS_DIR,
  loadObservations,
  loadRecordingsFile,
  loadRecordsData,
  pickObservations,
  recordingMap,
  splitIds,
} from './records-data.ts';
import { cliArgs, fail } from './cli.ts';

const { values, positionals } = cliArgs(import.meta.url, {
  allowPositionals: true,
  options: {
    all: { type: 'boolean', default: false },
    prediction: { type: 'string' },
    skill: { type: 'boolean', default: false },
    verbose: { type: 'boolean', default: false },
  },
});

const HIT_METRICS = ['hitDamage', 'hitDamageAtShot'];
const SKILL_METRICS = ['burstHitDamage', 'skillHitDamage', 'dotHitDamage'];
const metrics = values.skill ? SKILL_METRICS : HIT_METRICS;
/** --all で、計算の形のほかの原因のずれとみて除く差（V-0945「条件」の集まり A は 1.5、集まり B は 3） */
const ALL_MAX_DIFF = values.skill ? 3 : 1.5;
/** 因子から組み直した D とモデルの値の差の許す大きさ（相対。掛ける順の違いの分） */
const MODEL_TOLERANCE = 1e-9;

type Spec = Pick<CompareSpec, 'metric' | 'args' | 'setup'>;
type Run = { input: TeamInput; sim: SimResult };
const runs = new Map<string, Run>();
/** 録画（か予測の編成）を表す鍵 of と、比べる設定（setup）ごとに、モデルを 1 回だけ回す */
function runOf(of: string, recording: RecordingEntry, setup: Spec['setup'], data: RecordsData): Run {
  const key = `${of}:${JSON.stringify(setup)}`;
  let run = runs.get(key);
  if (run === undefined) {
    const input = buildTeamInput(recording, setup, data);
    run = { input, sim: runSimulation(input) };
    runs.set(key, run);
  }
  return run;
}

/**
 * 比べる指定の発のモデルの値（指標の値）と因子。発とパターンの引き方は、指標 hitDamage・hitDamageAtShot
 * （observations/metrics/damage.ts の frameArgOf・shotTriggerAt）と同じ形。因子が 1e-4 単位の整数に乗らないか、部分チャージの発なら factors は undefined
 */
function hitOf(run: Run, c: Spec): { model: number; factors: HitFactors | undefined; skip?: string } {
  const { sim, input } = run;
  const value = METRICS[c.metric]!.sim(sim, { args: c.args, input });
  // 文字列の shot は 1 発でも列で返る（eachOrOne）
  const model = Array.isArray(value) && value.length === 1 ? value[0]! : value;
  if (Array.isArray(model)) throw new Error('発の並びは未対応');
  if (SKILL_METRICS.includes(c.metric)) return checked(model, skillHitOfSpec(run, c));
  let ctx: MetricContext = { args: c.args, input };
  if (c.metric === 'hitDamageAtShot') ctx = atShotFrame(sim, ctx, Number(c.args.shot));
  let frame = Number(ctx.args.frame);
  if (ctx.args.fullBurst !== undefined) {
    const start = sim.schedule?.fullBurstWindows[Number(ctx.args.fullBurst)]?.start;
    if (start === undefined) throw new Error(`${String(ctx.args.fullBurst)} 回目のフルバーストが無い`);
    frame += start;
  }
  // 部分チャージの発は、候補の C（フルチャージの倍率の作り方）で計算できない
  if (isPartialChargeShot(sim, slotIndexOf(ctx), frame)) return { model, factors: undefined };
  const trigger = shotTriggerOf(sim, slotIndexOf(ctx), frame);
  const distance = c.args.distance === 'model' ? 'model' : c.args.distance === true;
  const factors = hitFactorsOf(trigger, slotOf(input.slots, ctx).character, input.enemy.hasCore, {
    core: c.args.core === true,
    crit: c.args.crit === true,
    distance,
  });
  return checked(model, { factors });
}

/** 取り出した因子の D がモデルの値（指標の値）と合うことを確かめる */
function checked(
  model: number,
  hit: { factors: HitFactors | undefined; skip?: string },
): { model: number; factors: HitFactors | undefined; skip?: string } {
  if (hit.factors !== undefined) {
    const d = decimalHitValue(hit.factors);
    // 掛ける順の違いで四捨五入が分かれる（端数が .5 の境）ときも、D がモデルの四捨五入と違ってしまうので除く
    if (Math.abs(d - model) > MODEL_TOLERANCE * Math.abs(model) || Math.round(d) !== Math.round(model))
      throw new Error(`因子の D ${d} がモデルの値 ${model} と合わない`);
  }
  return { model, ...hit };
}

/**
 * 倍率ダメージの指標（burstHitDamage・skillHitDamage・dotHitDamage）の引くヒットの因子（V-0959「条件」）。ヒットは指標と同じ関数で引く。
 * 分かれたヒットのバースト（実測は何ヒットかの和）と、蓄積して爆発するダメージ（値を式の外で決める）は計算しない
 */
function skillHitOfSpec({ sim, input }: Run, c: Spec): { factors: HitFactors | undefined; skip?: string } {
  const ctx: MetricContext = { args: c.args, input };
  const pattern = { crit: c.args.crit === true, core: c.args.core === true, distance: c.args.distance === true };
  let hit;
  if (c.metric === 'burstHitDamage') {
    if (hitShareOf(nthActivationOf(sim, ctx).activation) !== 1)
      return { factors: undefined, skip: '分かれたヒットのバースト' };
    hit = burstHitOf(sim, ctx);
  } else {
    const event = c.metric === 'dotHitDamage' ? dotTickOf(sim, ctx) : skillHitOf(sim, ctx);
    if (event.accumulate !== undefined) return { factors: undefined, skip: '蓄積して爆発するダメージ' };
    hit = event.hit;
  }
  const result = skillHitFactorsOf(hit, pattern);
  return 'skip' in result ? { factors: undefined, skip: result.skip } : result;
}

const NOT_ON_UNITS = '因子が 1e-4 単位の整数に乗らないか、部分チャージの発';
const roundD = (x: HitFactors): number => Math.round(decimalHitValue(x));

if (values.prediction !== undefined) {
  if (values.all || positionals.length > 0) fail('--prediction は --all・ID と一緒に指定できない');
  const id = values.prediction;
  if (!V_ID.test(id)) fail(`--prediction は検証記録の ID（V-NNNN）: ${id}`);
  const path = `${PREDICTIONS_DIR}${id}.json`;
  if (!existsSync(path)) fail(`${path} が無い`);
  const file = JSON.parse(readFileSync(path, 'utf8')) as PredictionFile;
  const data = withPlannedValues(file, loadRecordsData(loadRecordingsFile(), predictionRids(file)));
  for (const t of file.targets) {
    if (!metrics.includes(t.metric)) continue;
    if (t.recording !== undefined) {
      console.log(`${t.id}: 録画を指す指標は未対応（観測値にしてから比べる）`);
      continue;
    }
    try {
      // 編成の組み方は records:predict（predictions.ts の predict）と同じ
      const recording =
        t.team === undefined ? asRecording(file) : asRecording(file, t.team, t.fixedSpec ?? file.fixedSpec, `:${t.id}`);
      // 予測の編成は指標ごとに id が違うので、編成とスペック固定で引く
      const run = runOf(JSON.stringify([recording.team, recording.fixedSpec]), recording, t.setup, data);
      const x = hitOf(run, { metric: t.metric, args: t.args ?? {}, setup: t.setup }).factors;
      console.log(`${t.id}: ${x === undefined ? NOT_ON_UNITS : `D ${roundD(x)}。${hitFormGroupsText(x)}`}`);
    } catch (e) {
      console.log(`${t.id}: ${(e as Error).message}`);
    }
  }
  process.exit(0);
}

const all = values.all;
const ids = positionals.flatMap((p) => splitIds(p));
if (!all && ids.length === 0) fail('検証記録の ID・観測値の ID・--all・--prediction のどれかが要る');
if (all && ids.length > 0) fail('--all と ID は一緒に指定できない');
const loaded = loadObservations();
const { picked, missing } = all ? { picked: loaded, missing: [] } : pickObservations(loaded, ids);
if (missing.length > 0) fail(`観測値が無い: ${missing.join('・')}`);
const observations = picked.filter((o): o is Observation & { value: number } => {
  const c = o.compare;
  if (c === undefined || o.use !== 'compare' || o.invalid !== undefined) return false;
  if (!metrics.includes(c.metric) || (c.args.source ?? 'normal') !== 'normal') return false;
  return typeof o.value === 'number' && Number.isInteger(o.value);
});
if (observations.length === 0) fail(`比べる観測値（指標 ${metrics.join('・')}、実測が整数）が無い`);
if (!all && observations.length < picked.length)
  console.log(
    `${values.skill ? '倍率ダメージ' : '通常攻撃'}の 1 ヒットの整数でない観測値 ${picked.length - observations.length} 件は比べない`,
  );

const recordingsFile = loadRecordingsFile();
const recordings = recordingMap(recordingsFile);
const data = loadRecordsData(recordingsFile);
type Cell = { x: HitFactors; value: number; ids: string[] };
const cells = new Map<string, Cell>();
const skipped: string[] = [];
let outOfRange = 0;
for (const o of observations) {
  const c = o.compare!;
  let hit: ReturnType<typeof hitOf>;
  try {
    const recording = recordings.get(o.recording);
    if (recording === undefined) throw new Error(`録画 ${o.recording} が無い`);
    hit = hitOf(runOf(o.recording, recording, c.setup, data), c);
  } catch (e) {
    skipped.push(`${o.id}（${(e as Error).message}）`);
    continue;
  }
  if (all && Math.abs(hit.model - o.value) >= ALL_MAX_DIFF) {
    outOfRange++;
    continue;
  }
  const x = hit.factors;
  if (x === undefined) {
    skipped.push(`${o.id}（${hit.skip ?? NOT_ON_UNITS}）`);
    continue;
  }
  const key = JSON.stringify([x, o.value]);
  const cell = cells.get(key);
  if (cell === undefined) cells.set(key, { x, value: o.value, ids: [o.id] });
  else cell.ids.push(o.id);
}

const list = [...cells.values()];
const results = HIT_FORM_CANDIDATES.map((candidate) => ({
  candidate,
  misses: list.filter((cell) => hitFormHit(cell.x, candidate) !== cell.value),
})).sort((a, b) => a.misses.length - b.misses.length);

if (!all || values.verbose) {
  const missCount = new Map<Cell, number>();
  for (const r of results) for (const cell of r.misses) missCount.set(cell, (missCount.get(cell) ?? 0) + 1);
  for (const cell of list) {
    const d = roundD(cell.x);
    const ok = results.length - (missCount.get(cell) ?? 0);
    console.log(
      `${cell.ids.join('・')}: 実測 ${cell.value}、D ${d === cell.value ? '合う' : `外れ（${d}）`}、合う候補 ${ok}/${results.length}。${hitFormGroupsText(cell.x)}`,
    );
  }
}
const matches = (hitOfCell: (x: HitFactors) => number): number =>
  list.filter((cell) => hitOfCell(cell.x) === cell.value).length;
console.log(`セル ${list.length}（観測値 ${list.reduce((n, c) => n + c.ids.length, 0)}）`);
console.log(`D（いまのモデルの四捨五入）: ${matches(roundD)}`);
console.log(`H（${hitFormName(HIT_FORM_H)}）: ${matches((x) => hitFormHit(x, HIT_FORM_H))}`);
console.log(
  `C-1688 の形（H の受けるダメージ▲の乗数だけ 1 + m(和) の倍精度の和）: ${matches((x) => hitFormHit(x, HIT_FORM_C1688))}`,
);
console.log(
  `C-1688 の形で、受けるダメージ▲の乗数を十進の値に: ${matches((x) => hitFormHit(x, HIT_FORM_C1688_DECIMAL))}`,
);
const survivors = results.filter((r) => r.misses.length === 0);
if (survivors.length > 0)
  console.log(`全部のセルで合う候補 ${survivors.length}: ${survivors.map((r) => hitFormName(r.candidate)).join(' ')}`);
else {
  console.log('全部のセルで合う候補は無い。一致の多い候補:');
  for (const r of results.slice(0, 5))
    console.log(
      `  ${hitFormName(r.candidate)}: ${list.length - r.misses.length}${r.misses.length <= 8 ? `（外れ: ${r.misses.map((m) => m.ids[0]).join('・')}）` : ''}`,
    );
}
if (outOfRange > 0) console.log(`モデルとの差が ${ALL_MAX_DIFF} 以上で比べない観測値 ${outOfRange}`);
if (skipped.length > 0) console.log(`除いた観測値 ${skipped.length}: ${skipped.join('、')}`);

// ---- D・H・C-1688 の形の見分け（V-0959） ----
const FORMS: readonly { name: string; hit: (x: HitFactors) => number }[] = [
  { name: 'D', hit: roundD },
  { name: 'H', hit: (x) => hitFormHit(x, HIT_FORM_H) },
  { name: 'C-1688', hit: (x) => hitFormHit(x, HIT_FORM_C1688) },
];
const percent = (units: number): string => `${units / 100}%`;
const factorsText = (x: HitFactors): string =>
  [
    `B ${x.base}`,
    `W ${percent(x.weapon)}`,
    ...(x.chargeScaled + x.chargeAdd === 10000 ? [] : [`C ${percent(x.chargeScaled + x.chargeAdd)}`]),
    `G 1+${[x.group.core, x.group.crit, x.group.distance, x.group.fullBurst].map((v) => v / 10000).join('+')}`,
    `A ${percent(x.attackDamage)}`,
    `T ${percent(x.damageTaken)}`,
    `E ${percent(x.element)}`,
    ...(x.pellets === 1 ? [] : [`÷${x.pellets}`]),
  ].join('・');
const formHits = list.map((cell) => ({ cell, hits: FORMS.map((form) => form.hit(cell.x)) }));
const differ = (i: number, j: number): typeof formHits => formHits.filter(({ hits }) => hits[i] !== hits[j]);
const anyDiffer = formHits.filter(({ hits }) => new Set(hits).size > 1).length;
const decimalDiffer = list.filter(
  (cell) => hitFormHit(cell.x, HIT_FORM_C1688) !== hitFormHit(cell.x, HIT_FORM_C1688_DECIMAL),
).length;
console.log(
  `整数が分かれるセル: 3 つのどれかが違う ${anyDiffer}、D と H ${differ(0, 1).length}、D と C-1688 の形 ${differ(0, 2).length}、` +
    `H と C-1688 の形 ${differ(1, 2).length}、C-1688 の形の乗数が倍精度の和か十進の値か ${decimalDiffer}`,
);
const byTaken = new Map<number, { cells: number; split: number }>();
for (const { cell, hits } of formHits) {
  const entry = byTaken.get(cell.x.damageTaken) ?? { cells: 0, split: 0 };
  entry.cells++;
  if (hits[1] !== hits[2]) entry.split++;
  byTaken.set(cell.x.damageTaken, entry);
}
console.log(
  `受けるダメージ▲の値ごとのセル（うち H と C-1688 の形で分かれる数）: ${[...byTaken]
    .sort(([a], [b]) => a - b)
    .map(([taken, n]) => `${percent(taken)} ${n.cells}（${n.split}）`)
    .join('、')}`,
);
const line = ({ cell, hits }: (typeof formHits)[number]): string =>
  `  ${cell.ids.join('・')}: 実測 ${cell.value}、${FORMS.map((form, i) => `${form.name} ${hits[i]}`).join('、')}。${factorsText(cell.x)}`;
if (differ(1, 2).length > 0) {
  console.log('H と C-1688 の形で分かれるセル:');
  for (const row of differ(1, 2)) console.log(line(row));
}
if (values.verbose && differ(0, 2).length > 0) {
  console.log('D と C-1688 の形で分かれるセル:');
  for (const row of differ(0, 2)) console.log(line(row));
}
const formMisses = formHits.filter(({ cell, hits }) => hits[2] !== cell.value);
if (formMisses.length > 0 && (values.verbose || formMisses.length <= 40)) {
  console.log('C-1688 の形で外れるセル:');
  for (const row of formMisses) console.log(line(row));
}
