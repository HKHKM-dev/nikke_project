// 優先度の第 2 段（plan/design-priority.md 5 節）: 仮説の結論が指す定義の効果を外した sim と定義のままの sim で、代表の編成の総ダメージの
// 差を取る（案 X1）。代表の編成は、対象のキャラと相棒の表（records/priority/config.json の partners）でバースト I・II・III をそろえた 5 人、
// 敵は射撃場の的（3 分モード。対象のキャラが有利な属性）、時間は 180 秒（案 R3・E1・T1）。差は影響の上限として使う（7.5 の 1）。
// 計算は records:minimal で回して records/priority/impact.json に置き（鍵の変わった結論だけ計算し直す）、records:check は鍵の合う結果を読む。
import { isAdvantage } from '../element.ts';
import { rangeEnemyPreset } from '../enemies.ts';
import { runSimulation } from '../sim/engine.ts';
import { compositionConditionsOf, countsAsBurstStep } from '../skills/composition.ts';
import { TREASURE_PHASE_MAX } from '../skills/treasure.ts';
import type { SkillDefinition, SkillEffect } from '../skills/types.ts';
import type { BurstStep, CharacterData, Element } from '../types.ts';
import type { Claim, ClaimState } from './claims.ts';
import { mechanismConfirmed, normalConditionMeasured } from './minimal.ts';
import type { CompareSetup } from './observations/setup.ts';
import { buildTeamInput } from './observations/teamInput.ts';
import type { LegacyRecording } from './recordings.ts';
import {
  digestOf,
  classOf,
  EDGE_EARLY_CLASSES,
  elementsOf,
  hash,
  keyReplacer,
  type EdgeRange,
  type MinimalElement,
  type RelevanceContext,
} from './relevance.ts';
import { edgeDefinition, edgeShiftOf, variantDefinition } from './sensitivity.ts';
import { claimCitations, type SkillRoot } from './skills.ts';

/** 計算の仕方（編成の組み方・敵・時間・差の取り方）を変えたら上げる（鍵が変わり、全部を計算し直す） */
export const IMPACT_VERSION = 1;

/** 時間（案 T1） */
const BATTLE_SECONDS = 180;
/** 編成の人数 */
const TEAM_SIZE = 5;
/** フルバーストの間隔の目安（秒）。段ごとに、CT をこれで割った数の和が 1 以上になるまで同じ段の相棒を足す */
const BURST_INTERVAL = 20;
/** 射撃場の 3 分モードの出来事（録画の多くと同じ） */
const RANGE_EVENTS = ['range-3min-jump'];

type EffectRef = NonNullable<MinimalElement['effectRef']>;

/** 結論 1 件の結果（records/priority/impact.json の 1 行） */
export type ImpactEntry = {
  claim: string;
  /** 入力の鍵（今の入力と違えば計算し直す。records:check は鍵の合うものだけ使う） */
  key: string;
  /** 測れた組（キャラ × 宝物の段階）の差の最大。分母は定義のままの sim の総ダメージ（7.2 の 6）。測れた組が無ければ null */
  ratio: number | null;
  /** 差の最大を出したキャラ */
  rid: number | null;
  /** 測れなかった組の理由。1 つでもあれば、ratio は上限にならない */
  unknown?: string;
};

export type ImpactFile = { version: number; entries: ImpactEntry[] };

/** 結論 ID → 結果 */
export type ImpactIndex = ReadonlyMap<string, ImpactEntry>;

/** 計算の文脈。skills と characters には、定義のある全キャラを入れる（相棒の差し替えの候補と、録画の無いキャラの仮説のため） */
export type ImpactContext = RelevanceContext & {
  /** 相棒の表（resourceId。表の順に取る） */
  partners: readonly number[];
};

// ---- 機構が確定したキャラと、相棒の表の検査 ----

/** 射撃場の的の表で通常攻撃の条件を見るための録画の形（的の属性はどれでも表は同じ） */
const RANGE_PROBE: LegacyRecording = {
  id: 'priority:range',
  legacy: true,
  path: '',
  team: [],
  target: { name: 'BigArms', element: 'Fire' },
  mode: 'range-3min',
  fixedSpec: true,
  autoFire: true,
  autoBurst: true,
  conditionNote: '',
};

