// 観測値の検査（plan/design-stage19.md 2.3 節）。1 つの観測値を、欄・比べる指定・比べる設定の順に見る
// （plan/design-observations-split.md 3.3 節）
import { enemyPresetById, LANDING_BANDS } from '../../enemies.ts';
import type { EnemyPresetMaster } from '../../types.ts';
import type { RecordingEntry } from '../recordings.ts';
import { METRICS, missingMetricArgs } from './metrics/index.ts';
import { isFiniteValue } from './run.ts';
import {
  coreHitRateOf,
  FAR_LANDINGS,
  holdFireRangesOf,
  jumpWindowsOf,
  lacksBuffType,
  manualBurstsOf,
  manualStep3SlotsOf,
  mapSetupRefs,
  MID_FAR_LANDINGS,
  NEAR_LANDINGS,
  type CompareSetup,
  type SetupRefField,
} from './setup.ts';
import {
  type CompareSpec,
  type Observation,
  OBSERVATION_KINDS,
  OBSERVATION_SOURCES,
  OBSERVATION_USES,
  type ObservationScope,
  type ObservationValue,
  isObservationValue,
} from './types.ts';

type Enemies = Pick<EnemyPresetMaster, 'enemies' | 'eventSets'>;

export function validateObservations(
  observations: readonly Observation[],
  recordings: ReadonlyMap<string, RecordingEntry>,
  enemies: Enemies,
): string[] {
  // 比べる設定が ID で指す観測値（同じ ID が 2 つあれば先のもの）
  const byId = new Map<string, Observation>();
  for (const o of observations) if (!byId.has(o.id)) byId.set(o.id, o);
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const o of observations) {
    if (seen.has(o.id)) errors.push(`${o.id}: id が重複している`);
    seen.add(o.id);
    errors.push(...fieldErrors(o, recordings));
    if (o.compare !== undefined) errors.push(...compareErrors(o, o.compare, byId, recordings, enemies));
  }
  return errors;
}

/** 録画の編成の埋まった枠（1 始まり）。録画が無ければ undefined（枠の範囲は見ない） */
function filledSlotsOf(recording: RecordingEntry | undefined): ReadonlySet<number> | undefined {
  return recording === undefined ? undefined : new Set(recording.team.map((m) => m.slot));
}

/** scope の検査。filled は録画の編成の埋まった枠（undefined なら枠の範囲は見ない） */
export function validateScope(scope: ObservationScope, filled: ReadonlySet<number> | undefined, at: string): string[] {
  const errors: string[] = [];
  const slots = scope.slot === 'all' ? [] : Array.isArray(scope.slot) ? scope.slot : [scope.slot];
  if (scope.slot !== 'all' && slots.length === 0) errors.push(`${at}: scope.slot が空`);
  for (const s of slots)
    if (!Number.isInteger(s) || s < 1 || (filled !== undefined && !filled.has(s)))
      errors.push(
        `${at}: scope.slot は録画の編成の枠（${filled === undefined ? '1 以上' : [...filled].join('・')}）か 'all'（${JSON.stringify(s)}）`,
      );
  if (new Set(slots).size !== slots.length) errors.push(`${at}: scope.slot に同じ枠が 2 回ある`);
  if (!OBSERVATION_SOURCES.includes(scope.source)) errors.push(`${at}: scope.source が語彙に無い: ${scope.source}`);
  if (scope.frames !== undefined) {
    const f = scope.frames;
    if (!Array.isArray(f) || f.length !== 2 || !f.every((x) => Number.isInteger(x) && x >= 0) || f[0] > f[1])
      errors.push(`${at}: scope.frames は [始まり, 終わり]（0 以上の整数で、始まり ≤ 終わり）`);
  }
  return errors;
}

