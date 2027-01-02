// スキル定義の読み込みの検査のうち、状態の付与・解除・取り消し、スタックとカウンタの増減の読み込み。型は ../types/state.ts
import { BUFF_TYPES, buffTypeOfContent } from '../buffType.ts';
import { COUNTER_IDS, counterMax } from '../counters.ts';
import { type NamedStateId, stateMatches } from '../states.ts';
import { dependsOnContext } from '../targets.ts';
import {
  type CancelStateEffect,
  type CounterChangeEffect,
  type EffectTrigger,
  isAppliedTrigger,
  isBuffAppliedTrigger,
  isChargeHeldTrigger,
  isChanceTrigger,
  isCounterFullTrigger,
  isEndedTrigger,
  isEnemyHeldStat,
  isShotCountTrigger,
  isStateCountWindow,
  isStateEndUntil,
  isSelfHpAtMostTrigger,
  isStacksCondition,
  type MaxStacksUpContentItem,
  type SkillCooldownDownContentItem,
  type RemoveDebuffEffect,
  type RemoveStateEffect,
  type StackChangeEffect,
  type AllStackableChangeEffect,
  type StatContentItem,
  type StateContentItem,
  type StateExtendEffect,
  type StateGrantEffect,
} from '../types.ts';
import {
  fail,
  isRecord,
  type Json,
  oneOf,
  parseAssumes,
  parseClaimRefs,
  parseNamedStateId,
  parsePositiveInt,
  parseRef,
  parseTrue,
  rejectUnknownKeys,
} from './common.ts';
import { CONDITION_KEYS_OF, parseCondition, validateUsedBurst } from './condition.ts';
import { type GrantTimedFields, parseTimedEffect, parseTimedFields, rejectTimedOnlyScaling } from './timed.ts';
import { parseTargetClass, parseTargetCount, parseTargetElement, parseTargetWeapon } from './target.ts';
import {
  parseAppliedTrigger,
  parseCounterFullTrigger,
  parseStateStacksTrigger,
  parseEndedTrigger,
  parseSinceTimerTrigger,
  parseTimerDelayFrames,
  parseTrigger,
} from './trigger.ts';

/** 付与に書けない欄（値の欄は中身に書く） */
const STATE_GRANT_VALUE_KEYS = ['stat', 'ref', 'scaling', 'decrease'] as const;

/**
 * 状態の付与（plan/design-named-state.md 5.2・5.3 節）。欄は timed から値の欄を除いたもので、規則も
 * timed と同じ（parseTimedFields）。中身の項目は、付与の欄と合わせた timed として今の timed の規則に通す（stat ごとの規則が
 * 中身にもそのまま効く）。同じ状態のほかの付与との規則（中身は 1 つ・維持とスタックの上限が同じ）は validateStateGrants。
 * 欄のまとまりごとの関数を決まった順に呼ぶ（plan/design-split-long-functions.md 3.1 節）
 */
export function parseStateGrantEffect(v: Record<string, Json>, path: string): StateGrantEffect {
  for (const key of STATE_GRANT_VALUE_KEYS) {
    if (v[key] !== undefined) fail(`${path}.${key}`, `a state grant has no value (write ${key} in contents)`);
  }
  if (v.amplifies !== undefined) fail(`${path}.amplifies`, 'amplifies is not allowed in a state grant');
  rejectUnknownKeys(v, STATE_GRANT_KEYS, path);
  // target: "enemy" は敵に付く状態の付与。敵の件の timed と同じく target: "allies" に読み替えて残りの欄を読む。
  // スタック（maxStacks・maxStacksRef）は書ける（件は味方の状態と同じ stackItems で作る。plan/design-mast.md 2.1 節）
  const onEnemy = v.target === 'enemy';
  if (onEnemy) {
    for (const key of ENEMY_GRANT_FORBIDDEN_KEYS) {
      if (v[key] !== undefined) fail(`${path}.${key}`, 'not allowed in a grant on the enemy (target "enemy")');
    }
    // 条件は自分の状態（selfState。アンチA.T.フィールドの「自分が殲滅態勢状態の時に限り」。plan/design-asuka-wille.md 2.4 節）と
    // 敵の状態（enemyState。予告状の「予告状状態ではないなら」。plan/design-phantom.md 2.1 節）だけ
    if (isRecord(v.condition) && Object.keys(v.condition).some((key) => key !== 'selfState' && key !== 'enemyState'))
      fail(`${path}.condition`, 'a grant on the enemy can only have the conditions selfState and enemyState');
    v = { ...v, target: 'allies' };
  }
  const state = parseNamedStateId(v.state, `${path}.state`, onEnemy ? 'enemy' : 'ally');
  // { applied } は書ける（連鎖させない。同じ定義の中の連鎖は validateAppliedTriggers）。
  // 確率のきっかけも書ける（件はスタック数の分布の期待値の小片。validateChanceGrant。plan/design-tove-base.md 2.1 節）
  const fields = parseTimedFields(v, path, undefined, true);
  // 「〈絞り込み〉の味方 N 機」（allies の N）は timed だけ（使い手がいない。plan/design-kiri.md 2 節）
  if (fields.target === 'allies' && (fields.targetCount !== undefined || fields.targetCountRef !== undefined))
    fail(path, 'targetCount / targetCountRef on "allies" are only allowed in timed without state');
  // 発数の維持のスタックは timed だけ（使い手がいない。plan/design-zwei.md 2.3 節）
  if (fields.durationShots !== undefined || fields.durationShotsRef !== undefined) {
    if (fields.maxStacks !== undefined || fields.maxStacksRef !== undefined)
      fail(path, 'a state grant with a duration in shots cannot stack');
  }
  validateCounterGrant(fields, path, onEnemy);
  validateSelfHpGrant(fields, v, path, onEnemy);
  validateStateEndGrant(fields, v, path, onEnemy);
  validateChanceGrant(fields, v, path, onEnemy);
  validateNoSelfReference(fields, state, path);
  // 最終攻撃力の低い順と、順位の対象の段階の絞り込みは timed だけ（使い手がいない。plan/design-lowest-attack.md 2.1・2.2 節）
  if (fields.target === 'topAttack' && fields.targetBurstStep !== undefined)
    fail(`${path}.targetBurstStep`, 'is only allowed in timed without state, with target "topAttack"');
  if (fields.target === 'lowestAttack') fail(`${path}.target`, 'lowestAttack is only allowed in timed without state');
  const buffType = oneOf(BUFF_TYPES, v.buffType, `${path}.buffType`);
  const effect: StateGrantEffect = { kind: 'timed', state, ...fields, buffType };
  // 「〈stat〉増加効果が適用された時」の付与は自分にだけ（使い手はブレッディの味。plan/design-bready.md 2.1 節）
  if (isBuffAppliedTrigger(fields.trigger) && fields.target !== 'self')
    fail(`${path}.target`, 'a grant on a buff-applied trigger ({ buffApplied }) can only target "self"');
  if (isChargeHeldTrigger(fields.trigger) && (onEnemy || fields.target !== 'self'))
    fail(`${path}.target`, 'a grant on { chargeHeld } can only target "self"');
  if (onEnemy) {
    if (isAppliedTrigger(fields.trigger))
      fail(`${path}.trigger`, 'a grant on the enemy cannot be triggered by { applied }');
    // 中身の有無は定義の単位で見る（validateStateGrants。同じ敵の状態を 2 つのきっかけで付けることがある）
    effect.enemy = true;
  }
  // 解除不可の印（plan/design-skill-stage1.md 1.3 節）
  if (v.undispellable !== undefined) {
    effect.undispellable = parseTrue(v.undispellable, `${path}.undispellable`);
  }
  parseGrantStacks(v, effect, path);
  parseLeadFrames(v, effect, path);
  parseGrantContents(v, effect, onEnemy, path);
  return effect;
}

