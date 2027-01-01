// 編成で決まる静的な条件と対象を、最上位で 1 回だけ決める（applyCompositionToTeam。宝物版の差し替え skills/treasure.ts と同じ位置）。
// 順番: 編成の条件で満たさない効果を定義から外す → 枠の静的な状態を集める → 対象の枠を決める。外した後の定義には満たした効果だけが
// 残るので、何度通しても結果は同じ。
//   - 外す条件: バースト段階の構成（burstStepMix。plan/design-anis-star-s1.md 2.1 節）、同じ部隊の味方（squad。
//     plan/design-ram-s1.md 2.1 節）、編成に特定のキャラがいる（withCharacter）、敵の属性（enemyElement。
//     plan/design-true-damage-element.md 3.3・3.6 節）、自分の枠の列（row。plan/design-rouge.md 2.2 節）。
//   - 自分の状態の条件（selfState）のうち編成で決まるもの（自分の定義の静的な状態と、どの枠の定義も付けない状態）は、満たせば
//     条件から落とし、満たさなければ効果を外す（plan/design-skill-stage1.md 1.1 節）。
//   - 自分の HP の割合の条件（selfHp）は、HP の割合が戦闘中に動かない枠（hpRatioMovesOf）だけ、枠の HP の割合の想定
//     （TeamSlotInput.hpRatio。枠の入力の無い所は満タン）で決める。動きうる枠の常時の selfHp は残し、件の一覧が区間の件にする
//     （skills/resolve.ts の resolveHpWhileEffects。plan/design-hp-ratio-readers.md 2.1 節）。
//   - 枠の状態は、その枠の定義の静的な状態（staticStatesOf）から取る。静的な付与にも編成の条件を書けるので、効果を外した後の定義から
//     集める（plan/design-named-state.md 3.4 節）。
//   - 編成で決まる対象（targetSquad・targetCharacter・longestChargeTime・targetState・targetAdjacent・targetBurstStep・allies の excludeSelf: always・allies の targetCount）の枠は、
//     効果の fixedTargets に書く（skills/targets.ts が絞る。plan/design-target-vocab.md 2.2・2.3 節）。付与（state）の対象も
//     timed と同じに決める。
import type { TeamInput, TeamSlotInput } from '../team.ts';
import type { BurstStep, CharacterData, Element } from '../types.ts';
import { skillValue, type SkillLevels } from './resolve.ts';
import { statesMatching, type NamedStateId } from './states.ts';
import { adjacentSlotsOf, matchesTargetFilter, needsFixedTargets } from './targets.ts';
import {
  SKILL_SLOTS,
  burstStepChangeOf,
  isHealOnlyTarget,
  isSelfHpAtMostTrigger,
  isStacksCondition,
  selfHpThreshold,
  statContentsOf,
  staticStatesOf,
  isBattleLongGrant,
  type BurstStepMixCondition,
  type EffectCondition,
  type FormationRow,
  formationRowOf,
  type SelfHpCondition,
  type SkillDefinition,
  type SkillEffect,
  type SquadCondition,
  type WithCharacterCondition,
} from './types.ts';

/**
 * 条件を見るのに要るキャラの欄。編成で決まる対象を決めるときは、武器種・属性（絞り込み）とチャージ時間も要る
 * （その効果が無い編成では無くてよい）
 */
export type CompositionCharacter = BurstStepCharacter &
  Pick<CharacterData, 'squad' | 'resourceId'> &
  Partial<Pick<CharacterData, 'weaponType' | 'element' | 'shot' | 'class'>> & {
    /**
     * 枠の HP の割合の想定（TeamSlotInput.hpRatio。plan/design-skill-stage8.md 1.1 節）。CharacterData には無く、
     * applyCompositionToTeam が枠の入力から足す。省略は満タン（最小構成の検査など、枠の入力の無い所）
     */
    hpRatio?: number;
  };

/** 「基本バースト段階が N の味方」を数えるのに要る欄（基本バースト段階と、バーストの後の段階） */
export type BurstStepCharacter = Pick<CharacterData, 'burstStep'> & {
  burstSkill: Pick<CharacterData['burstSkill'], 'nextStep'>;
};

/**
 * 基本バースト段階が step の味方に数えるか。バーストの後に同じ段階へ再突入するキャラ（burstSkill.nextStep が burstStep と同じ。
 * アビスタなど）は数えない（C-0555。ゲーム内の用語のツールチップと録画 0460）。全段階（AllStep）のキャラは burstStep が
 * Step1〜Step3 のどれとも一致しないので数えない（C-0203）
 */