/** 機構が確定したキャラ（AGENTS.md「事実と記録」。定義の根拠がすべて確定で、通常攻撃の条件が射撃場の的の表で測られている）の resourceId（昇順） */
export function confirmedCharacters(ctx: Pick<RelevanceContext, 'characters' | 'skills' | 'enemies' | 'claims'>) {
  const states = new Map<string, ClaimState>(ctx.claims.map((c) => [c.id, c.state]));
  return [...ctx.skills.keys()]
    .filter((rid) => {
      const character = ctx.characters.get(rid);
      return (
        character !== undefined &&
        mechanismConfirmed(ctx.skills.get(rid), states) &&
        normalConditionMeasured(character, RANGE_PROBE, ctx.enemies)
      );
    })
    .sort((a, b) => a - b);
}

const STEPS: readonly BurstStep[] = ['Step1', 'Step2', 'Step3'];
/** 表に要る段ごとの人数（対象のキャラが表の 1 人でも、残りで段がそろうように。III は CT 40 秒の 2 人で回す） */
const PARTNERS_PER_STEP: Readonly<Record<string, number>> = { Step1: 2, Step2: 2, Step3: 3 };

/** 相棒の表（config.json の partners）の検査。機構が確定したキャラだけで、段ごとに人数が足りること */
export function partnerErrors(
  partners: unknown,
  ctx: Pick<RelevanceContext, 'characters' | 'skills' | 'enemies' | 'claims'>,
): string[] {
  const at = 'records/priority/config.json の partners';
  if (!Array.isArray(partners) || partners.some((r) => !Number.isInteger(r)))
    return [`${at}: resourceId（整数）の並びにする`];
  const errors: string[] = [];
  const confirmed = new Set(confirmedCharacters(ctx));
  if (new Set(partners).size !== partners.length) errors.push(`${at}: 同じキャラが 2 回ある`);
  for (const rid of partners as number[]) {
    const c = ctx.characters.get(rid);
    if (c === undefined) {
      errors.push(`${at}: ${rid} はキャラのデータに無い`);
      continue;
    }
    if (!confirmed.has(rid)) errors.push(`${at}: ${rid}（${c.name.ja}）は機構が確定したキャラでない（表から外す）`);
    if (c.burstStep === 'AllStep') errors.push(`${at}: ${rid}（${c.name.ja}）は段の決まらないキャラ（AllStep）`);
    else if (!countsAsBurstStep(c, c.burstStep))
      errors.push(`${at}: ${rid}（${c.name.ja}）はバーストの後に同じ段へ再突入するキャラ（次の段へ進まない）`);
    else if (c.burstSkill.cooldownSeconds > (c.burstStep === 'Step3' ? 2 : 1) * BURST_INTERVAL)
      errors.push(
        `${at}: ${rid}（${c.name.ja}）は CT が ${(c.burstStep === 'Step3' ? 2 : 1) * BURST_INTERVAL} 秒を超える（I・II は 20 秒、III は 40 秒まで）`,
      );
  }
  for (const step of STEPS) {
    const n = (partners as number[]).filter((rid) => ctx.characters.get(rid)?.burstStep === step).length;
    if (n < PARTNERS_PER_STEP[step]!)
      errors.push(`${at}: ${step} のキャラが ${n} 人（${PARTNERS_PER_STEP[step]} 人以上にする）`);
  }
  return errors;
}

// ---- 代表の編成（5.3 節） ----

/** 編成の段の置き場所。全段階（AllStep）のキャラは III に数え、III の枠に置く（5 枠目に回すと III の枠で発動しない） */
const stepOf = (c: CharacterData): BurstStep => (c.burstStep === 'AllStep' ? 'Step3' : c.burstStep);

/**
 * 段 step のバーストの回しの足り具合（「20 秒 ÷ CT」の和。1 以上でフルバーストが 20 秒ごとに回る）。同じ段へ再突入するキャラは
 * 次の段へ進めないので数えない（countsAsBurstStep。C-0555）
 */
function coverageOf(team: readonly CharacterData[], step: BurstStep): number {
  return team
    .filter((m) => (m.burstStep === 'AllStep' ? step === 'Step3' : countsAsBurstStep(m, step)))
    .reduce((s, m) => s + BURST_INTERVAL / Math.max(BURST_INTERVAL, m.burstSkill.cooldownSeconds), 0);
}

/** 3 つの段がどれも回る編成か */
const burstsCovered = (team: readonly CharacterData[]) => STEPS.every((step) => coverageOf(team, step) >= 1 - 1e-9);