/** 敵に付く状態の付与（target: "enemy"）に書けない欄 */
const ENEMY_GRANT_FORBIDDEN_KEYS: readonly string[] = [
  'targetWeapon',
  'targetElement',
  'targetClass',
  'targetSquad',
  'targetCharacter',
  'targetState',
  'includeSelf',
  'targetAdjacent',
  'targetBurstStep',
  'targetDefense',
  'excludeSelf',
  'fixedTargets',
  'targetCount',
  'targetCountRef',
  'undispellable',
  'stacksFrom',
  'stackImmutable',
];

/**
 * 循環の禁止: 付与が、自分の付ける状態を見て発火・対象・条件・維持を決めない（plan/design-stage11-modernia.md 11.2 節の 7。条件の
 * selfState も同じ。plan/design-skill-stage1.md 1.1 節）。自分の付ける状態の終わり・窓・維持も見ない
 */
function validateNoSelfReference(fields: GrantTimedFields, state: NamedStateId, path: string): void {
  const t = fields.trigger;
  if (
    (isAppliedTrigger(t) && t.applied === state) ||
    (isEndedTrigger(t) && stateMatches(t.ended, state)) ||
    (isShotCountTrigger(t) && isStateCountWindow(t.during) && stateMatches(t.during.state, state))
  )
    fail(`${path}.trigger`, `a grant of "${state}" cannot be triggered by its own state`);
  // 自分の状態の窓で数える付与の条件は、自分の状態があるか（selfState。スタック数・否定なし）だけ（数える発を条件で選ぶ。
  // sim/effects/holders/sources.ts の stateWindowFires。plan/design-grave.md 2.4 節）
  if (isShotCountTrigger(t) && isStateCountWindow(t.during) && fields.condition !== undefined) {
    const self = fields.condition.selfState;
    if (
      Object.keys(fields.condition).some((key) => key !== 'selfState') ||
      self === undefined ||
      !self.present ||
      isStacksCondition(self)
    )
      fail(
        `${path}.condition`,
        'a grant counted during a state can only have the condition selfState (present, without stacks)',
      );
  }
  const until = fields.durationUntil;
  if (isStateEndUntil(until) && stateMatches(until.stateEnd, state))
    fail(`${path}.durationUntil`, `a grant of "${state}" cannot last until its own state ends`);
  if (fields.targetState !== undefined && stateMatches(fields.targetState, state)) {
    fail(`${path}.targetState`, `a grant of "${state}" cannot look at its own state`);
  }
  // 家族の根を見る条件も、家族の状態の付与には書けない。
  // 「〈状態〉でなければ」（present: false）だけは書ける（plan/design-skill-stage16.md 2.2 節）。付いている間の
  // 再発火を止めるだけで連鎖しない（段 1.5 の selfState は前のフレームまでに付いた件を見るので、同じフレームの自分の付与は見ない）
  if (
    fields.condition?.selfState !== undefined &&
    stateMatches(fields.condition.selfState.state, state) &&
    fields.condition.selfState.present !== false
  ) {
    fail(`${path}.condition.selfState`, `a grant of "${state}" cannot look at its own state`);
  }
}

/** スタックの欄: 数の取り元（stacksFrom）・1 回の発火のスタック数・維持の数え方・増減の無効 */
function parseGrantStacks(v: Record<string, Json>, effect: StateGrantEffect, path: string): void {
  const stacks = effect.maxStacks !== undefined || effect.maxStacksRef !== undefined;
  if (v.stacksFrom !== undefined) effect.stacksFrom = parseStacksFrom(v.stacksFrom, effect, path);
  // 1 回の発火で付けるスタックの数（使用回数。plan/design-skill-stage14.md 2.7 節。論点 6）
  if (v.stacksPerFireRef !== undefined) {
    if (!stacks) fail(`${path}.stacksPerFireRef`, 'stacksPerFireRef needs maxStacks or maxStacksRef');
    if (effect.stacksFrom !== undefined)
      fail(`${path}.stacksPerFireRef`, 'stacksPerFireRef cannot be used with stacksFrom');
    effect.stacksPerFireRef = parseRef(v.stacksPerFireRef, `${path}.stacksPerFireRef`);
  }
  // スタックの維持の数え方（plan/design-mast.md 2.1 節）
  if (v.stackRefresh !== undefined) {
    if (v.stackRefresh !== 'each') fail(`${path}.stackRefresh`, 'expected "each" (omit it for the default)');
    if (!stacks) fail(`${path}.stackRefresh`, 'stackRefresh needs maxStacks or maxStacksRef');
    effect.stackRefresh = 'each';
  }
  // スタック量増減効果無効（同じ定義の stackChange は validateStackChanges が弾く。plan/design-nayuta.md 2.5 節）
  if (v.stackImmutable !== undefined) {
    parseTrue(v.stackImmutable, `${path}.stackImmutable`);
    if (!stacks) fail(`${path}.stackImmutable`, 'stackImmutable needs maxStacks or maxStacksRef');
    effect.stackImmutable = true;
  }
}