/** 観測値の欄（ID・録画・語彙・必須の文・複数の録画・単位と幅・日付・失効・scope・use と value の形・use と compare の組） */
function fieldErrors(o: Observation, recordings: ReadonlyMap<string, RecordingEntry>): string[] {
  const at = o.id;
  const errors: string[] = [];
  if (!o.id.startsWith(`${o.recording}-`) || !/^\d{2,}$/.test(o.id.slice(o.recording.length + 1)))
    errors.push(`${at}: id は <録画 id>-<2 桁以上の連番>`);
  if (!recordings.has(o.recording)) errors.push(`${at}: 録画 ${o.recording} が records/recordings/ に無い`);
  if (!OBSERVATION_KINDS.includes(o.kind)) errors.push(`${at}: kind が語彙に無い: ${o.kind}`);
  if (!OBSERVATION_USES.includes(o.use)) errors.push(`${at}: use が語彙に無い: ${o.use}`);
  if (o.description.trim() === '' || o.source.trim() === '') errors.push(`${at}: description と source は必須`);
  // 複数の録画・単位と幅・読み取った日・失効の印
  if (o.recordings !== undefined) {
    const first = [...o.recordings].sort(recordingOrder)[0];
    if (!o.recordings.includes(o.recording) || first !== o.recording)
      errors.push(`${at}: recording は recordings のうち最も若い番号にし、recordings にも含める`);
    for (const r of o.recordings) if (!recordings.has(r)) errors.push(`${at}: 録画 ${r} が records/recordings/ に無い`);
    if (o.recordings.length > 1 && o.use === 'compare')
      errors.push(`${at}: 複数の録画にまたがる観測値は compare に使わない`);
  }
  if (o.unit !== undefined && o.unit.trim() === '') errors.push(`${at}: unit が空`);
  if (o.spread !== undefined) {
    const s = o.spread;
    if (s.kind !== 'range' && s.kind !== 'ci95') errors.push(`${at}: spread の kind は range か ci95`);
    if (!(s.low <= s.high)) errors.push(`${at}: spread は low ≤ high`);
    if (typeof o.value === 'number' && !(s.low <= o.value && o.value <= s.high))
      errors.push(`${at}: 値が spread の外にある`);
  }
  const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);
  if (o.readAt !== undefined && !isDate(o.readAt)) errors.push(`${at}: readAt は YYYY-MM-DD`);
  if (o.invalid !== undefined && (o.invalid.reason.trim() === '' || !isDate(o.invalid.date)))
    errors.push(`${at}: invalid には reason と date（YYYY-MM-DD）が要る`);
  if (o.scope !== undefined) errors.push(...validateScope(o.scope, filledSlotsOf(recordings.get(o.recording)), at));
  // 記録だけの値（record）は、入れ子・オブジェクト・読めなかった要素の null を持ってよい
  if ((o.use === 'compare' || o.use === 'input') && !isFiniteValue(o.value))
    errors.push(`${at}: use が ${o.use} の value は数か数の配列`);
  if (o.use === 'compare' && o.compare === undefined) errors.push(`${at}: use が compare なら compare が要る`);
  if (o.use !== 'compare' && o.compare !== undefined) errors.push(`${at}: compare は use が compare のときだけ`);
  return errors;
}

/** buffType の欄ができた日 */
const LAST_READ_WITHOUT_BUFF_TYPE = '2027-01-01';

/** 比べる指定。指標が語彙に無ければ、ほかは見ない */
function compareErrors(
  o: Observation,
  c: CompareSpec,
  byId: ReadonlyMap<string, Observation>,
  recordings: ReadonlyMap<string, RecordingEntry>,
  enemies: Enemies,
): string[] {
  const at = o.id;
  const metric = METRICS[c.metric];
  if (metric === undefined) return [`${at}: metric が語彙に無い: ${c.metric}`];
  const errors: string[] = [];
  for (const name of missingMetricArgs(metric, c.args)) errors.push(`${at}: ${c.metric} の引数 ${name} が無い`);
  if (c.model !== 'sim') errors.push(`${at}: model は sim だけ（calc は 2026-10-27 の一本化で消した）`);
  errors.push(...conditionErrors(c.setup, enemies, at));
  // buffType の無い記録は、欄ができる前に読んだものだけ（読む時に補う。setup.ts の withBuffType）
  if (o.readAt !== undefined && o.readAt > LAST_READ_WITHOUT_BUFF_TYPE && lacksBuffType(c.setup))
    errors.push(`${at}: addEffects の timed・state に buffType が要る（plan/skills-guide.md）`);
  const filled = filledSlotsOf(recordings.get(o.recording));
  if (c.args.slot !== undefined && filled !== undefined && !filled.has(Number(c.args.slot)))
    errors.push(`${at}: ${c.metric} の引数 slot の枠 ${String(c.args.slot)} が編成の外`);
  errors.push(...setupErrors(o, c.setup, byId, filled));
  // 置き換えたコア命中率は入力そのもので、指標 coreHitRate も置き換えた値を出す（plan/design-observed-core-rates.md 3 節）
  if (c.setup.coreHitRates !== undefined && (c.metric === 'coreHitRate' || c.metric === 'coreHitRateDiff'))
    errors.push(`${at}: ${c.metric} は coreHitRates を書いた setup では比べない`);
  const tol = 'rel' in c.tolerance ? c.tolerance.rel : c.tolerance.abs;
  if (!(tol >= 0)) errors.push(`${at}: 許容幅は 0 以上`);
  return errors;
}