export function countsAsBurstStep(c: BurstStepCharacter, step: string): boolean {
  return c.burstStep === step && c.burstSkill.nextStep !== c.burstStep;
}

/**
 * 自分（selfIndex）を除く空でない枠に、基本バースト段階が mix.otherBurstStep のキャラ（countsAsBurstStep。再突入するキャラは
 * 数えない）がいるかを mix.present と比べる
 */
export function burstStepMixAllows(
  mix: BurstStepMixCondition | undefined,
  characters: readonly (BurstStepCharacter | null)[],
  selfIndex: number,
): boolean {
  if (mix === undefined) return true;
  const present = characters.some((c, i) => i !== selfIndex && c !== null && countsAsBurstStep(c, mix.otherBurstStep));
  return present === mix.present;
}

/**
 * 編成でのバーストの段（画面の表示用。plan/design-skill-stage12.md 2.5 節）。計算と同じく、編成の条件で外した後の定義の
 * バースト段階の変更（burstStepChange）の段、無ければ基本バースト段階
 */
export function burstStepInTeam(
  character: CharacterData,
  definition: SkillDefinition | null,
  characters: readonly (CompositionCharacter | null)[],
  selfIndex: number,
): BurstStep {
  const composed = definition && filterComposition(definition, characters, selfIndex, null);
  return burstStepChangeOf(composed) ?? character.burstStep;
}

/** 自分（selfIndex）を除く空でない枠に、部隊が自分と同じキャラがいるかを squad.present と比べる */
export function squadAllows(
  squad: SquadCondition | undefined,
  characters: readonly (Pick<CharacterData, 'squad'> | null)[],
  selfIndex: number,
): boolean {
  if (squad === undefined) return true;
  const self = characters[selfIndex];
  if (!self) throw new Error(`no character in slot ${selfIndex}`);
  const present = characters.some((c, i) => i !== selfIndex && c !== null && c.squad === self.squad);
  return present === squad.present;
}

/** 自分（selfIndex）を除く空でない枠に、resourceId が rid のキャラがいるかを present と比べる */
export function withCharacterAllows(
  condition: WithCharacterCondition | undefined,
  characters: readonly (Pick<CharacterData, 'resourceId'> | null)[],
  selfIndex: number,
): boolean {
  if (condition === undefined) return true;
  const present = characters.some((c, i) => i !== selfIndex && c !== null && c.resourceId === condition.rid);
  return present === condition.present;
}

/** 敵の属性が条件の属性か（条件が無ければ true。敵が属性なし（null）なら満たさない） */
export function enemyElementAllows(condition: Element | undefined, enemyElement: Element | null): boolean {
  return condition === undefined || condition === enemyElement;
}

/** 自分の枠（selfIndex）の列が row か（条件が無ければ true） */
export function rowAllows(row: FormationRow | undefined, selfIndex: number): boolean {
  return row === undefined || formationRowOf(selfIndex) === row;
}

/** 効果の編成の条件（持たない条件は undefined） */
export type CompositionConditions = {
  burstStepMix: BurstStepMixCondition | undefined;
  squad: SquadCondition | undefined;
  withCharacter: WithCharacterCondition | undefined;
  enemyElement: Element | undefined;
  row: FormationRow | undefined;
};

/** 効果の編成の条件を取り出す。compositionAllows と、npm run sim の編成の条件の表（scripts/sim-run/tables.ts）が読む */
export function compositionConditionsOf(effect: SkillEffect): CompositionConditions {
  return {
    burstStepMix: 'burstStepMix' in effect ? effect.burstStepMix : undefined,
    squad: 'squad' in effect ? effect.squad : undefined,
    withCharacter: 'withCharacter' in effect ? effect.withCharacter : undefined,
    enemyElement: 'enemyElement' in effect ? effect.enemyElement : undefined,
    row: 'row' in effect ? effect.row : undefined,
  };
}

/** 効果の編成の条件をすべて満たすか（条件の無い効果は true）。enemyElement は敵の属性（属性なしは null） */
export function compositionAllows(
  effect: SkillEffect,
  characters: readonly (CompositionCharacter | null)[],
  selfIndex: number,
  enemyElement: Element | null = null,
): boolean {
  const c = compositionConditionsOf(effect);
  return (
    rowAllows(c.row, selfIndex) &&
    burstStepMixAllows(c.burstStepMix, characters, selfIndex) &&
    squadAllows(c.squad, characters, selfIndex) &&
    withCharacterAllows(c.withCharacter, characters, selfIndex) &&
    enemyElementAllows(c.enemyElement, enemyElement)
  );
}