/**
 * 対象のキャラと相棒で 5 人をそろえる。段ごとに、CT を 20 秒で割った数の和が 1 以上になるまで、表の順に同じ段の相棒を足す
 * （I・II は CT 20 秒の 1 人、III は CT 40 秒の 2 人。対象が CT 40 秒の I・II か、同じ段へ再突入するキャラなら、同じ段の相棒を足す）。余った枠は、
 * 表の順で対象と違う段の相棒で埋める（同じ段の相棒が対象より先にバーストを使わないように）。並びは段の順で、同じ段では対象が先
 */
export function representativeTeam(target: CharacterData, partners: readonly CharacterData[]): CharacterData[] {
  const team = [target];
  const has = (c: CharacterData) => team.some((m) => m.resourceId === c.resourceId);
  for (const step of STEPS) {
    for (const p of partners) {
      if (coverageOf(team, step) >= 1 - 1e-9 || team.length >= TEAM_SIZE) break;
      if (p.burstStep === step && !has(p)) team.push(p);
    }
  }
  for (const p of partners) {
    if (team.length >= TEAM_SIZE) break;
    if (stepOf(p) !== stepOf(target) && !has(p)) team.push(p);
  }
  const order = (c: CharacterData) => STEPS.indexOf(stepOf(c));
  return team
    .map((c, i) => ({ c, i }))
    .sort((a, b) => order(a.c) - order(b.c) || a.i - b.i)
    .map(({ c }) => c);
}

/** 対象のキャラが有利な属性（射撃場の的の属性。有利コードの条件の効果が差に出るように） */
function advantageElement(c: CharacterData): Element {
  return (['Fire', 'Wind', 'Iron', 'Electronic', 'Water'] as const).find((e) => isAdvantage(c.element, e))!;
}

/** 編成を録画の形にする（buildTeamInput と elementsOf に渡す）。全員を AI の枠にする */
function asRecording(team: readonly CharacterData[], targetRid: number, phase: number, element: Element) {
  const recording: LegacyRecording = {
    ...RANGE_PROBE,
    id: `priority:${targetRid}:${phase}`,
    team: team.map((c, i) => ({
      slot: i + 1,
      rid: c.resourceId,
      name: c.name.ja,
      controlled: false,
      ...(c.resourceId === targetRid && phase > 0 ? { treasurePhase: phase } : {}),
    })),
    target: { name: 'BigArms', element },
  };
  return recording;
}

// ---- 結論ごとの計画 ----

/** 1 つの組（キャラ × 宝物の段階）の計画。測れないなら unknown */
type Run =
  | {
      rid: number;
      phase: number;
      recording: LegacyRecording;
      setup: CompareSetup;
      /** 外す効果（案 X1） */
      refs: EffectRef[];
      /** 端だけの仮説なら、端をずらす効果と範囲 */
      edges?: { ref: EffectRef; range: EdgeRange }[];
    }
  | { rid: number; phase: number; unknown: string };

export type ImpactPlan = { claim: string; key: string; runs: Run[] };

const sameRef = (a: EffectRef, b: EffectRef) =>
  a.rid === b.rid && a.root === b.root && a.slot === b.slot && a.index === b.index && a.subIndex === b.subIndex;

/**
 * 結論 ID → それを claims に書いた定義の効果。効果を指す補足の notes（refers）の claims は、指す効果の根拠に数える（elementsOf と
 * 同じ）。ほかの notes は効果が無いので除く。キャラの昇順
 */
export function citedEffects(skills: ReadonlyMap<number, SkillDefinition>): Map<string, EffectRef[]> {
  const out = new Map<string, EffectRef[]>();
  const add = (id: string, ref: EffectRef) => {
    const refs = out.get(id) ?? [];
    if (!refs.some((r) => sameRef(r, ref))) out.set(id, [...refs, ref]);
  };
  for (const rid of [...skills.keys()].sort((a, b) => a - b)) {
    const def = skills.get(rid)!;
    for (const { place, claims } of claimCitations(def)) {
      if (place.index === undefined) continue;
      let index = place.index;
      if (place.part === 'notes') {
        const entry = place.root === 'skills' ? def.skills[place.slot] : def.treasureSkills?.[place.slot];
        const refers = /^effects\[(\d+)\]$/.exec(entry?.notes?.[place.index]?.refers ?? '');
        if (refers === null) continue;
        index = Number(refers[1]);
      }
      const ref: EffectRef = {
        rid,
        root: place.root,
        slot: place.slot,
        index,
        ...(place.part === 'effects' && place.subIndex !== undefined ? { subIndex: place.subIndex } : {}),
      };
      for (const id of claims) add(id, ref);
    }
  }
  return out;
}