/** スタックの数をカウンタの値か、自分の状態のスタック数から取る（stacksFrom） */
function parseStacksFrom(
  from: Json,
  effect: StateGrantEffect,
  path: string,
): NonNullable<StateGrantEffect['stacksFrom']> {
  if (!isRecord(from) || Object.keys(from).length !== 1)
    fail(`${path}.stacksFrom`, 'expected { counter }, { state } or { allies }');
  rejectUnknownKeys(from, ['counter', 'state', 'allies'], `${path}.stacksFrom`);
  if (from.allies !== undefined) {
    const allies = from.allies;
    if (!isRecord(allies)) fail(`${path}.stacksFrom.allies`, 'expected { hpAtLeastRef }');
    rejectUnknownKeys(allies, ['hpAtLeastRef'], `${path}.stacksFrom.allies`);
    return { allies: { hpAtLeastRef: parseRef(allies.hpAtLeastRef, `${path}.stacksFrom.allies.hpAtLeastRef`) } };
  }
  if (from.state !== undefined) {
    const source = parseNamedStateId(from.state, `${path}.stacksFrom.state`, 'ally');
    if (source === effect.state)
      fail(`${path}.stacksFrom.state`, `a grant of "${effect.state}" cannot count its own stacks`);
    if (effect.maxStacks === undefined) fail(`${path}.maxStacks`, 'stacksFrom { state } needs maxStacks');
    return { state: source };
  }
  const counter = oneOf(COUNTER_IDS, from.counter, `${path}.stacksFrom.counter`);
  if (effect.maxStacks === undefined || effect.maxStacks < counterMax(counter)) {
    fail(`${path}.maxStacks`, `stacksFrom needs maxStacks of at least the max of ${counter} (${counterMax(counter)})`);
  }
  return { counter };
}

/** 徹甲炸裂弾の▲の付く時刻（plan/design-explosive-round-lead.md 3 節）: 発の leadFrames 前から始める付与 */
function parseLeadFrames(v: Record<string, Json>, effect: StateGrantEffect, path: string): void {
  if (v.leadFrames === undefined) return;
  const t = effect.trigger;
  if (typeof t !== 'object' || t === null || !('count' in t) || t.count !== 'weaponChangeShot' || isChanceTrigger(t))
    fail(`${path}.leadFrames`, 'leadFrames needs the trigger { count: "weaponChangeShot" }');
  // 1 パス目は発の leadFrames 前のフレームで件を登録する（同 5.3 節）ので、発のフレームで判定するものは書けない
  if (effect.condition !== undefined) fail(`${path}.condition`, 'condition cannot be used with leadFrames');
  if (effect.stacksFrom !== undefined) fail(`${path}.stacksFrom`, 'stacksFrom cannot be used with leadFrames');
  // 対象を発火の文脈（攻撃力の順位・バーストを使った枠・最終防御力の比べ）で決めるものも、文脈の無い登録では誰にも掛からない
  if (dependsOnContext(effect))
    fail(`${path}.target`, `${effect.target} cannot be used with leadFrames (the targets depend on the fire context)`);
  effect.leadFrames = parsePositiveInt(v.leadFrames, `${path}.leadFrames`);
}

/** 中身の項目（contents）と、維持 0 秒の付与の欄 */
function parseGrantContents(v: Record<string, Json>, effect: StateGrantEffect, onEnemy: boolean, path: string): void {
  if (v.contents !== undefined) {
    if (!Array.isArray(v.contents) || v.contents.length === 0) fail(`${path}.contents`, 'expected a non-empty array');
    effect.contents = v.contents.map((item, i) => parseStateContentItem(item, v, `${path}.contents[${i}]`, onEnemy));
  }
  // 維持 0 秒の付与は、名前の付いた即時効果の付いた記録だけを作る（窓は無い。plan/design-skill-stage4.md 1.2 節）
  if (effect.durationSeconds === 0) {
    for (const key of ['contents', 'maxStacks', 'maxStacksRef', 'undispellable']) {
      if (v[key] !== undefined)
        fail(`${path}.${key}`, 'a grant lasting 0 seconds holds nothing (it only records the application)');
    }
  }
}

/**
 * カウンタで続く状態の付与（plan/design-skill-stage19.md 2.1 節。論点 2）。{ counterFull } のきっかけと
 * durationUntil: { counterEmpty } は同じカウンタで組み（片方だけは書けない）、自分にだけ付け、スタックしない（閉じるのは持ち主の件の列ごと）
 */
/**
 * 確率のきっかけの付与（plan/design-tove-base.md 2.1 節）。件は機会ごとのスタック数の分布から作る期待値の小片
 * （sim/effects/chance.ts の chanceStackPieces）で、付いた記録を作らない。秒の維持で、味方に付け、発火の文脈や条件では決めない。見る側は
 * while（スタックの条件の確率）と stacksFrom（スタック数の期待値）だけ（skills/parse/crossChecks.ts の validateChanceStates）
 */
function validateChanceGrant(fields: GrantTimedFields, v: Record<string, Json>, path: string, onEnemy: boolean): void {
  if (!isChanceTrigger(fields.trigger)) return;
  for (const key of [
    'condition',
    'durationShots',
    'durationShotsRef',
    'durationUntil',
    'stacksFrom',
    'stacksPerFireRef',
    'leadFrames',
    'stackRefresh',
    'stackImmutable',
    'delayFrames',
  ]) {
    if (v[key] !== undefined)
      fail(`${path}.${key}`, `a chance trigger cannot be combined with ${key} in a state grant`);
  }
  // v は敵の付与を target: "allies" に読み替えた後なので、読み替える前の印で見る
  if (onEnemy) fail(`${path}.target`, 'a chance trigger cannot grant a state on the enemy');
  if (v.durationSeconds === 0)
    fail(`${path}.durationSeconds`, 'a chance grant needs a duration (it records no application)');
  if (dependsOnContext(fields as StateGrantEffect))
    fail(
      `${path}.target`,
      `${fields.target} cannot be used with a chance trigger (the targets depend on the fire context)`,
    );
}