function fullCharacter(c: CompositionCharacter, index: number): Required<CompositionCharacter> {
  if (c.weaponType === undefined || c.element === undefined || c.shot === undefined) {
    throw new Error(`slot ${index}: weaponType, element and shot are needed to fix the target`);
  }
  return c as Required<CompositionCharacter>;
}

/**
 * 編成で決まる対象の枠（順位の順）。編成で決まる対象かは skills/targets.ts の needsFixedTargets で見る。heal が持つのは、両隣と
 * 基本バースト段階と allies の excludeSelf と、heal にだけ書ける対象（HEAL_ONLY_TARGETS。空でない全部の枠。lowestHpRatio は HP の割合の
 * 想定の順、lowestHp・topDefense は枠の順で、並びは発火の時に sim/effects/holders/views.ts の rankContext が決める）だけ。
 * targetSquad = 部隊が自分と同じ枠（自分を含む。枠の順）、targetCharacter = resourceId がそれの枠（「自分の王」。いなければ空。
 * plan/design-chime.md 2.1 節）、
 * longestChargeTime = 基本チャージ時間（CharacterData.shot.chargeTime）の長い順（同値は枠の若い順。C-1636）。
 * targetState = 枠の静的な状態（states[i]。枠の定義の静的な付与が付ける状態）にその id がある枠、
 * targetAdjacent = 自分の左右の枠（空枠は無し。plan/design-rouge.md 2.1 節）、
 * targetBurstStep = 基本バースト段階が N の枠（countsAsBurstStep。再突入するキャラは除く）、allies の excludeSelf = 自分の枠を外す。
 * targetLeftmost = 絞り込みに合う枠のうち、いちばん左の 1 枠（plan/design-trina.md 2.2 節）。
 * allies の targetCount（「〈絞り込み〉の味方 N 機」）= 絞り込みに合う枠（自分も候補。枠の順）。先頭の N 枠は skills/targets.ts が取る
 * （plan/design-kiri.md 2 節）。targetRandom（「ランダムな味方 N 機」）も同じ候補で、値は解決で N / 候補の数を掛ける
 * （plan/design-lily.md 2 節）。
 * targetState・targetAdjacent の includeSelf は自分の枠を足す。
 * どれも targetWeapon・targetElement で絞った後。どれでもない効果は undefined。付与（state）も timed と同じ
 */