/** 影響を測る仮説（定義の効果を指すもの）。notes だけを指す仮説と、定義を指さない機構の仮説（案 X2）は除く */
export function impactTargets(claims: readonly Claim[], cited: ReadonlyMap<string, readonly EffectRef[]>): Claim[] {
  return claims.filter((c) => c.state === '仮説' && (cited.get(c.id)?.length ?? 0) > 0);
}

/** 場所の文字列（subject.places の形）。バッククォートを除く */
const placeText = (r: EffectRef) =>
  `data/skills/${r.rid}.json の ${r.root === 'skills' ? '' : `${r.root}.`}${r.slot} の effects[${r.index}]${r.subIndex === undefined ? '' : `.contents[${r.subIndex}]`}`;

/** 編成の、対象の枠の効果の要素のうち refs に当たるもの。当たらない ref は missing */
function matchElements(recording: LegacyRecording, refs: readonly EffectRef[], ctx: ImpactContext) {
  const elements = elementsOf(recording, ctx).filter((e) => e.type === 'effect' && e.effectRef !== undefined);
  const found = refs.map((r) => elements.find((e) => sameRef(e.effectRef!, r)));
  return { found, missing: refs.filter((_, i) => found[i] === undefined) };
}

/** 敵の防御力▼の効果か（状態の付与は、指す中身の項目か、中身のどれか） */
function readsEnemyDefense(effect: SkillEffect, r: EffectRef): boolean {
  if ('stat' in effect && effect.stat === 'enemyDefenseDown') return true;
  if (effect.kind !== 'state') return false;
  const items = r.subIndex === undefined ? (effect.contents ?? []) : [effect.contents?.[r.subIndex]];
  return items.some((c) => c !== undefined && 'stat' in c && c.stat === 'enemyDefenseDown');
}

/**
 * 仮説の edge の範囲（plan/design-minimal-edge.md 3.1 節）。付き始めを早める範囲は、1 パス目で読む分類の効果には当てない
 * （edgeRangeOf と同じ制約。当てられなければ undefined）
 */
function edgeRangeOfClaim(claim: Claim, element: MinimalElement): EdgeRange | undefined {
  if (claim.edge === undefined || element.shape?.kind !== 'timed' || element.effectRef?.subIndex !== undefined)
    return undefined;
  const range: EdgeRange = { start: [...(claim.edge.start ?? [0, 0])], end: [...(claim.edge.end ?? [0, 0])] };
  if (range.start[0] < 0 && !EDGE_EARLY_CLASSES.includes(classOf(element))) return undefined;
  return range;
}

function definitionEffect(def: SkillDefinition | undefined, r: EffectRef) {
  const entry = r.root === 'skills' ? def?.skills[r.slot] : def?.treasureSkills?.[r.slot];
  return entry?.effects[r.index];
}

/**
 * 1 つの組の計画。編成の条件で効果が外れる（elementsOf に出ない）ときは、機構が確定したキャラを 1 人、相棒と同じ段のものと
 * 差し替えて満たす（候補は resourceId の順、差し替える相棒は編成の後ろから）。敵の属性の条件と、満たせない条件は不明にする
 */