function validateCounterGrant(fields: GrantTimedFields, path: string, onEnemy: boolean): void {
  const full = isCounterFullTrigger(fields.trigger) ? fields.trigger.counterFull : undefined;
  const until = fields.durationUntil;
  const empty = typeof until === 'object' && 'counterEmpty' in until ? until.counterEmpty : undefined;
  if (full === undefined && empty === undefined) return;
  if (full !== empty)
    fail(
      path,
      `a grant on { counterFull } lasts until the same counter is empty (durationUntil { counterEmpty }), got ${JSON.stringify(fields.trigger)} and ${JSON.stringify(until)}`,
    );
  // fields は敵の付与を target: "allies" に読み替えた後なので、文言は読み替える前の target で出す
  if (fields.target !== 'self') {
    const written = onEnemy ? 'enemy' : fields.target;
    fail(
      `${path}.target`,
      `a grant lasting until a counter is empty is only on "self", got ${JSON.stringify(written)}`,
    );
  }
  if (fields.maxStacks !== undefined || fields.maxStacksRef !== undefined)
    fail(path, 'a grant lasting until a counter is empty cannot stack');
  if (fields.condition !== undefined) fail(`${path}.condition`, 'a grant on { counterFull } cannot have a condition');
}

/**
 * HP の割合で解除される状態の付与（durationUntil: { selfHpAtMostRef }。plan/design-hp-down-interval.md 2.2 節）。閉じるのは
 * 持ち主の件の列ごとなので、自分にだけ付け、スタックしない
 */
function validateSelfHpGrant(fields: GrantTimedFields, v: Record<string, Json>, path: string, onEnemy: boolean): void {
  const until = fields.durationUntil;
  if (!isSelfHpAtMostTrigger(until)) return;
  if (onEnemy || fields.target !== 'self')
    fail(`${path}.target`, 'a grant lasting until the HP drops is only on "self"');
  if (fields.maxStacks !== undefined || fields.maxStacksRef !== undefined)
    fail(path, 'a grant lasting until the HP drops cannot stack');
  // 発火のフレームの HP の割合で付くかを決める（sim/effects/holders.ts の段 1 の付与）ので、条件で段を上げない
  if (fields.condition !== undefined)
    fail(`${path}.condition`, 'a grant lasting until the HP drops cannot have a condition');
  // 発火のフレームの HP の割合を見るのは、件の一覧の段 1 の、戦闘中の発火だけ（戦闘開始時・確率・{ applied }・leadFrames の付与は通らない）
  const t = fields.trigger;
  if (t === 'battleStart' || isChanceTrigger(t) || isAppliedTrigger(t) || v.leadFrames !== undefined)
    fail(
      `${path}.trigger`,
      'a grant lasting until the HP drops cannot be on battleStart, a chance trigger, { applied } or leadFrames',
    );
}

/**
 * ほかの状態の終わりまで続く付与（durationUntil: { stateEnd }。plan/design-grave.md 2.5 節）。閉じるのは持ち主の件の列ごとなので、
 * 自分にだけ付け、スタックしない。見る状態は付与の状態と別（validateOwnStateTriggers が同じ定義の自分への付与を見る）
 */
function validateStateEndGrant(
  fields: GrantTimedFields,
  v: Record<string, Json>,
  path: string,
  onEnemy: boolean,
): void {
  const until = fields.durationUntil;
  if (!isStateEndUntil(until)) return;
  if (onEnemy || fields.target !== 'self')
    fail(`${path}.target`, 'a grant lasting until another state ends is only on "self"');
  if (fields.maxStacks !== undefined || fields.maxStacksRef !== undefined)
    fail(path, 'a grant lasting until another state ends cannot stack');
  // 件の始まりを発火から動かすと、見る状態の終わりの後に始まる件が次の終わりまで続いてしまう
  if (v.delayFrames !== undefined || v.leadFrames !== undefined)
    fail(path, 'a grant lasting until another state ends cannot have delayFrames or leadFrames');
}

/** 付与に書ける欄（timed の欄から値の欄を除き、state・contents を足したもの） */
const STATE_GRANT_KEYS: readonly string[] = [
  'kind',
  'state',
  'contents',
  'buffType',
  'undispellable',
  'trigger',
  'target',
  'targetWeapon',
  'targetElement',
  'targetClass',
  'targetSquad',
  'targetCharacter',
  'targetCount',
  'targetCountRef',
  'excludeSelf',
  'targetState',
  'includeSelf',
  'targetAdjacent',
  'targetBurstStep',
  'durationRef',
  'durationSeconds',
  'durationShots',
  'durationShotsRef',
  'durationUntil',
  'maxStacks',
  'maxStacksRef',
  'stacksFrom',
  'stacksPerFireRef',
  'leadFrames',
  'stackRefresh',
  'stackImmutable',
  'condition',
  'burstStepMix',
  'squad',
  'withCharacter',
  'enemyElement',
  'row',
  'delayFrames',
  'assumes',
  'claims',
];

/**
 * 中身の 1 項目（plan/design-named-state.md 5.3 節）。付与の欄（grant）と合わせた timed を
 * parseTimedEffect に通して、stat ごとの規則を確かめる
 */
function parseStateContentItem(
  item: Json,
  grant: Record<string, Json>,
  path: string,
  onEnemy = false,
): StateContentItem {
  if (!isRecord(item)) fail(path, 'expected an object');
  // 「〈状態〉の最大スタック数 N▲」（plan/design-skill-stage14.md 2.7 節）
  if (item.maxStacksUp !== undefined) return parseMaxStacksUpItem(item, grant, path, onEnemy);
  // 「スキル N クールタイム X%▼」（維持の付いた形。plan/design-arcana-magician.md 2.1 節）
  if (item.skillCooldownDown !== undefined) return parseSkillCooldownDownItem(item, grant, path, onEnemy);
  rejectUnknownKeys(item, ['stat', 'ref', 'value', 'scaling', 'decrease', 'noOverlap', 'claims'], path);
  const timed = parseTimedEffect(contentAsTimed(grant, item), path);
  if (timed.scaling !== 'casterMaxHp') rejectTimedOnlyScaling(timed.scaling, path);
  // 味方の状態の中身に敵の件（受けるダメージ▲）は書けない（plan/design-holder-effects.md 2.8 節）。
  // 敵に付く状態の中身は、敵が持つ stat だけ
  if (onEnemy) {
    if (!isEnemyHeldStat(timed.stat))
      fail(`${path}.stat`, `a state on the enemy holds only enemy-held stats, got ${timed.stat}`);
  } else if (timed.stat === 'damageTaken') {
    fail(`${path}.stat`, 'damageTaken is held by the enemy, not by a state of an ally');
  }
  // ペレットの数の固定は timed にだけ書ける（使い手がいない）。ペレット数▲は中身にも書ける（plan/design-fortune-mate.md 2.3 節）
  if (timed.stat === 'singlePellet') fail(`${path}.stat`, `${timed.stat} is only allowed in timed without state`);
  // 攻撃力の発数の維持は timed にだけ書ける（状態の中身は使い手がいない。plan/design-neve.md 2.1 節）
  if (timed.stat === 'attack' && (timed.durationShots !== undefined || timed.durationShotsRef !== undefined))
    fail(`${path}.stat`, 'a duration in shots is not supported for "attack" in the contents of a state');
  const out: StatContentItem = { stat: timed.stat };
  if (timed.ref !== undefined) out.ref = timed.ref;
  if (timed.value !== undefined) out.value = timed.value;
  if (timed.scaling !== undefined) out.scaling = timed.scaling;
  if (timed.decrease) out.decrease = true;
  if (item.noOverlap !== undefined) {
    out.noOverlap = parseTrue(item.noOverlap, `${path}.noOverlap`);
    if (timed.stat !== 'maxAmmo' || !timed.decrease || timed.scaling === 'flat')
      fail(`${path}.noOverlap`, 'noOverlap is only allowed on a maxAmmo decrease in ratio');
  }
  if (item.claims !== undefined) out.claims = parseClaimRefs(item.claims, `${path}.claims`);
  return out;
}