export function fixedTargetsOf(
  effect: SkillEffect,
  characters: readonly (CompositionCharacter | null)[],
  selfIndex: number,
  states: readonly (readonly NamedStateId[] | undefined)[] = [],
  /** targetState が時間で変わる状態なら true（isHeldTargetState）。状態で絞らず、発火のフレームに絞る */
  held = false,
): number[] | undefined {
  // heal にだけ書ける対象（HEAL_ONLY_TARGETS）は、空でない全部の枠が候補（自分も）。並びは発火のフレームの値で
  // sim/effects/holders/views.ts の rankContext が決め、先頭の N 枠は skills/targets.ts が取る（plan/design-heal-target-rank.md 2.2・2.3 節）。
  // 文脈の無い呼び出しの並びは、「残りの HP の割合が最も低い味方」なら枠の HP の割合の想定（省略は満タン）の低い順・同値は枠の若い順
  // （C-0567。plan/design-skill-stage8.md 1.1 節）、ほかは枠の順
  if (effect.kind === 'heal' && isHealOnlyTarget(effect.target)) {
    const slots = characters.flatMap((c, i) => (c === null ? [] : [i]));
    if (effect.target !== 'lowestHpRatio') return slots;
    const ratio = (i: number) => characters[i]?.hpRatio ?? 1;
    return slots.sort((a, b) => ratio(a) - ratio(b) || a - b);
  }
  // heal の両隣と「基本バースト段階が N の」（エイダの S1 の吸収回復）は、timed と同じ枠の決め方
  if (effect.kind !== 'passive' && effect.kind !== 'timed' && effect.kind !== 'state' && effect.kind !== 'heal')
    return undefined;
  const squad = 'targetSquad' in effect && effect.targetSquad !== undefined;
  const rid = 'targetCharacter' in effect ? effect.targetCharacter : undefined;
  const longest = effect.target === 'longestChargeTime';
  if (!needsFixedTargets(effect)) return undefined;
  // 枠の決め方の無い組（読み込みが落とす。heal でない HP の割合・値と最終防御力の順位と、付与の targetLeftmost）には枠を書かない
  // （skills/targets.ts の守りが、枠の無い対象として落とす）
  if (isHealOnlyTarget(effect.target) || (effect.kind === 'state' && effect.targetLeftmost !== undefined))
    return undefined;
  const self = characters[selfIndex];
  if (!self) throw new Error(`no character in slot ${selfIndex}`);
  const windowed = effect.kind === 'timed' || effect.kind === 'state';
  const persona = effect.kind === 'passive' ? undefined : effect;
  // 時間で変わる状態は、ここでは状態で絞らない（発火のフレームに絞る。plan/design-rei-tentative.md 2.2 節）
  const state = windowed && !held ? effect.targetState : undefined;
  // 家族の根なら家族のどの状態でも当たる（plan/design-new-chars-1029.md 5.1 節）。「自分と」は自分の枠を足す
  const matching = state === undefined ? [] : statesMatching(state);
  const withSelf = persona?.includeSelf === true;
  const side = persona?.targetAdjacent;
  const adjacent = side === undefined ? undefined : adjacentSlotsOf(characters, selfIndex, withSelf, side);
  const step = persona?.targetBurstStep;
  // heal の「自分を除く味方全体」も同じ（plan/design-heal-target-rank.md 2.1 節）
  const excludeSelf = effect.target === 'allies' && effect.excludeSelf !== undefined;
  const candidates: number[] = [];
  characters.forEach((c, i) => {
    if (c === null) return;
    if (squad && c.squad !== self.squad) return;
    if (rid !== undefined && c.resourceId !== rid) return;
    const own = withSelf && i === selfIndex;
    if (state !== undefined && !own && !matching.some((s) => (states[i] ?? []).includes(s))) return;
    if (adjacent !== undefined && !adjacent.includes(i)) return;
    if (step !== undefined && !countsAsBurstStep(c, step)) return;
    if (excludeSelf && i === selfIndex) return;
    if (!matchesTargetFilter(effect, fullCharacter(c, i))) return;
    candidates.push(i);
  });
  if (effect.kind === 'timed' && effect.targetLeftmost === true) return candidates.slice(0, 1);
  if (!longest) return candidates;
  const seconds = (i: number) => fullCharacter(characters[i]!, i).shot.chargeTime;
  return candidates.sort((a, b) => seconds(b) - seconds(a) || a - b);
}

/**
 * timed の targetState が時間で変わる状態か（plan/design-rei-tentative.md 2.2 節）。どの枠の静的な状態にも無く、編成のどれかの定義が
 * 付ける（granted）状態。静的な状態を持つ枠があれば、今の静的な状態の絞り込みのまま
 */
export function isHeldTargetState(
  effect: SkillEffect,
  states: readonly (readonly NamedStateId[] | undefined)[],
  granted: ReadonlySet<NamedStateId>,
): boolean {
  if (effect.kind !== 'timed' || effect.targetState === undefined) return false;
  const matching = statesMatching(effect.targetState);
  if (states.some((held) => held?.some((s) => matching.includes(s)) === true)) return false;
  return matching.some((s) => granted.has(s));
}

function sameTargets(a: readonly number[] | undefined, b: readonly number[] | undefined): boolean {
  return a === b || (a !== undefined && b !== undefined && a.length === b.length && a.every((v, i) => v === b[i]));
}

/** 定義の付与（静的なものも時間で変わるものも）が付ける状態 */
export function grantedStatesOf(definition: SkillDefinition | null | undefined): Set<NamedStateId> {
  const out = new Set<NamedStateId>();
  if (!definition) return out;
  for (const slot of SKILL_SLOTS)
    for (const e of definition.skills[slot].effects) if (e.kind === 'state') out.add(e.state);
  return out;
}

/**
 * 自分の状態が編成で決まるか（plan/design-skill-stage1.md 1.1 節）。true = いつも付いている（自分の定義の静的な状態）、
 * false = いつも付いていない（自分の定義もほかの枠の定義も付けない）、undefined = 時間で変わる（段 1.5 と damage で件を見る）
 */
export type SelfStateLookup = (state: NamedStateId) => boolean | undefined;

/**
 * 枠の定義（編成の条件を当てた後）と、ほかの枠の定義が付けうる状態から、SelfStateLookup を作る。
 * ほかの枠の付与は、対象がこの枠になりうるかを見ずに数える（多めに「時間で変わる」とみなす）
 */
