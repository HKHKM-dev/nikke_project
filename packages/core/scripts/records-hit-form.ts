// 1 ヒットの値の計算の形の候補（V-0946「条件」の R・G・C の軸と D。packages/core/src/records/hitForm.ts。形の式は src/hitValue.ts）を、
// 録画から読んだ通常攻撃の 1 ヒットの整数（指標 hitDamage・hitDamageAtShot の観測値）と比べる。D は十進の値を倍精度で掛けた値の四捨五入。
// モデルは通常攻撃の 1 ヒットに C-1688 の形を使う（倍率ダメージは D のまま。plan/design-hit-value-form.md）。
//   npm run records:hit-form -- V-NNNN            その検証記録を source にする観測値を候補と比べ、残る候補を出す
//   npm run records:hit-form -- <観測値 ID>,...    指定の観測値だけ（録画 id でも引ける）
//   npm run records:hit-form -- --all             全部の観測値（十進の値との差が 1.5 未満のもの。V-0945 の集まり A）の一致の数
//   npm run records:hit-form -- --prediction V-NNNN  予測ファイルの hitDamage の指標ごとに、D・H・C-1688 の形の整数と、候補の値の組を出す
//   npm run records:hit-form -- --skill --all     倍率ダメージの 1 ヒット（指標 burstHitDamage・skillHitDamage・dotHitDamage。十進の値との差が
//                                                3 未満のもの。V-0945 の集まり B）で同じ比べをする。--skill は V-NNNN・観測値 ID にも付けられる
// D・H（C-1675）・C-1688 の形の一致の数と、この 3 つの間で整数が分かれるセルの数（受けるダメージ▲の値ごと）も出す。倍率ダメージの因子の
// 当てはめは V-0959「条件」（効果が 1 つの倍率ダメージ・追加ダメージだけ。分配・防御力無視・持続ダメージ▲の乗る tick・確率のきっかけ・
// 分かれたヒットのバースト・蓄積して爆発するダメージは除く）。
// 観測値は、実測が 1 つの整数で、無効でないものだけを使う。同じ因子・同じ実測の観測値は 1 つのセルにまとめる。因子が 1e-4 単位の
// 整数に乗らない観測値（部分チャージの発など）と、発の並び（shot "1,7,13"）は計算できないので、除いて知らせる。取り出した因子の D が
// 十進の値（通常攻撃は metrics/damage.ts の decimalHitDamage、倍率ダメージは指標の値）と合わないときも除いて知らせる（因子の取り出しが式とずれている）。--verbose で、--all でもセルごとの
// 値の組と、D と C-1688 の形で分かれるセルを出す。--prediction は指標の setup だけでモデルを回す（仮説の override は当てない。録画を指す指標は未対応）。
import { existsSync, readFileSync } from 'node:fs';
import { hitFramesOf } from '../src/burst/schedule.ts';
import { V_ID } from '../src/records/ids.ts';
import { decimalHitValue, hitFactorsOf, hitFormHit, type HitFactors } from '../src/hitValue.ts';
import {
  HIT_FORM_C1688,
  HIT_FORM_C1688_DECIMAL,
  HIT_FORM_CANDIDATES,
  HIT_FORM_H,
  isPartialChargeShot,
  hitFormGroupsText,
  hitFormName,
  skillHitFactorsOf,
  type SkillHitFactors,
} from '../src/records/hitForm.ts';
import {
  atShotFrame,
  nthActivationOf,
  slotIndexOf,
  slotOf,
  type MetricContext,
} from '../src/records/observations/metrics/context.ts';
import {
  FACTORS_TOLERANCE,
  burstHitOf,
  decimalHitDamage,
  dotTickOf,
  frameArgOf,
  hitPatternOf,
  shotTriggerAt,
  skillHitOf,
} from '../src/records/observations/metrics/damage.ts';
import { METRICS } from '../src/records/observations/metrics/index.ts';
import { buildTeamInput, type RecordsData } from '../src/records/observations/teamInput.ts';
import type { CompareSpec, Observation } from '../src/records/observations/types.ts';
import { asRecording, predictionRids, withPlannedValues, type PredictionFile } from '../src/records/predictions.ts';
import type { RecordingEntry } from '../src/records/recordings.ts';
import { runSimulation, type SimResult } from '../src/sim/engine.ts';
import type { BurstHitResult } from '../src/skills/burstDamage.ts';
import type { SkillHitEvent } from '../src/frame/plan.ts';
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
type SkillHit =
  { hit: BurstHitResult; pattern: { crit: boolean; core: boolean; distance: boolean } } | { skip: string };