/**
 * 中身の「スキル N クールタイム X%▼」（plan/design-arcana-magician.md 2.1 節）。slot は持ち主のスロット、percentRef は
 * 付与のあるスロットの説明文の値（%）。味方の状態だけ
 */
function parseSkillCooldownDownItem(
  item: Record<string, Json>,
  grant: Record<string, Json>,
  path: string,
  onEnemy: boolean,
): SkillCooldownDownContentItem {
  rejectUnknownKeys(item, ['skillCooldownDown', 'claims'], path);
  if (onEnemy) fail(`${path}.skillCooldownDown`, 'skillCooldownDown is only allowed in a state of an ally');
  // スタックの数で縮め方が変わるかは確かめていない（1 パス目は付いているかだけを見る）
  if (grant.maxStacks !== undefined || grant.maxStacksRef !== undefined || grant.stacksPerFireRef !== undefined)
    fail(`${path}.skillCooldownDown`, 'skillCooldownDown is not allowed in a stacking grant');
  const down = item.skillCooldownDown;
  if (!isRecord(down)) fail(`${path}.skillCooldownDown`, 'expected { slot, percentRef }');
  rejectUnknownKeys(down, ['slot', 'percentRef'], `${path}.skillCooldownDown`);
  const slot = oneOf(['skill1', 'skill2'] as const, down.slot, `${path}.skillCooldownDown.slot`);
  const out: SkillCooldownDownContentItem = {
    skillCooldownDown: { slot, percentRef: parseRef(down.percentRef, `${path}.skillCooldownDown.percentRef`) },
  };
  if (item.claims !== undefined) out.claims = parseClaimRefs(item.claims, `${path}.claims`);
  return out;
}

/**
 * 中身の「〈状態〉の最大スタック数 N▲」（plan/design-skill-stage14.md 2.7 節。論点 5）。持ち主は付与の対象で、自分にだけ
 * 付く付与に書ける（上限を足す先は持ち主の state の件の列）。state は味方の状態で、付与の状態とは別。同じ定義にその状態をスタックで付ける
 * 付与が要ること（validateMaxStacksUps）は、定義全体で見る
 */
function parseMaxStacksUpItem(
  item: Record<string, Json>,
  grant: Record<string, Json>,
  path: string,
  onEnemy: boolean,
): MaxStacksUpContentItem {
  rejectUnknownKeys(item, ['maxStacksUp', 'claims'], path);
  if (onEnemy || grant.target !== 'self')
    fail(`${path}.maxStacksUp`, 'maxStacksUp is only allowed in a grant on "self"');
  const up = item.maxStacksUp;
  if (!isRecord(up)) fail(`${path}.maxStacksUp`, 'expected { state, amountRef }');
  rejectUnknownKeys(up, ['state', 'amountRef'], `${path}.maxStacksUp`);
  const state = parseNamedStateId(up.state, `${path}.maxStacksUp.state`, 'ally');
  if (state === grant.state) fail(`${path}.maxStacksUp.state`, `a state cannot raise its own max stacks (${state})`);
  const out: MaxStacksUpContentItem = {
    maxStacksUp: { state, amountRef: parseRef(up.amountRef, `${path}.maxStacksUp.amountRef`) },
  };
  if (item.claims !== undefined) out.claims = parseClaimRefs(item.claims, `${path}.claims`);
  return out;
}

/**
 * 付与の欄と中身の項目を合わせた timed（検証用。plan/design-named-state.md 3.2 節）。
 * チャージ時間の固定（fixedChargeTime）の中身は、状態のスタック（使用回数）に
 * よらず 1 回だけ効く（固定の秒は足し合わせない。sim/effects/buffs.ts の applyResolvedEffect。
 * plan/design-skill-stage14.md 2.7 節）ので、付与のスタックの欄を渡さない
 */
export function contentAsTimed(grant: Record<string, Json>, item: Record<string, Json>): Record<string, Json> {
  // 付与の delayFrames（周期の付与の遅れ）は付与の発火の欄なので、中身の規則には渡さない
  const {
    kind: _kind,
    state: _state,
    contents: _contents,
    claims: _claims,
    undispellable: _u,
    delayFrames: _delay,
    stacksPerFireRef: _perFire,
    leadFrames: _lead,
    stackRefresh: _refresh,
    ...fields
  } = grant;
  const { claims: _itemClaims, noOverlap: _noOverlap, ...value } = item;
  // 確率の付与の中身は、スタックの段ごとの期待値の小片になる（段の数は付与が持つ）ので、スタックの欄を中身の規則に渡さない
  if (isRecord(fields.trigger) && isChanceTrigger(fields.trigger as EffectTrigger)) {
    delete fields.maxStacks;
    delete fields.maxStacksRef;
  }
  // カウンタで続く状態（{ counterFull } で付き、0 になるまで）の中身の規則は、戦闘開始時から「持続」の付与と同じ
  // （付くフレームも窓も件の一覧が決める。きっかけ { counterFull } は timed には書けない）
  if (isRecord(fields.durationUntil) && 'counterEmpty' in fields.durationUntil) {
    fields.durationUntil = 'battleEnd';
    fields.trigger = 'battleStart';
  }
  // HP の割合で解除される状態の中身の規則は、閉じる（件の一覧）までは「持続」の付与と同じ
  if (isSelfHpAtMostTrigger(fields.durationUntil)) fields.durationUntil = 'battleEnd';
  // 状態の終わりのきっかけ（{ ended }）・自分の状態の窓で数える回数のきっかけ・ほかの状態の
  // 終わりまでの維持（{ stateEnd }）は件の一覧が決める（timed には書けない）ので、中身の規則は、戦闘開始時か、窓の無い回数のきっかけで付く
  // 「持続」と同じ（plan/design-grave.md 2.1・2.4・2.5 節）
  // 「〈stat〉増加効果が適用された時」（{ buffApplied }。plan/design-bready.md 2.1 節）も同じ
  if (isEndedTrigger(fields.trigger as EffectTrigger) || isBuffAppliedTrigger(fields.trigger))
    fields.trigger = 'battleStart';
  if (isRecord(fields.trigger) && isRecord(fields.trigger.during)) {
    const { during: _during, phase: _phase, ...rest } = fields.trigger;
    fields.trigger = rest;
  }
  if (isStateEndUntil(fields.durationUntil)) fields.durationUntil = 'battleEnd';
  if (value.stat === 'fixedChargeTime') {
    delete fields.maxStacks;
    delete fields.maxStacksRef;
  }
  // クリティカル確率の固定は条件なしの stat。付与の条件は付与が発火の時に見る
  if (value.stat === 'fixedCritRate') delete fields.condition;
  return { ...fields, ...value, kind: 'timed', buffType: buffTypeOfContent(item) };
}