function planRun(
  rid: number,
  root: SkillRoot,
  refs: EffectRef[],
  claim: Claim,
  ctx: ImpactContext,
  confirmed: readonly number[],
): Run {
  const phase = root === 'treasureSkills' ? TREASURE_PHASE_MAX : 0;
  const target = ctx.characters.get(rid);
  if (target === undefined) return { rid, phase, unknown: 'キャラのデータが無い' };
  const element = advantageElement(target);
  const preset = rangeEnemyPreset(ctx.enemies.enemies, element);
  if (preset === undefined) return { rid, phase, unknown: '射撃場の的のプリセットが無い' };
  const setup: CompareSetup = { enemy: preset.id, events: RANGE_EVENTS, condition: 'auto' };
  const def = ctx.skills.get(rid);
  // 敵の属性の条件は、有利な属性の的で満たせるときだけ測る
  if (refs.some((r) => (compositionConditionsOf(definitionEffect(def, r)!).enemyElement ?? element) !== element))
    return { rid, phase, unknown: '敵の属性の条件' };
  // 射撃場の的は防御 100 なので、敵の防御力▼の差は防御の高い敵での影響の上限にならない
  if (refs.some((r) => readsEnemyDefense(definitionEffect(def, r)!, r)))
    return { rid, phase, unknown: '射撃場の的の防御では測れない' };
  const partners = ctx.partners.flatMap((p) => (p === rid ? [] : (ctx.characters.get(p) ?? [])));
  const team = representativeTeam(target, partners);
  let recording = asRecording(team, rid, phase, element);
  let { found, missing } = matchElements(recording, refs, ctx);
  if (missing.length > 0) {
    search: for (const cand of confirmed) {
      const c = ctx.characters.get(cand)!;
      if (team.some((m) => m.resourceId === cand)) continue;
      for (let j = team.length - 1; j >= 0; j--) {
        const m = team[j]!;
        if (m.resourceId === rid || m.burstStep !== c.burstStep) continue;
        const next = team.map((x, k) => (k === j ? c : x));
        // 差し替えでバーストの回しを崩さない（CT の長いキャラ・再突入するキャラで段が欠けない）
        if (!burstsCovered(next)) continue;
        const r = asRecording(next, rid, phase, element);
        const matched = matchElements(r, refs, ctx);
        if (matched.missing.length === 0) {
          recording = r;
          ({ found, missing } = matched);
          break search;
        }
      }
    }
  }
  if (missing.length > 0) return { rid, phase, unknown: '編成の条件を満たせない' };
  if (claim.edge === undefined) return { rid, phase, recording, setup, refs };
  const places = new Set(
    (claim.subject !== undefined && 'places' in claim.subject ? claim.subject.places : []).map((p) =>
      p.replaceAll('`', '').trim(),
    ),
  );
  const edges: { ref: EffectRef; range: EdgeRange }[] = [];
  for (const [i, r] of refs.entries()) {
    if (!places.has(placeText(r))) continue;
    // 範囲はこの仮説の edge（同じ効果のほかの仮説に引きずられないように。edgeRangeOf は要素の開いた仮説の和をとる）
    const range = edgeRangeOfClaim(claim, found[i]!);
    if (range === undefined) return { rid, phase, unknown: '端の範囲が決まらない' };
    edges.push({ ref: r, range });
  }
  if (edges.length === 0) return { rid, phase, unknown: '端の範囲が決まらない' };
  return { rid, phase, recording, setup, refs, edges };
}