/**
 * 倍率ダメージの指標ごとの、ヒットの内訳の引き方（指標と同じ関数で引く）と、指標が見る引数（会心・コア・距離）。計算しないヒットは理由を返す:
 * 何ヒットかに分かれるバースト（実測は何ヒットかの和）、蓄積して爆発するダメージ（値を式の外で決める）、倍率にスタックの数・回数を
 * 掛けたヒット（掛けた後の倍率の作り方が 1 つに決まらない）
 */
const SKILL_HITS: Record<string, (sim: SimResult, ctx: MetricContext) => SkillHit> = {
  burstHitDamage: (sim, ctx) =>
    hitFramesOf(nthActivationOf(sim, ctx).activation).length === 1
      ? { hit: burstHitOf(sim, ctx), pattern: { crit: ctx.args.crit === true, core: false, distance: false } }
      : { skip: '分かれたヒットのバースト' },
  skillHitDamage: (sim, ctx) => eventHit(skillHitOf(sim, ctx), ctx.args.core === true, ctx.args.distance === true, ctx),
  dotHitDamage: (sim, ctx) => eventHit(dotTickOf(sim, ctx), ctx.args.core === true, false, ctx),
};
function eventHit(event: SkillHitEvent, core: boolean, distance: boolean, ctx: MetricContext): SkillHit {
  if (event.accumulate !== undefined) return { skip: '蓄積して爆発するダメージ' };
  if (event.stacks !== undefined || Math.abs(event.hit.multiplier - event.effect.multiplier) > 1e-9)
    return { skip: '倍率にスタックの数か回数を掛けたヒット' };
  return { hit: event.hit, pattern: { crit: ctx.args.crit === true, core, distance } };
}
const metrics = values.skill ? Object.keys(SKILL_HITS) : HIT_METRICS;
/** --all で、計算の形のほかの原因のずれとみて除く差（V-0945「条件」の集まり A は 1.5、集まり B は 3） */
const ALL_MAX_DIFF = values.skill ? 3 : 1.5;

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
 * 比べる指定の発の十進の値（model。通常攻撃は decimalHitDamage、倍率ダメージは指標の値）と因子。発とパターンは、指標 hitDamage・hitDamageAtShot と同じ関数
 * （observations/metrics/damage.ts の frameArgOf・shotTriggerAt・hitPatternOf）で引く。倍率ダメージの指標は SKILL_HITS で内訳を引く。候補で計算しない
 * 観測値（因子が 1e-4 単位の整数に乗らない・部分チャージの発など）は、skip に理由を返す
 */
function hitOf(run: Run, c: Spec): { model: number } & SkillHitFactors {
  const { sim, input } = run;
  const skillHit = SKILL_HITS[c.metric];
  if (skillHit !== undefined) {
    const model = METRICS[c.metric]!.sim(sim, { args: c.args, input });
    if (Array.isArray(model)) throw new Error('値の並びは未対応');
    // 倍率ダメージの因子の当てはめは V-0959「条件」
    const found = skillHit(sim, { args: c.args, input });
    if ('skip' in found) return { model, ...found };
    return checked(model, skillHitFactorsOf(found.hit, found.pattern));
  }
  let ctx: MetricContext = { args: c.args, input };
  if (c.metric === 'hitDamageAtShot') {
    if (String(c.args.shot).includes(',')) throw new Error('発の並びは未対応');
    ctx = atShotFrame(sim, ctx, Number(c.args.shot));
  }
  const model = decimalHitDamage(sim, ctx);
  const frame = frameArgOf(sim, ctx);
  // 部分チャージの発は、候補の C（フルチャージの倍率の作り方）で計算できない
  if (isPartialChargeShot(sim, slotIndexOf(ctx), frame)) return { model, skip: NOT_ON_UNITS };
  const trigger = shotTriggerAt(sim, ctx, frame);
  const factors = hitFactorsOf(
    trigger,
    slotOf(input.slots, ctx).character,
    input.enemy.hasCore,
    hitPatternOf(ctx.args),
  );
  return checked(model, factors === undefined ? { skip: NOT_ON_UNITS } : { factors });
}