/** カウンタの増減（plan/design-skill-stage10.md 2.3 節）。対象は自分だけ */
export function parseCounterChangeEffect(v: Record<string, Json>, path: string): CounterChangeEffect {
  rejectUnknownKeys(
    v,
    [
      'kind',
      'counter',
      'trigger',
      'target',
      'amount',
      'amountRef',
      'decrease',
      'floor',
      'condition',
      'assumes',
      'claims',
    ],
    path,
  );
  const counter = oneOf(COUNTER_IDS, v.counter, `${path}.counter`);
  let trigger: EffectTrigger;
  const ended = parseEndedTrigger(v.trigger, `${path}.trigger`);
  if (ended !== undefined) {
    trigger = ended;
  } else if (isRecord(v.trigger) && v.trigger.counterFull !== undefined) {
    trigger = parseCounterFullTrigger(v.trigger, `${path}.trigger`)!;
  } else if (isRecord(v.trigger) && v.trigger.stateStacks !== undefined) {
    // 「〈状態〉N スタックごとに」（plan/design-guillotine-ws.md 2.2 節）
    trigger = parseStateStacksTrigger(v.trigger, `${path}.trigger`)!;
  } else if (isRecord(v.trigger) && v.trigger.applied !== undefined) {
    // 「変身後、バッテリー N%▼」（plan/design-skill-stage19.md 2.1 節。論点 3）
    trigger = parseAppliedTrigger(v.trigger, `${path}.trigger`)!;
  } else {
    // 同（論点 2）: 状態の付いた時から数える周期（変身の間 0.2 秒ごとの▼）と、
    // 時間の周期のきっかけ（千束の超感覚の 2 秒ごとの▼。plan/design-skill-stage16.md 2.1 節）。
    // 自分の状態の窓で数える回数（幽霊キャプチャー数。plan/design-elegg-bs.md 2.2 節）
    trigger =
      parseSinceTimerTrigger(v.trigger, `${path}.trigger`) ??
      parseTrigger(v.trigger, `${path}.trigger`, { timer: true, during: 'stateOnly' });
  }
  if (v.target !== 'self') fail(`${path}.target`, `expected "self", got ${JSON.stringify(v.target)}`);
  const effect: CounterChangeEffect = { kind: 'counterChange', counter, trigger, target: 'self' };
  if ((v.amount === undefined) === (v.amountRef === undefined))
    fail(path, 'expected exactly one of amount and amountRef');
  if (v.amount !== undefined) effect.amount = parsePositiveInt(v.amount, `${path}.amount`);
  else effect.amountRef = parseRef(v.amountRef, `${path}.amountRef`);
  if (v.decrease !== undefined) {
    effect.decrease = parseTrue(v.decrease, `${path}.decrease`);
  }
  // 「最低 N を維持」（plan/design-elegg-bs.md 2.3 節）
  if (v.floor !== undefined) {
    if (effect.decrease !== true) fail(`${path}.floor`, 'floor needs decrease');
    effect.floor = parsePositiveInt(v.floor, `${path}.floor`);
  }
  if (v.condition !== undefined) {
    effect.condition = parseCondition(v.condition, `${path}.condition`, CONDITION_KEYS_OF.counterChange, true);
    validateUsedBurst(effect.condition, trigger, `${path}.condition`);
    // 増減の判定（sim/effects/holders/conditions.ts の counterConditionHolds）は状態が付いているかだけを見る。スタック数の条件は使うキャラが無いので拒否する
    if (isStacksCondition(effect.condition.selfState)) {
      fail(`${path}.condition.selfState`, 'a stack count condition is not supported in counterChange (only presence)');
    }
  }
  parseAssumes(v, effect, path);
  return effect;
}

/**
 * スタック量の増加と減少（decrease。plan/design-skill-stage3.md 1.1・1.5 節）。対象は自分だけ。トリガーと条件は解除と
 * 同じ。同じ定義にその状態をスタックで付ける付与が要ること（validateStackChanges）は、定義全体で見る
 */