export function selfStateLookupOf(
  own: SkillDefinition | null | undefined,
  others: ReadonlySet<NamedStateId> = new Set(),
): SelfStateLookup {
  const statics = new Set(staticStatesOf(own));
  const granted = grantedStatesOf(own);
  // 家族の根なら、家族のどの状態でも当たる（plan/design-skill-stage5.md 1.2 節）
  return (state) => {
    const ids = statesMatching(state);
    if (ids.some((s) => statics.has(s))) return true;
    return ids.some((s) => granted.has(s) || others.has(s)) ? undefined : false;
  };
}

/**
 * 効果の selfState を、編成で決まるなら決める。満たすなら条件から selfState を落とした効果（ほかの鍵が無ければ条件ごと落とす。
 * 段の印が条件の無い効果と同じになる）、満たさないなら null、決まらなければそのまま
 */
export function resolveSelfState<E extends SkillEffect>(effect: E, lookup: SelfStateLookup): E | null {
  const condition = 'condition' in effect ? effect.condition : undefined;
  const self = condition?.selfState;
  if (condition === undefined || self === undefined) return effect;
  const has = lookup(self.state);
  if (has === undefined) return effect;
  // スタック数の条件は、付けうる枠が無ければ満たさない（plan/design-skill-stage3.md 1.4 節）。静的な状態（1 段）は
  // 件を見る段（sim/effects/holders.ts・sim/frame/plan.ts。sim/effects/holders/items.ts の stacksHold）で決める。上の端（stacksBelow）だけの条件は、
  // 付けうる枠が無ければ 0 段で満たす（plan/design-maxwell-om.md 2.2 節）
  if (isStacksCondition(self)) {
    if (has) return effect;
    if (self.stacks !== undefined || self.stacksRef !== undefined) return null;
    return dropConditionKey(effect, condition, 'selfState');
  }
  if (has !== self.present) return null;
  return dropConditionKey(effect, condition, 'selfState');
}

/** 条件から鍵 key を落とした効果（ほかの鍵が無ければ条件ごと落とす） */
function dropConditionKey<E extends SkillEffect>(effect: E, condition: EffectCondition, key: keyof EffectCondition): E {
  const { [key]: _dropped, ...rest } = condition;
  const { condition: _condition, ...without } = effect as E & { condition?: unknown };
  return (Object.keys(rest).length > 0 ? { ...without, condition: rest } : without) as E;
}

/**
 * 効果の selfHp（自分の HP の割合の条件）を、枠の HP の割合の想定 hpRatio で決める（plan/design-skill-stage6.md 1.4 節）。
 * 満たすなら条件から selfHp を落とした効果（ほかの鍵が無ければ条件ごと落とす）、満たさないなら null。threshold は atLeastRef を
 * 割合（説明文の % ÷ 100）にする関数
 */
export function resolveSelfHp<E extends SkillEffect>(
  effect: E,
  hpRatio: number,
  threshold: (hp: SelfHpCondition) => number,
): E | null {
  const condition = 'condition' in effect ? effect.condition : undefined;
  const hp = condition?.selfHp;
  // 決めるのは passive だけ。timed の「以下」の形（sim/effects/holders.ts）と damage の「以上」の形（sim/frame/plan.ts）は、
  // 発火のフレームの HP の割合で見るので、ここでは決めない
  if (effect.kind !== 'passive' || condition === undefined || hp === undefined) return effect;
  if (hpRatio < threshold(hp)) return null;
  return dropConditionKey(effect, condition, 'selfHp');
}

/**
 * 定義のうち、枠の HP の割合の想定（TeamSlotInput.hpRatio）を読む効果があるか。self は自分の HP の割合の条件（condition.selfHp・
 * トリガー { selfHpAtMostRef }）、lowestHpRatioTarget は「残りの HP の割合（値）が最も低い味方」が対象の回復（lowestHpRatio・lowestHp。編成の全員の想定を読む。
 * fixedTargetsOf）。画面は、これがあるスロットにだけ想定の欄を出す（apps/web/src/inputView.ts）
 */
export function hpRatioReadersOf(definition: SkillDefinition): { self: boolean; lowestHpRatioTarget: boolean } {
  const effects = SKILL_SLOTS.flatMap((slot) => definition.skills[slot].effects);
  return {
    self: effects.some(
      (e) =>
        ('condition' in e && e.condition?.selfHp !== undefined) || ('trigger' in e && isSelfHpAtMostTrigger(e.trigger)),
    ),
    lowestHpRatioTarget: effects.some(
      (e) => e.kind === 'heal' && (e.target === 'lowestHpRatio' || e.target === 'lowestHp'),
    ),
  };
}