/** 取り出した因子の D が十進の値（model）と合うことを確かめる */
function checked(model: number, hit: SkillHitFactors): { model: number } & SkillHitFactors {
  if ('factors' in hit) {
    const d = decimalHitValue(hit.factors);
    // 掛ける順の違いで四捨五入が分かれる（端数が .5 の境）ときも、D が十進の値の四捨五入と違ってしまうので除く
    if (Math.abs(d - model) > FACTORS_TOLERANCE * Math.abs(model) || Math.round(d) !== Math.round(model))
      throw new Error(`因子の D ${d} が十進の値 ${model} と合わない`);
  }
  return { model, ...hit };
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
      const hit = hitOf(run, { metric: t.metric, args: t.args ?? {}, setup: t.setup });
      console.log(
        `${t.id}: ${'skip' in hit ? hit.skip : `D ${roundD(hit.factors)}、H ${hitFormHit(hit.factors, HIT_FORM_H)}、C-1688 の形 ${hitFormHit(hit.factors, HIT_FORM_C1688)}。${hitFormGroupsText(hit.factors)}`}`,
      );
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
    `${values.skill ? `指標 ${metrics.join('・')} の整数` : '通常攻撃の 1 ヒットの整数'}でない観測値 ${picked.length - observations.length} 件は比べない`,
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
  // 計算しない観測値は、十進の値との差によらず除く（因子の D が合わない観測値と同じ数え方）
  if ('skip' in hit) {
    skipped.push(`${o.id}（${hit.skip}）`);
    continue;
  }
  if (all && Math.abs(hit.model - o.value) >= ALL_MAX_DIFF) {
    outOfRange++;
    continue;
  }
  const x = hit.factors;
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
// D・H・C-1688 の形（と、その受けるダメージ▲の乗数を十進の値にした形）のセルごとの整数
const rows = list.map((cell) => ({
  cell,
  d: roundD(cell.x),
  h: hitFormHit(cell.x, HIT_FORM_H),
  c: hitFormHit(cell.x, HIT_FORM_C1688),
  cDecimal: hitFormHit(cell.x, HIT_FORM_C1688_DECIMAL),
}));
type Row = (typeof rows)[number];
type Form = 'd' | 'h' | 'c' | 'cDecimal';
const matches = (form: Form): number => rows.filter((row) => row[form] === row.cell.value).length;
console.log(`セル ${list.length}（観測値 ${list.reduce((n, cell) => n + cell.ids.length, 0)}）`);
console.log(`D（十進の倍精度の四捨五入）: ${matches('d')}`);
console.log(`H（${hitFormName(HIT_FORM_H)}）: ${matches('h')}`);
console.log(
  `C-1688 の形（H の受けるダメージ▲の乗数だけ 1 + m(和) の倍精度の和。モデルの通常攻撃の 1 ヒット）: ${matches('c')}`,
);
console.log(`C-1688 の形で、受けるダメージ▲の乗数を十進の値に: ${matches('cDecimal')}`);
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
if (outOfRange > 0) console.log(`十進の値との差が ${ALL_MAX_DIFF} 以上で比べない観測値 ${outOfRange}`);
if (skipped.length > 0) console.log(`除いた観測値 ${skipped.length}: ${skipped.join('、')}`);

// ---- D・H・C-1688 の形の見分け（V-0959） ----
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
const differ = (a: Form, b: Form): Row[] => rows.filter((row) => row[a] !== row[b]);
const dVsC = differ('d', 'c');
const hVsC = differ('h', 'c');
const anyDiffer = rows.filter((row) => row.d !== row.h || row.h !== row.c).length;
console.log(
  `整数が分かれるセル: 3 つのどれかが違う ${anyDiffer}、D と H ${differ('d', 'h').length}、D と C-1688 の形 ${dVsC.length}、` +
    `H と C-1688 の形 ${hVsC.length}、C-1688 の形の乗数が倍精度の和か十進の値か ${differ('c', 'cDecimal').length}`,
);
const byTaken = new Map<number, { cells: number; split: number }>();
for (const row of rows) {
  const entry = byTaken.get(row.cell.x.damageTaken) ?? { cells: 0, split: 0 };
  entry.cells++;
  if (row.h !== row.c) entry.split++;
  byTaken.set(row.cell.x.damageTaken, entry);
}
console.log(
  `受けるダメージ▲の値ごとのセル（うち H と C-1688 の形で分かれる数）: ${[...byTaken]
    .sort(([a], [b]) => a - b)
    .map(([taken, n]) => `${percent(taken)} ${n.cells}（${n.split}）`)
    .join('、')}`,
);
const line = ({ cell, d, h, c }: Row): string =>
  `  ${cell.ids.join('・')}: 実測 ${cell.value}、D ${d}、H ${h}、C-1688 ${c}。${factorsText(cell.x)}`;
function printRows(title: string, picked: readonly Row[]): void {
  if (picked.length === 0) return;
  console.log(title);
  for (const row of picked) console.log(line(row));
}
printRows('H と C-1688 の形で分かれるセル:', hVsC);
if (values.verbose) printRows('D と C-1688 の形で分かれるセル:', dVsC);
const formMisses = rows.filter((row) => row.c !== row.cell.value);
if (values.verbose || formMisses.length <= 40) printRows('C-1688 の形で外れるセル:', formMisses);