/** 敵のプリセットと出来事のセット・条件の決め方・着地点 */
function conditionErrors(setup: CompareSetup, enemies: Enemies, at: string): string[] {
  const errors: string[] = [];
  const preset = enemyPresetById(enemies.enemies, setup.enemy);
  if (preset === undefined) errors.push(`${at}: 敵のプリセット ${setup.enemy} が無い`);
  for (const set of setup.events ?? []) {
    if (!preset?.eventSets.includes(set)) errors.push(`${at}: 出来事のセット ${set} は ${setup.enemy} に無い`);
  }
  const condition = setup.condition ?? 'manual';
  if (condition !== 'auto' && condition !== 'manual') errors.push(`${at}: condition は auto か manual`);
  if (setup.midFarLanding !== undefined && !MID_FAR_LANDINGS.includes(setup.midFarLanding))
    errors.push(`${at}: midFarLanding は A・B・C`);
  // 近と遠は 1 回目・2 回目の順の、空でない並び
  const sequenceOk = (v: unknown, allowed: readonly string[]) =>
    Array.isArray(v) && v.length > 0 && v.every((n) => allowed.includes(n));
  if (setup.nearLanding !== undefined && !sequenceOk(setup.nearLanding, NEAR_LANDINGS))
    errors.push(`${at}: nearLanding は A・B の並び（1 回目・2 回目の順）`);
  if (setup.farLanding !== undefined && !sequenceOk(setup.farLanding, FAR_LANDINGS))
    errors.push(`${at}: farLanding は A・B の並び（1 回目・2 回目の順）`);
  if (condition === 'auto' && preset !== undefined && preset.targetProfile === undefined) {
    errors.push(`${at}: 敵のプリセット ${setup.enemy} には的の条件の表が無い`);
  }
  return errors;
}