export function parseStackChangeEffect(v: Record<string, Json>, path: string): StackChangeEffect {
  if (v.allStackable !== undefined) return parseAllStackableChange(v, path);
  rejectUnknownKeys(
    v,
    [
      'kind',
      'state',
      'trigger',
      'target',
      'amount',
      'amountRef',
      'decrease',
      'closesAtZero',
      'existingOnly',
      'condition',
      'assumes',
      'claims',
    ],
    path,
  );
  if (v.target !== 'self' && v.target !== 'enemy') {
    fail(
      `${path}.target`,
      `expected "self" or "enemy" (changing the stacks of an ally is not supported), got ${JSON.stringify(v.target)}`,
    );
  }
  const target = v.target;
  const state = parseNamedStateId(v.state, `${path}.state`, target === 'enemy' ? 'enemy' : 'ally');
  // 敵の持続ダメージのスタック量▲は、フルバーストの中の命中を数える（during）
  const trigger = parseTrigger(v.trigger, `${path}.trigger`, { during: target === 'enemy' });
  const effect: StackChangeEffect = { kind: 'stackChange', state, trigger, target };
  if ((v.amount === undefined) === (v.amountRef === undefined))
    fail(path, 'expected exactly one of amount and amountRef');
  if (v.amount !== undefined) effect.amount = parsePositiveInt(v.amount, `${path}.amount`);
  else effect.amountRef = parseRef(v.amountRef, `${path}.amountRef`);
  // スタック量の減少（plan/design-skill-stage3.md 1.5 節）
  if (v.decrease !== undefined) {
    effect.decrease = parseTrue(v.decrease, `${path}.decrease`);
  }
  // 減少で 0 になったら件を閉じる（使用回数を使い切った時。plan/design-skill-stage14.md 2.7 節。論点 6）
  if (v.closesAtZero !== undefined) {
    parseTrue(v.closesAtZero, `${path}.closesAtZero`);
    if (!effect.decrease || target !== 'self')
      fail(`${path}.closesAtZero`, 'closesAtZero needs decrease on target "self"');
    effect.closesAtZero = true;
  }
  // 付いている時だけ足す（スタック可能バフ効果のスタック量▲。plan/design-diesel.md 8.1 節）
  if (v.existingOnly !== undefined) {
    parseTrue(v.existingOnly, `${path}.existingOnly`);
    if (effect.decrease || target !== 'self')
      fail(`${path}.existingOnly`, 'existingOnly needs an increase on target "self"');
    effect.existingOnly = true;
  }
  if (target === 'enemy') {
    if (effect.decrease) fail(`${path}.decrease`, 'decrease is not allowed with target enemy');
    const condition =
      v.condition === undefined ? undefined : parseCondition(v.condition, `${path}.condition`, ['enemyState']);
    if (condition?.enemyState !== state)
      fail(`${path}.condition`, `target enemy needs the condition { enemyState: "${state}" }`);
    effect.condition = condition;
  } else if (v.condition !== undefined) {
    const condition = parseCondition(v.condition, `${path}.condition`, CONDITION_KEYS_OF.removeState);
    validateUsedBurst(condition, trigger, `${path}.condition`);
    effect.condition = condition;
  }
  parseAssumes(v, effect, path);
  return effect;
}

/**
 * 味方の全部のスタック可能バフへのスタック量▲（plan/design-adjacent-allies.md 2.5 節）。対象は allies（武器種・コード・クラスで
 * 絞れる）か self（自分の枠だけ。絞り込みは書けない。plan/design-diesel.md 9 節）。付いている件にだけ足す（existingOnly は書かない。いつもその読み）。decrease なら、スタック可能デバフのスタック量▼（plan/design-maids.md 9.2 節）。条件は解除と同じ鍵
 */
function parseAllStackableChange(v: Record<string, Json>, path: string): AllStackableChangeEffect {
  rejectUnknownKeys(
    v,
    [
      'kind',
      'allStackable',
      'trigger',
      'target',
      'targetWeapon',
      'targetElement',
      'targetClass',
      'amount',
      'amountRef',
      'decrease',
      'condition',
      'assumes',
      'claims',
    ],
    path,
  );
  parseTrue(v.allStackable, `${path}.allStackable`);
  if (v.target !== 'allies' && v.target !== 'self')
    fail(`${path}.target`, `allStackable must target "allies" or "self", got ${JSON.stringify(v.target)}`);
  const target = v.target;
  const trigger = parseTrigger(v.trigger, `${path}.trigger`);
  const effect: AllStackableChangeEffect = { kind: 'stackChange', allStackable: true, trigger, target };
  const targetWeapon = parseTargetWeapon(v, target, path);
  if (targetWeapon !== undefined) effect.targetWeapon = targetWeapon;
  const targetElement = parseTargetElement(v, target, path);
  if (targetElement !== undefined) effect.targetElement = targetElement;
  const targetClass = parseTargetClass(v, target, path);
  if (targetClass !== undefined) effect.targetClass = targetClass;
  if ((v.amount === undefined) === (v.amountRef === undefined))
    fail(path, 'expected exactly one of amount and amountRef');
  if (v.amount !== undefined) effect.amount = parsePositiveInt(v.amount, `${path}.amount`);
  else effect.amountRef = parseRef(v.amountRef, `${path}.amountRef`);
  if (v.decrease !== undefined) effect.decrease = parseTrue(v.decrease, `${path}.decrease`);
  if (v.condition !== undefined) {
    const condition = parseCondition(v.condition, `${path}.condition`, CONDITION_KEYS_OF.removeState);
    validateUsedBurst(condition, trigger, `${path}.condition`);
    effect.condition = condition;
  }
  parseAssumes(v, effect, path);
  return effect;
}

/**
 * 解除（plan/design-skill-stage1.md 1.2 節）。対象は自分・味方全体（plan/design-k.md 2.1 節）・敵（plan/design-phantom.md 2.3 節）。トリガーの確率のきっかけ・時間の周期の
 * きっかけは書けない（使い手の時に足す）。{ applied } は対象が敵でない時だけで、条件は selfState だけ（plan/design-shiratsuru-proof-clear.md 2.1 節）。
 * 条件は、自分がその状態なら（selfState）のように、外す状態を見てもよい（閉じるのは f + 1 で、f の判定には付いている）
 */
export function parseRemoveStateEffect(v: Record<string, Json>, path: string): RemoveStateEffect {
  rejectUnknownKeys(v, ['kind', 'state', 'trigger', 'target', 'condition', 'assumes', 'claims'], path);
  const target = oneOf(['self', 'allies', 'enemy'] as const, v.target, `${path}.target`);
  // 敵の状態の解除（plan/design-phantom.md 2.3 節）
  const state = parseNamedStateId(v.state, `${path}.state`, target === 'enemy' ? 'enemy' : 'ally');
  // 自分の状態の窓で数える回数も（憑依のキャプチャーで憑依を外す。plan/design-elegg-bs.md 2.2 節）。フルスタックの消費も
  // （予告状の解除。plan/design-phantom.md 2.3 節）
  const applied = parseAppliedTrigger(v.trigger, `${path}.trigger`);
  if (applied !== undefined && target === 'enemy')
    fail(`${path}.target`, 'a removal on an applied trigger ({ applied }) can only target "self" or "allies"');
  const trigger =
    applied ?? parseTrigger(v.trigger, `${path}.trigger`, { reloadEnd: true, during: 'stateOnly', fullStack: true });
  const effect: RemoveStateEffect = { kind: 'removeState', state, trigger, target };
  if (v.condition !== undefined && applied !== undefined) {
    // { applied } の発火は付いた記録から読むので、条件は自分の状態だけ（付与の { applied } と同じ。sim/effects/holders/fire.ts の dispatchApplied）
    effect.condition = parseCondition(v.condition, `${path}.condition`, CONDITION_KEYS_OF.selfStateOnly);
  } else if (v.condition !== undefined) {
    // 「フルバースト状態でなければ」（inFullBurst: false）も書ける
    // （「通常攻撃をした時、フルバースト状態でなければ、フルアクティブ解除」。plan/design-skill-stage14.md 2.7 節）
    const condition = parseCondition(v.condition, `${path}.condition`, CONDITION_KEYS_OF.removeState, true);
    validateUsedBurst(condition, trigger, `${path}.condition`);
    effect.condition = condition;
  }
  parseAssumes(v, effect, path);
  return effect;
}