/**
 * 定義の selfHp を、枠の HP の割合の想定で決めた定義（どの効果も変わらなければ definition をそのまま返す）。
 * 閾値は枠のキャラの説明文の値（スキル Lv の値）。決めるのは passive だけ（damage の以上の形は発火のフレームで見る）なので、静的な状態の集め方には効かない
 */
export function applySelfHp(
  definition: SkillDefinition,
  character: Pick<CharacterData, 'skills'>,
  levels: SkillLevels,
  hpRatio: number,
): SkillDefinition {
  let changed = false;
  const skills = { ...definition.skills };
  for (const slot of SKILL_SLOTS) {
    const entry = definition.skills[slot];
    const threshold = (hp: SelfHpCondition) =>
      selfHpThreshold(hp, (ref) => skillValue(character.skills[slot], ref, levels[slot]));
    let slotChanged = false;
    const effects = entry.effects
      .map((e) => {
        const resolved = resolveSelfHp(e, hpRatio, threshold);
        if (resolved !== e) slotChanged = true;
        return resolved;
      })
      .filter((e): e is SkillEffect => e !== null);
    if (!slotChanged) continue;
    changed = true;
    skills[slot] = { ...entry, effects };
  }
  return changed ? { ...definition, skills } : definition;
}

/**
 * 編成の枠ごとの SelfStateLookup（applyCompositionToTeam と同じ決め方。最小構成の検査など、効果を 1 つずつ見る所が使う）。
 * definitions は宝物版を当てた各枠の定義（定義の無い枠は null）
 */
export function selfStateLookupsForTeam(
  definitions: readonly (SkillDefinition | null | undefined)[],
  characters: readonly (CompositionCharacter | null)[],
  enemyElement: Element | null = null,
): SelfStateLookup[] {
  const filtered = definitions.map((d, i) => (d ? filterComposition(d, characters, i, enemyElement) : d));
  const others = otherGrantedStates(filtered);
  return filtered.map((own, i) => selfStateLookupOf(own, others[i]));
}

/**
 * 編成の条件を満たさない効果を外し、編成で決まる対象の枠（fixedTargets）を書いた定義。どの効果も変わらなければ
 * definition をそのまま返す。編成で決まる selfState も決める（others はほかの枠の定義が付けうる状態。
 * 省略はほかの枠が付けない）
 */
export function applyComposition(
  definition: SkillDefinition,
  characters: readonly (CompositionCharacter | null)[],
  selfIndex: number,
  enemyElement: Element | null = null,
  /** 枠ごとの静的な状態（編成の条件を当てた後の定義の静的な付与。定義の無い枠は undefined） */
  states: readonly (readonly NamedStateId[] | undefined)[] = [],
  others: ReadonlySet<NamedStateId> = new Set(),
): SkillDefinition {
  const allowed = filterComposition(definition, characters, selfIndex, enemyElement);
  const lookup = selfStateLookupOf(allowed, others);
  // 編成のどれかの定義が付ける状態（時間で変わる targetState の判定。isHeldTargetState）
  const granted = new Set([...others, ...grantedStatesOf(allowed)]);
  let changed = allowed !== definition;
  const skills = { ...allowed.skills };
  for (const slot of SKILL_SLOTS) {
    const entry = allowed.skills[slot];
    let slotChanged = false;
    const effects = entry.effects
      .map((e) => {
        const resolved = resolveSelfState(e, lookup);
        if (resolved !== e) slotChanged = true;
        return resolved;
      })
      .filter((e): e is SkillEffect => e !== null)
      .map((e) => {
        const held = isHeldTargetState(e, states, granted);
        const fixed = fixedTargetsOf(e, characters, selfIndex, states, held);
        const prev = e as { fixedTargets?: readonly number[]; targetStateHeld?: true };
        if (
          fixed === undefined ||
          !('target' in e) ||
          (sameTargets(fixed, prev.fixedTargets) && (prev.targetStateHeld === true) === held)
        ) {
          return e;
        }
        slotChanged = true;
        // 前の組み立ての印は、この編成で決め直す
        const { targetStateHeld: _, ...rest } = e as SkillEffect & { targetStateHeld?: true };
        return { ...rest, fixedTargets: fixed, ...(held && { targetStateHeld: true as const }) } as SkillEffect;
      });
    if (!slotChanged && effects.length === entry.effects.length) continue;
    changed = true;
    skills[slot] = { ...entry, effects };
  }
  return changed ? { ...allowed, skills } : definition;
}