/** 比べる設定の欄（遅れの上書き・枠の並び・ID で指す観測値）。ID で指す観測値は最後に見る */
function setupErrors(
  o: Observation,
  setup: CompareSetup,
  byId: ReadonlyMap<string, Observation>,
  filled: ReadonlySet<number> | undefined,
): string[] {
  const at = o.id;
  const errors: string[] = [];
  for (const ob of setup.obstacles ?? []) {
    if (!Number.isInteger(ob.slot) || ob.slot < 1 || !Number.isInteger(ob.shot) || ob.shot < 1)
      errors.push(`${at}: obstacles の slot・shot は 1 以上の整数`);
    else if (filled !== undefined && !filled.has(ob.slot)) errors.push(`${at}: obstacles の枠 ${ob.slot} が編成の外`);
  }
  for (const ph of setup.pelletHits ?? []) {
    if (!Number.isInteger(ph.slot) || ph.slot < 1) errors.push(`${at}: pelletHits の slot は 1 以上の整数`);
    else if (filled !== undefined && !filled.has(ph.slot)) errors.push(`${at}: pelletHits の枠 ${ph.slot} が編成の外`);
  }
  errors.push(...burstDelaysErrors(setup, at));
  errors.push(...coreHitRatesErrors(setup, at));
  const holdFireSlots = (setup.holdFire ?? []).map((h) => h.slot);
  const slotLists = {
    noBurstSlots: setup.noBurstSlots ?? [],
    noFireSlots: setup.noFireSlots ?? [],
    holdFire: holdFireSlots,
    coreHitRates: (setup.coreHitRates ?? []).map((c) => c.slot),
    randomTargetSlot: setup.randomTargetSlot === undefined ? [] : [setup.randomTargetSlot],
  };
  for (const [key, list] of Object.entries(slotLists))
    for (const s of list)
      if (!Number.isInteger(s) || s < 1 || (filled !== undefined && !filled.has(s)))
        errors.push(`${at}: ${key} の枠 ${String(s)} が編成の外`);
  if (setup.noBurstSlots !== undefined && setup.burst !== true)
    errors.push(`${at}: noBurstSlots は burst が true のときだけ書く`);
  if (setup.manualBursts !== undefined && setup.burst === false)
    errors.push(`${at}: manualBursts は burst が false のときには書かない`);
  if (setup.manualStep3Slots !== undefined && setup.manualBursts === undefined)
    errors.push(`${at}: manualStep3Slots は manualBursts があるときだけ書く`);
  const valueOf = (id: string | undefined) => {
    const v = id === undefined ? undefined : byId.get(id)?.value;
    return v !== undefined && isObservationValue(v) ? v : undefined;
  };
  const step3Slots = manualStep3SlotsOf(valueOf(setup.manualStep3Slots));
  if (step3Slots !== undefined) {
    for (const s of step3Slots)
      if (s !== 0 && filled !== undefined && !filled.has(s))
        errors.push(`${at}: manualStep3Slots の枠 ${s} が編成の外`);
    const chains = manualBurstsOf(valueOf(setup.manualBursts));
    if (chains !== undefined && step3Slots.length > chains.length)
      errors.push(`${at}: manualStep3Slots の並びが manualBursts のチェーンの数より長い`);
  }
  if (new Set(holdFireSlots).size !== holdFireSlots.length) errors.push(`${at}: holdFire の枠が重なっている`);
  // ID で指す観測値（欄の一覧は setup.ts の mapSetupRefs）
  mapSetupRefs(setup, (id, field) => {
    errors.push(...refErrors(o, byId.get(id), id, field, REF_RULES[field]));
    return id;
  });
  return errors;
}

/** ID で指す観測値の決まり。input は use が input であること、shape は値の形が違うときの文（観測値の ID の後に続ける） */
type RefRule = { input: boolean; valueOk: (value: ObservationValue) => boolean; shape: string };

const JUMP_WINDOWS: RefRule = {
  input: false,
  valueOk: (v) => jumpWindowsOf(v) !== undefined,
  shape: 'は [始まり, 終わり, …] の昇順の窓の並びでない',
};
const OBSTACLES: RefRule = {
  input: true,
  valueOk: (v) => typeof v === 'number' && Number.isInteger(v) && v >= 1,
  shape: 'の値は正の整数（個数）',
};
const PELLET_HITS: RefRule = {
  input: true,
  valueOk: (v) => Array.isArray(v) && v.every((n) => Number.isInteger(n) && n >= 0),
  shape: 'の値は 0 以上の整数の配列（発ごとの数）',
};
const MANUAL_BURSTS: RefRule = {
  input: true,
  valueOk: (v) => manualBurstsOf(v) !== undefined,
  shape: 'の値は昇順の 0 以上の整数の配列',
};
const MANUAL_STEP3_SLOTS: RefRule = {
  input: true,
  valueOk: (v) => manualStep3SlotsOf(v) !== undefined,
  shape: 'の値は 0 以上の整数の配列（チェーンごとの III の枠。0 はモデルに任せる）',
};
const HOLD_FIRE: RefRule = {
  input: true,
  valueOk: (v) => holdFireRangesOf(v) !== undefined,
  shape: 'の値は昇順の 0 以上の整数の、偶数個の配列',
};
const CORE_HIT_RATES: RefRule = {
  input: true,
  valueOk: (v) => coreHitRateOf(v) !== undefined,
  shape: 'の値は [コアの数, 数えた数]（0 以上の整数・コアの数 ≤ 数えた数・数えた数 > 0）',
};
const REF_RULES: Readonly<Record<SetupRefField, RefRule>> = {
  jumpWindows: JUMP_WINDOWS,
  obstacles: OBSTACLES,
  pelletHits: PELLET_HITS,
  manualBursts: MANUAL_BURSTS,
  manualStep3Slots: MANUAL_STEP3_SLOTS,
  holdFire: HOLD_FIRE,
  coreHitRates: CORE_HIT_RATES,
};