/**
 * デバフ解除（plan/design-debuff-removal.md 2.2 節）。target は allies か debuffedRandom（pick が要る）。delayFrames は時間の周期の
 * きっかけにだけ書ける
 */
export function parseRemoveDebuffEffect(v: Record<string, Json>, path: string): RemoveDebuffEffect {
  rejectUnknownKeys(
    v,
    [
      'kind',
      'trigger',
      'target',
      'count',
      'targetCount',
      'targetCountRef',
      'delayFrames',
      'immunity',
      'durationRef',
      'assumes',
      'claims',
    ],
    path,
  );
  const trigger = parseTrigger(v.trigger, `${path}.trigger`, { timer: true, partialChargeShot: true });
  const target = oneOf(['allies', 'debuffedRandom'] as const, v.target, `${path}.target`);
  const effect: RemoveDebuffEffect = {
    kind: 'removeDebuff',
    trigger,
    target,
    count: parsePositiveInt(v.count, `${path}.count`),
    ...parseTargetCount(v, target, path),
  };
  // デバフ効果免疫（plan/design-ade.md 9 節）は味方全体だけ
  if (v.immunity !== undefined) {
    if (v.immunity !== true) fail(`${path}.immunity`, 'must be true');
    if (target !== 'allies') fail(`${path}.immunity`, 'is only allowed with target allies');
    effect.immunity = true;
  }
  if (v.durationRef !== undefined) {
    if (effect.immunity !== true) fail(`${path}.durationRef`, 'is only allowed with immunity');
    effect.durationRef = parseRef(v.durationRef, `${path}.durationRef`);
  }
  const delayFrames = parseTimerDelayFrames(v.delayFrames, trigger, `${path}.delayFrames`);
  if (delayFrames !== undefined) effect.delayFrames = delayFrames;
  parseAssumes(v, effect, path);
  return effect;
}

/**
 * 消去（plan/design-skill-stage13.md 2.5 節）。敵の状態（同じ定義の dot の state か、敵にスタックで付ける付与の状態。
 * plan/design-asuka-wille.md 2.3 節）で、対象は敵。解除不可の件も閉じる。「〈状態〉が終了した時」（{ ended }）も書ける
 */
export function parseCancelStateEffect(v: Record<string, Json>, path: string): CancelStateEffect {
  rejectUnknownKeys(v, ['kind', 'state', 'trigger', 'target', 'condition', 'delayFrames', 'assumes', 'claims'], path);
  // self は自分の状態の消去（解除と同じ書き方。解除不可の件も閉じる。plan/design-mint-prika.md 2.1 節）
  // delayFrames は burstUse のきっかけだけ（バーストの遅れたヒットの後に消す。plan/design-bready-santa-stollen.md 2.2 節）
  if (v.target === 'self') {
    const { delayFrames, ...own } = v;
    const { kind: _, ...rest } = parseRemoveStateEffect({ ...own, kind: 'removeState' }, path);
    const effect: CancelStateEffect = { ...rest, kind: 'cancelState', target: 'self' };
    if (delayFrames !== undefined) {
      if (effect.trigger !== 'burstUse')
        fail(`${path}.delayFrames`, 'delayFrames of a cancel on self needs the trigger burstUse');
      effect.delayFrames = parsePositiveInt(delayFrames, `${path}.delayFrames`);
    }
    return effect;
  }
  if (v.condition !== undefined) fail(`${path}.condition`, 'a cancel on the enemy cannot have a condition');
  if (v.target !== 'enemy') fail(`${path}.target`, `expected "enemy" or "self", got ${JSON.stringify(v.target)}`);
  const state = parseNamedStateId(v.state, `${path}.state`, 'enemy');
  const trigger = parseEndedTrigger(v.trigger, `${path}.trigger`) ?? parseTrigger(v.trigger, `${path}.trigger`);
  const effect: CancelStateEffect = { kind: 'cancelState', state, trigger, target: 'enemy' };
  // 「〈状態〉が終了した時」から消すまでの遅れ（殲滅のヒットの後に消す。plan/design-asuka-wille.md 2.3 節）
  if (v.delayFrames !== undefined) {
    if (!isEndedTrigger(trigger)) fail(`${path}.delayFrames`, 'delayFrames of a cancel needs the trigger { ended }');
    effect.delayFrames = parsePositiveInt(v.delayFrames, `${path}.delayFrames`);
  }
  parseAssumes(v, effect, path);
  return effect;
}

/**
 * 状態の維持の延長（plan/design-mint-prika.md 2.5 節）。対象は自分か味方全体。きっかけは { applied } も書ける。条件は
 * 自分の状態だけ
 */
export function parseStateExtendEffect(v: Record<string, Json>, path: string): StateExtendEffect {
  rejectUnknownKeys(v, ['kind', 'state', 'trigger', 'target', 'secondsRef', 'condition', 'assumes', 'claims'], path);
  const state = parseNamedStateId(v.state, `${path}.state`, 'ally');
  const trigger = parseAppliedTrigger(v.trigger, `${path}.trigger`) ?? parseTrigger(v.trigger, `${path}.trigger`);
  if (isAppliedTrigger(trigger) && trigger.applied === state)
    fail(`${path}.trigger`, `an extension of "${state}" cannot be triggered by its own state`);
  const target = oneOf(['self', 'allies'] as const, v.target, `${path}.target`);
  const effect: StateExtendEffect = {
    kind: 'stateExtend',
    state,
    trigger,
    target,
    secondsRef: parseRef(v.secondsRef, `${path}.secondsRef`),
  };
  if (v.condition !== undefined)
    effect.condition = parseCondition(v.condition, `${path}.condition`, CONDITION_KEYS_OF.selfStateOnly);
  parseAssumes(v, effect, path);
  return effect;
}