/** 編成の条件（burstStepMix・squad・withCharacter・enemyElement・row）を満たさない効果を外した定義。どれも満たせばそのまま */
function filterComposition(
  definition: SkillDefinition,
  characters: readonly (CompositionCharacter | null)[],
  selfIndex: number,
  enemyElement: Element | null,
): SkillDefinition {
  let changed = false;
  const skills = { ...definition.skills };
  for (const slot of SKILL_SLOTS) {
    const entry = definition.skills[slot];
    const effects = entry.effects.filter((e) => compositionAllows(e, characters, selfIndex, enemyElement));
    if (effects.length === entry.effects.length) continue;
    changed = true;
    skills[slot] = { ...entry, effects };
  }
  return changed ? { ...definition, skills } : definition;
}

function applyCompositionToSlot(
  slot: TeamSlotInput,
  characters: readonly (CharacterData | null)[],
  selfIndex: number,
  enemyElement: Element | null,
  states: readonly (readonly NamedStateId[] | undefined)[],
  others: ReadonlySet<NamedStateId>,
  hpRatioMoves: boolean,
): TeamSlotInput {
  const definition = slot.skills?.definition;
  if (slot.skills === undefined || !definition) return slot;
  const composed = applyComposition(definition, characters, selfIndex, enemyElement, states, others);
  // 自分の HP の割合の条件は、枠の HP の割合の想定（省略は満タン）で決める。割合が動きうる枠は
  // 決めずに残す（件の一覧が区間の件にする。plan/design-hp-ratio-readers.md 2.1 節）
  const applied = hpRatioMoves
    ? composed
    : applySelfHp(composed, slot.character, slot.skills.levels, slot.hpRatio ?? 1);
  return applied === definition ? slot : { ...slot, skills: { ...slot.skills, definition: applied } };
}

/**
 * 枠ごとの、HP の割合が戦闘中に動きうるか（plan/design-hp-ratio-readers.md 2.1 節）。最大HP のみ▲ の効果
 * （常時・while・timed・状態の中身）の対象になりうる枠と、自分の現在の HP▼（currentHpDown）を持つ枠。対象が自分でない最大HP のみ▲ は、
 * 絞り込みによらずどの枠も動きうるとみる（多めに見ても、動かない枠の区間の件は戦闘の全体になるだけ）。definitions は編成の条件で
 * 外した後の各枠の定義（定義の無い枠は null・undefined）
 */
/** 最大HP のみ▲ の効果（常時・while・timed・状態の中身）か */
export function isMaxHpOnlyEffect(e: SkillEffect): boolean {
  return (
    ((e.kind === 'passive' || e.kind === 'timed') && e.stat === 'maxHpOnly') ||
    (e.kind === 'state' && statContentsOf(e.contents).some((c) => c.stat === 'maxHpOnly'))
  );
}

function hpRatioMovesOf(definitions: readonly (SkillDefinition | null | undefined)[]): boolean[] {
  const moves = definitions.map(() => false);
  definitions.forEach((definition, i) => {
    if (!definition) return;
    for (const slot of SKILL_SLOTS) {
      for (const e of definition.skills[slot].effects) {
        const lowers = isMaxHpOnlyEffect(e);
        if (e.kind === 'currentHpDown' || (lowers && 'target' in e && e.target === 'self')) moves[i] = true;
        else if (lowers) moves.fill(true);
      }
    }
  });
  return moves;
}

/**
 * 枠ごとの静的な状態に、両隣への戦闘の終わりまでの付与（戦闘開始時・戦闘の終わりまで・発火の条件なし・スタックなし。targetAdjacent）
 * が付ける状態を足す（〈状態〉の味方の対象 targetState が読む。plan/design-adjacent-allies.md 2.2 節）。件は時間で変わる付与と
 * 同じに作るので、中身と自分の状態の条件はこれを読まない
 */