/** 結論 1 件の計画と鍵。組は、指す効果のキャラ × 根（基礎版は段階 0、宝物版は最上の段階）ごと */
export function impactPlan(
  claim: Claim,
  cited: ReadonlyMap<string, readonly EffectRef[]>,
  ctx: ImpactContext,
  confirmed: readonly number[],
): ImpactPlan {
  const groups = new Map<string, EffectRef[]>();
  for (const r of cited.get(claim.id) ?? []) {
    const k = `${r.rid}:${r.root}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const runs = [...groups.values()].map((refs) => planRun(refs[0]!.rid, refs[0]!.root, refs, claim, ctx, confirmed));
  const key = hash(
    JSON.stringify(
      {
        v: IMPACT_VERSION,
        claim: claim.id,
        runs: runs.map((r) =>
          'unknown' in r
            ? r
            : {
                setup: r.setup,
                phase: r.phase,
                team: r.recording.team.map((m) => m.rid),
                refs: r.refs,
                edges: r.edges ?? null,
                defs: r.recording.team.map((m) => ctx.skills.get(m.rid) ?? null),
                characters: r.recording.team.map((m) => digestOf(ctx.characters.get(m.rid)!)),
              },
        ),
        enemies: digestOf(ctx.enemies),
      },
      keyReplacer,
    ),
  );
  return { claim: claim.id, key, runs };
}

// ---- sim ----

/** 定義から効果を一度に外す（後ろの添字から外し、番号がずれないようにする。外す効果の中身の項目は、効果ごと外すので外さない） */
export function withoutRefs(def: SkillDefinition, refs: readonly EffectRef[]): SkillDefinition | undefined {
  const whole = refs.filter((r) => r.subIndex === undefined);
  const sorted = refs
    .filter((r) => r.subIndex === undefined || !whole.some((w) => sameRef(w, { ...r, subIndex: undefined })))
    .sort((a, b) => b.index - a.index || (b.subIndex ?? -1) - (a.subIndex ?? -1));
  let out: SkillDefinition | undefined = def;
  for (const r of sorted) {
    out = variantDefinition(out, r, 'minus', BATTLE_SECONDS);
    if (out === undefined) return undefined;
  }
  return out;
}

/** 端を一度にずらした定義（timed でない効果やずらしの無い変換は undefined） */
function withEdges(
  def: SkillDefinition,
  edges: readonly { ref: EffectRef; range: EdgeRange }[],
  variant: 'widen' | 'narrow',
): SkillDefinition | undefined {
  let out: SkillDefinition | undefined = def;
  let shifted = false;
  for (const { ref, range } of edges) {
    const shift = edgeShiftOf(range, variant);
    if (shift === undefined) continue;
    out = edgeDefinition(out, ref, shift);
    if (out === undefined) return undefined;
    shifted = true;
  }
  return shifted ? out : undefined;
}

/** 総ダメージ。同じ編成・段階・敵の定義のままの sim は cache で 1 回にする */
function totalDamage(
  recording: LegacyRecording,
  setup: CompareSetup,
  ctx: ImpactContext,
  skills: ReadonlyMap<number, SkillDefinition> = ctx.skills,
): number {
  return runSimulation(buildTeamInput(recording, setup, { ...ctx, skills })).totalDamage;
}

/** 結論 1 件を計算する。baseCache は定義のままの総ダメージ（編成・段階・敵の鍵 → 値） */
export function impactOf(plan: ImpactPlan, ctx: ImpactContext, baseCache = new Map<string, number>()): ImpactEntry {
  let ratio: number | null = null;
  let rid: number | null = null;
  const unknowns = new Set<string>();
  for (const run of plan.runs) {
    if ('unknown' in run) {
      unknowns.add(run.unknown);
      continue;
    }
    try {
      const baseKey = `${run.recording.id}|${run.recording.team.map((m) => m.rid).join(',')}|${run.setup.enemy}`;
      let base = baseCache.get(baseKey);
      if (base === undefined) {
        base = totalDamage(run.recording, run.setup, ctx);
        baseCache.set(baseKey, base);
      }
      if (!(base > 0)) throw new Error('定義のままの総ダメージが 0');
      const def = ctx.skills.get(run.rid)!;
      const variants =
        run.edges === undefined
          ? [withoutRefs(def, run.refs)]
          : (['widen', 'narrow'] as const).map((v) => withEdges(def, run.edges!, v)).filter((d) => d !== undefined);
      if (variants.length === 0 || variants.some((d) => d === undefined)) throw new Error('定義を変えられない');
      const r = Math.max(
        ...variants.map((d) => {
          const skills = new Map(ctx.skills);
          skills.set(run.rid, d!);
          return Math.abs(totalDamage(run.recording, run.setup, ctx, skills) - base) / base;
        }),
      );
      // 効果を外した差がちょうど 0 は、効果が代表の編成で一度も効かない（読む側・絞り込みに当たる味方がいない）。小さいとは言えない。
      // 端のずらしの 0 は、効く効果の端を動かしても発をまたがなかったので、小さい
      if (r === 0 && run.edges === undefined) {
        unknowns.add('代表の編成で効かない');
        continue;
      }
      if (ratio === null || r > ratio) {
        ratio = r;
        rid = run.rid;
      }
    } catch {
      unknowns.add('計算できない');
    }
  }
  return {
    claim: plan.claim,
    key: plan.key,
    ratio,
    rid,
    ...(unknowns.size === 0 ? {} : { unknown: [...unknowns].sort().join('・') }),
  };
}

/** 前の結果を使い回せるなら返す（鍵が今と同じ） */
export function reusedImpact(plan: ImpactPlan, previous: ImpactIndex): ImpactEntry | undefined {
  const p = previous.get(plan.claim);
  return p !== undefined && p.key === plan.key ? p : undefined;
}

/** 読み込んだ結果のうち、鍵が今の入力と合うもの（records:check。合わないものは測っていないとみなす） */
export function freshImpacts(plans: readonly ImpactPlan[], loaded: ImpactIndex): Map<string, ImpactEntry> {
  return new Map(
    plans.flatMap((p) => (reusedImpact(p, loaded) === undefined ? [] : [[p.claim, loaded.get(p.claim)!]])),
  );
}

/** 全部の計画（records:minimal と records:check が同じものを作る） */
export function impactPlans(ctx: ImpactContext): ImpactPlan[] {
  const cited = citedEffects(ctx.skills);
  const confirmed = confirmedCharacters(ctx);
  return impactTargets(ctx.claims, cited).map((c) => impactPlan(c, cited, ctx, confirmed));
}

/** 境の値のファイル（形は検査が見る）から相棒の表。並びでなければ空 */
export function partnersOf(config: unknown): number[] {
  const partners = (config as { partners?: unknown } | null)?.partners;
  return Array.isArray(partners) ? partners.filter((r): r is number => Number.isInteger(r)) : [];
}