/** 比べる設定が ID で指す観測値の検査: 有るか・同じ録画か・use が input か・失効していないか・値の形 */
function refErrors(o: Observation, ref: Observation | undefined, id: string, label: string, rule: RefRule): string[] {
  const at = o.id;
  if (ref === undefined) return [`${at}: ${label} の観測値 ${id} が無い`];
  const errors: string[] = [];
  if (ref.recording !== o.recording) errors.push(`${at}: ${label} の観測値は同じ録画のもの`);
  if (rule.input && ref.use !== 'input') errors.push(`${at}: ${label} の観測値 ${ref.id} の use は input`);
  if (ref.invalid !== undefined) errors.push(`${at}: ${label} の観測値 ${ref.id} は失効している`);
  if (!isObservationValue(ref.value) || !rule.valueOk(ref.value))
    errors.push(`${at}: ${label} の観測値 ${ref.id} ${rule.shape}`);
  return errors;
}

/** 録画で読んだコア命中率（coreHitRates。plan/design-observed-core-rates.md 2.1 節）。観測値の値は REF_RULES で見る */
function coreHitRatesErrors(setup: CompareSetup, at: string): string[] {
  const list = setup.coreHitRates;
  if (list === undefined) return [];
  const errors: string[] = [];
  if (setup.condition !== 'auto') errors.push(`${at}: coreHitRates は condition が auto のときだけ書く`);
  const seen = new Set<string>();
  for (const c of list) {
    if (!(LANDING_BANDS as readonly string[]).includes(c.band))
      errors.push(`${at}: coreHitRates の band は ${LANDING_BANDS.join('・')}`);
    if (typeof c.fullBurst !== 'boolean') errors.push(`${at}: coreHitRates の fullBurst は true か false`);
    const key = `${c.slot}|${c.band}|${String(c.fullBurst)}`;
    if (seen.has(key)) errors.push(`${at}: coreHitRates に同じ枠・距離帯・窓の組が 2 つある`);
    seen.add(key);
  }
  return errors;
}

/** 遅れの上書き（burstDelays） */
function burstDelaysErrors(setup: CompareSetup, at: string): string[] {
  const errors: string[] = [];
  for (const d of setup.burstDelays ?? []) {
    if (!Number.isInteger(d.rid)) errors.push(`${at}: burstDelays の rid は整数`);
    const r = d.row;
    if (r === undefined) errors.push(`${at}: burstDelays の row は行か null`);
    else if (r !== null) {
      if (!Number.isInteger(r.hitFrames) || !Number.isInteger(r.effectFrames))
        errors.push(`${at}: burstDelays の hitFrames・effectFrames は整数`);
      if (r.origin !== undefined && r.origin !== 'mark' && r.origin !== 'activation')
        errors.push(`${at}: burstDelays の origin は mark か activation`);
      if (
        r.hitOffsets !== undefined &&
        !(
          r.hitOffsets[0] === 0 &&
          r.hitOffsets.every((x, i) => Number.isInteger(x) && (i === 0 || x > r.hitOffsets![i - 1]!))
        )
      )
        errors.push(`${at}: burstDelays の hitOffsets は 0 から始まる昇順の整数`);
    }
  }
  return errors;
}

/** 録画の ID の並び（このリポジトリの録画は番号順、その後に旧の録画） */
function recordingOrder(a: string, b: string): number {
  const na = /^\d+$/.test(a) ? Number(a) : Infinity;
  const nb = /^\d+$/.test(b) ? Number(b) : Infinity;
  return na - nb || a.localeCompare(b);
}