function withAdjacentStates(
  states: readonly (readonly NamedStateId[] | undefined)[],
  definitions: readonly (SkillDefinition | null | undefined)[],
  characters: readonly (CompositionCharacter | null)[],
): (readonly NamedStateId[] | undefined)[] {
  const out = states.map((s) => (s === undefined ? undefined : [...s]));
  definitions.forEach((definition, j) => {
    if (!definition) return;
    for (const slot of SKILL_SLOTS) {
      for (const e of definition.skills[slot].effects) {
        if (e.kind !== 'state' || e.targetAdjacent === undefined || !isBattleLongGrant(e)) continue;
        // 外す効果のある状態は戦闘中ずっと付いているとは限らない（staticStatesOf と同じ規則）
        if (removedStatesOf(definition).has(e.state)) continue;
        // 付与の対象と同じ枠（武器種・コード・クラスの絞り込みも。fixedTargetsOf）
        for (const i of fixedTargetsOf(e, characters, j) ?? []) {
          const held = (out[i] ??= []);
          if (!held.includes(e.state)) held.push(e.state);
        }
      }
    }
  });
  return out;
}

/** 定義の解除（removeState）が外す状態 */
function removedStatesOf(definition: SkillDefinition): Set<NamedStateId> {
  const out = new Set<NamedStateId>();
  for (const slot of SKILL_SLOTS)
    for (const e of definition.skills[slot].effects) if (e.kind === 'removeState') out.add(e.state);
  return out;
}

/** 枠ごとの、ほかの枠の定義が付けうる状態（自分の枠を除く全枠の付与の状態） */
function otherGrantedStates(definitions: readonly (SkillDefinition | null | undefined)[]): Set<NamedStateId>[] {
  const granted = definitions.map(grantedStatesOf);
  return definitions.map((_, i) => {
    const out = new Set<NamedStateId>();
    granted.forEach((g, j) => {
      if (j !== i) for (const s of g) out.add(s);
    });
    return out;
  });
}

/**
 * 各枠に applyComposition を当てた新しい入力。どの枠も変わらなければ input をそのまま返す。
 * 宝物版の差し替え（applyTreasureToTeam）の後に通す（宝物版の効果にも条件を書けるように）。
 * 枠の静的な状態は、編成の条件で効果を外した後の定義から集める（applyComposition は 2 回通しても同じ）。
 * 編成で決まる selfState は、ほかの枠の定義が付けうる状態を見て決める
 */
export function applyCompositionToTeam<T extends TeamInput>(input: T): T {
  // 枠の HP の割合の想定を、編成で決まる対象（lowestHpRatio）の並べ方に渡す
  const characters = input.slots.map((slot) =>
    slot === null ? null : slot.hpRatio === undefined ? slot.character : { ...slot.character, hpRatio: slot.hpRatio },
  );
  const enemyElement = input.enemy.element;
  const filtered = input.slots.map((slot, i) => {
    const definition = slot?.skills?.definition;
    return definition ? filterComposition(definition, characters, i, enemyElement) : undefined;
  });
  const states = withAdjacentStates(
    filtered.map((definition) => (definition === undefined ? undefined : staticStatesOf(definition))),
    filtered,
    characters,
  );
  const others = otherGrantedStates(filtered);
  const moves = hpRatioMovesOf(filtered);
  const pin = input.randomTargetSlot;
  const slots = input.slots.map((slot, i) => {
    if (slot === null) return null;
    const composed = applyCompositionToSlot(slot, characters, i, enemyElement, states, others[i]!, moves[i]!);
    return pin === undefined ? composed : pinRandomTargets(composed, pin);
  });
  if (slots.every((slot, i) => slot === input.slots[i])) return input;
  return { ...input, slots };
}

/**
 * 「ランダムな味方 N 機」（timed の targetRandom）の候補（fixedTargets）を、枠 pin（TeamInput.randomTargetSlot）だけに絞る（候補に無ければ空）。
 * 候補が 1 機になるので、解決は値のまま付ける（plan/design-lily.md 2.2 節）。録画の照合だけが使う
 */
function pinRandomTargets(slot: TeamSlotInput, pin: number): TeamSlotInput {
  const definition = slot.skills?.definition;
  if (slot.skills === undefined || !definition) return slot;
  let changed = false;
  const skills = { ...definition.skills };
  for (const key of SKILL_SLOTS) {
    const entry = definition.skills[key];
    if (!entry.effects.some((e) => e.kind === 'timed' && e.targetRandom === true)) continue;
    changed = true;
    const effects = entry.effects.map((e) =>
      e.kind === 'timed' && e.targetRandom === true
        ? { ...e, fixedTargets: (e.fixedTargets ?? []).filter((i) => i === pin) }
        : e,
    );
    skills[key] = { ...entry, effects };
  }
  return changed ? { ...slot, skills: { ...slot.skills, definition: { ...definition, skills } } } : slot;
}
