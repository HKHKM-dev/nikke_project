// 画面の編成（TeamState）から、計算の入力（TeamInput）と、画面に出す実効値（育成値・育成入力・スキル LV・宝物の段階）を作る。
// 計算と画面の実効値はどちらもこの結果だけを読み、保存している編成（TeamState）は入力欄と dispatch だけが読む。
//
// 画面に欄の無い入力は、ここで既定値にする（未対応の一覧の「画面に無い入力の既定」に出す。components/NotesSummary.tsx）。
// - スロット: 想定 HP（欄の無いスロットは満タン）・その他攻撃加算（0）。リサイクルルームは編成共通のコンソールから取り、
//   LV は編成共通のシンクロレベル（Lv を固定するボスかモードでは、その Lv）。好感度はキャラごとの上限に収める
// - 編成: バースト（回す。使わないスロットはスロットの詳細設定の noBurst）・撃つ順（既定はオート。撃つ順の欄 components/BurstOrderButton.tsx）・フルチャージを保つ操作（既定はオート。components/OperationButton.tsx）・操作キャラ（既定はスロット 3。クラシックは表の下の「操作キャラ」、モダン UI は操作の印のドラッグで変える）。
// 敵と射撃条件（plan/design-union-raid.md 10.3 節。未対応の一覧の「敵と射撃条件」に出す）:
// - 射撃場の敵は、属性からプリセットを選んで的の条件の表を付け、ジャンプ移動（rangeJump）が ON ならそのプリセットの出来事のセットを
//   入れる（保存データの enemyEventSets は使わない）。射撃条件は自動（表から。スロットの condition は使わない）
// - ボスとカスタムの敵は、表を付けず、出来事は利用者が入れた、ダメージが入らない・減る時間（downtimes）だけ。射撃条件は、敵の conditions の武器種ごとの値（ボスの目安か利用者が直した値。無ければ既定値）
import {
  BURST_STEP_KEYS,
  EMPTY_BUILD,
  MAX_SKILL_LEVELS,
  affectionRankMax,
  applyTreasure,
  buildOverridesOf,
  burstStepInTeam,
  chargeHeldOf,
  computeFixedSpecAttack,
  computeFixedSpecDefence,
  computeFixedSpecHp,
  fixedSpecBuild,
  fixedSpecGrowth,
  growthLimits,
  hpRatioReadersOf,
  isEmptyBuild,
  resolveBuildEffects,
  type BuildEffectNote,
  type BuildInput,
  type BuildMasters,
  type BurstStepKey,
  type CharacterData,
  type EnemyEvent,
  type EnemyInput,
  type EnemyPresetMaster,
  type GrowthInput,
  type SkillLevels,
  type TeamInput,
  type TeamSlotInput,
  type ModelNote,
  type TreasurePhase,
} from '@nikke/core';
import type { ScreenSlotResult, Shown } from './compute.ts';
import {
  DEFAULT_HP_RATIO,
  DEFAULT_SLOT_CONDITION,
  clampInt,
  enemyForSim,
  memberKeys,
  resolveEnemy,
  type Downtime,
  type ResolvedEnemy,
  recycleRoomFromConsole,
  type SlotState,
  type TeamState,
} from './team.ts';
import { toSlotSkills, type SlotSkillsStatus } from './useSkillDefinitions.ts';

/** スロットの実効値と計算の入力 */
export type InputSlot = {
  /** 選んだキャラ（未選択・読み込み中・読み込めないときは undefined） */
  character: CharacterData | undefined;
  /** 育成値（スペック固定はプリセット、ほかはシンクロレベルか敵が固定する Lv を入れてキャラの上限に収めたもの） */
  growth: GrowthInput;
  /** 育成入力（スペック固定はプリセット。キャラが無いときは保存している値） */
  build: BuildInput;
  skillLevels: SkillLevels;
  treasurePhase: TreasurePhase;
  /**
   * 想定 HP の欄を出すか。自分の HP の割合の条件を持つ効果があるスロットと、「HP の割合が最も低い味方」を対象にする効果が
   * 編成にあるときのキャラのいるスロット（plan/design-skill-stage6.md 論点 5）。欄の無いスロットは満タンで計算する
   */
  usesHpRatio: boolean;
  /** スキル定義の状態（未選択は null） */
  skillsStatus: SlotSkillsStatus | null;
  /** この計算の前提と、実戦と違いうる点に出す育成の注記（未対応だけ。スペック固定では空） */
  buildNotes: BuildEffectNote[];
  /** 計算の入力。キャラかスキル定義が揃っていないスロットは null（合計から除外） */
  input: TeamSlotInput | null;
};

/** 撃つ順に並べるニケ。key は撃つ順の鍵（team.ts の memberKeys）、name は画面に出す名前（同じニケがほかの枠にもいれば、スロットの番号を添える） */
export type BurstCandidate = { key: number; slot: number; name: string };

/** 撃つ順の欄の 1 つの段 */
export type BurstOrderView = {
  step: BurstStepKey;
  /** その段で撃てるニケ（枠の順） */
  candidates: BurstCandidate[];
  /** 計算に使っている撃つ順（空はオート） */
  order: BurstCandidate[];
  /** 指定はあるが、撃てないニケ（編成にいない・段が違う・バーストしない）が入っているので、使っていない */
  unused: boolean;
};

/** フルチャージを保つ操作（plan/design-manual-operation.md 7.3 節） */
export type HoldChargeView = {
  /** 操作キャラが、フルチャージを保つと起きる効果を持つニケならそのニケ（ほかは null） */
  nikke: { resourceId: number; name: string } | null;
  /** 計算に使っている */
  on: boolean;
  /** 指定はあるが、そのニケが操作キャラでないので使っていない */
  unused: boolean;
};

export type InputView = {
  slots: InputSlot[];
  /** 撃てるニケが 2 人以上いる段の、バーストの撃つ順 */
  burstOrder: BurstOrderView[];
  holdCharge: HoldChargeView;
  /** 編成の敵を、敵のデータと照らして決めたもの（team.ts の resolveEnemy）。敵の欄・未対応の一覧・射撃条件の欄が読む */
  enemy: ResolvedEnemy;
  input: TeamInput;
};

export type InputDeps = {
  characters: ReadonlyMap<number, CharacterData>;
  /** スロットごとのスキル定義の状態（未選択は null） */
  skillsStatuses: readonly (SlotSkillsStatus | null)[];
  masters: BuildMasters | null;
  /** そのモードで使う敵のデータ（parties.ts の enemyMasterForMode。読み込みの前は null） */
  enemyMaster: EnemyPresetMaster | null;
  /** モードが固定するニケの Lv（parties.ts の RAID_MODE_DEFS の fixedLevel。固定しなければ null）。敵の固定より優先する */
  modeLevel: number | null;
};

type StatOverrides = Pick<TeamSlotInput, 'attackOverride' | 'hpOverride' | 'defenceOverride' | 'buildEffects'>;

/** 育成値をキャラの上限に収める（Lv はキャラごとの上限、限界突破・コア強化はレアリティの上限） */
export function clampGrowth(character: CharacterData, growth: GrowthInput): GrowthInput {
  const limits = growthLimits(character);
  return {
    level: clampInt(growth.level, 1, limits.levelMax),
    grade: clampInt(growth.grade, 0, limits.gradeMax),
    core: clampInt(growth.core, 0, limits.coreMax),
  };
}

/** 宝物の段階。宝物のないキャラは 0（保存データが古い・データ更新で宝物が消えた場合に備える）。スペック固定でも所持状況のまま */
function effectiveTreasurePhase(slot: SlotState, character: CharacterData): TreasurePhase {
  return character.treasure === null ? 0 : slot.treasurePhase;
}

function slotBuild(team: TeamState, slot: SlotState, character: CharacterData): BuildInput {
  if (team.fixedSpec) return fixedSpecBuild(character);
  return {
    ...slot.build,
    affectionRank: Math.min(slot.build.affectionRank, affectionRankMax(character)),
    recycleRoom: recycleRoomFromConsole(team.console, character),
    extraAttack: EMPTY_BUILD.extraAttack,
  };
}

/** 宝物版に差し替えた後のスキル定義が、枠の HP の割合の想定を読むか（スキル定義が読めていなければ読まない） */
function hpRatioReaders(slot: InputSlot): ReturnType<typeof hpRatioReadersOf> {
  const status = slot.skillsStatus;
  const definition =
    slot.character !== undefined && status?.kind === 'ready'
      ? applyTreasure(slot.character, status.definition, slot.treasurePhase).definition
      : null;
  return definition === null ? { self: false, lowestHpRatioTarget: false } : hpRatioReadersOf(definition);
}

/**
 * 育成入力から、攻撃力・HP・防御力と効果層（計算の上書き）と、未対応の育成の注記を作る。効果を解決できないときは
 * どちらも空。上書きは、育成が空・攻撃力などを計算できないときは空（注記は残す）
 */
function buildLayer(
  character: CharacterData,
  growth: GrowthInput,
  build: BuildInput,
  treasurePhase: TreasurePhase,
  masters: BuildMasters,
): { overrides: StatOverrides; notes: BuildEffectNote[] } {
  let resolved: ReturnType<typeof resolveBuildEffects>;
  try {
    resolved = resolveBuildEffects(character, build, masters, { treasurePhase });
  } catch {
    return { overrides: {}, notes: [] };
  }
  const notes = resolved.notes.filter((n) => n.level === 'unsupported');
  if (isEmptyBuild(build) && treasurePhase === 0) return { overrides: {}, notes };
  try {
    return {
      overrides: buildOverridesOf(character, growth, build, masters, { treasurePhase }, resolved).overrides,
      notes,
    };
  } catch {
    return { overrides: {}, notes };
  }
}

function fixedSpecOverrides(character: CharacterData): StatOverrides {
  return {
    attackOverride: computeFixedSpecAttack(character).attack,
    hpOverride: computeFixedSpecHp(character),
    defenceOverride: computeFixedSpecDefence(character),
  };
}

/** 敵が射撃条件の欄を出す（ボス・カスタム）なら、その欄の値で計算する。ボスかモードがニケの Lv を固定するなら、シンクロレベルの代わりにその Lv を使う */
function inputSlot(
  team: TeamState,
  slot: SlotState,
  index: number,
  deps: InputDeps,
  { manualCondition, fixedLevel, conditions }: ResolvedEnemy,
): InputSlot {
  const character = slot.resourceId === null ? undefined : deps.characters.get(slot.resourceId);
  const skillLevels = team.fixedSpec ? MAX_SKILL_LEVELS : slot.skillLevels;
  const skillsStatus = deps.skillsStatuses[index] ?? null;
  const synchroGrowth = { ...slot.growth, level: fixedLevel ?? team.synchroLevel };
  if (character === undefined) {
    return {
      character,
      growth: synchroGrowth,
      build: { ...EMPTY_BUILD, ...slot.build },
      skillLevels,
      treasurePhase: 0,
      usesHpRatio: false,
      skillsStatus,
      buildNotes: [],
      input: null,
    };
  }

  const treasurePhase = effectiveTreasurePhase(slot, character);
  const build = slotBuild(team, slot, character);
  const growth = team.fixedSpec ? fixedSpecGrowth(character) : clampGrowth(character, synchroGrowth);
  const { masters } = deps;
  const layer =
    team.fixedSpec || masters === null
      ? { overrides: {}, notes: [] }
      : buildLayer(character, growth, build, treasurePhase, masters);
  const skills = skillsStatus ? toSlotSkills(skillsStatus, skillLevels, treasurePhase) : undefined;
  return {
    character,
    growth,
    build,
    skillLevels,
    treasurePhase,
    usesHpRatio: false,
    skillsStatus,
    buildNotes: layer.notes,
    input: skills
      ? {
          character,
          growth,
          conditionMode: manualCondition !== null ? 'manual' : 'auto',
          condition: conditions[character.weaponType] ?? DEFAULT_SLOT_CONDITION,
          hpRatio: DEFAULT_HP_RATIO,
          ...(team.fixedSpec ? fixedSpecOverrides(character) : layer.overrides),
          skills,
        }
      : null,
  };
}

/** 想定 HP の欄を出すスロットを決め、欄のあるスロットだけ保存している想定を計算に入れる */
function withHpRatios(team: TeamState, slots: InputSlot[]): InputSlot[] {
  const readers = slots.map(hpRatioReaders);
  const lowestTargeted = readers.some((r) => r.lowestHpRatioTarget);
  return slots.map((slot, i) => {
    const usesHpRatio = slot.character !== undefined && (lowestTargeted || readers[i]!.self);
    if (!usesHpRatio) return slot;
    const hpRatio = team.slots[i]!.hpRatio;
    return { ...slot, usesHpRatio, input: slot.input && { ...slot.input, hpRatio } };
  });
}

/** 敵に、利用者が入れたダメージが入らない・減る時間を出来事として足す（戦闘時間より後の行は使わない。無ければ受け取ったまま） */
function withDowntimes(enemy: EnemyInput, downtimes: readonly Downtime[], durationSeconds: number): EnemyInput {
  const events = downtimes
    .filter((d) => d.start < durationSeconds)
    .map(({ start, seconds, ...d }): EnemyEvent => {
      const span = { start, end: start + seconds };
      return d.kind === 'untargetable' ? { ...d, ...span, blocksSkills: true } : { ...d, ...span };
    });
  return events.length === 0 ? enemy : { ...enemy, events: [...(enemy.events ?? []), ...events] };
}

/** 撃てるニケが 2 人以上いる段と、指定を使えなくなった段の撃つ順。段は計算と同じ決め方（編成の条件で変わる段の後） */
function burstOrderViews(team: TeamState, slots: readonly InputSlot[]): BurstOrderView[] {
  const characters = slots.map((s) => s.input?.character ?? null);
  const steps = slots.map((s, i) =>
    s.input === null || team.slots[i]!.noBurst
      ? null
      : burstStepInTeam(s.input.character, s.input.skills?.definition ?? null, characters, i),
  );
  const ids = team.slots.map((s) => s.resourceId);
  const keys = memberKeys(ids);
  return BURST_STEP_KEYS.flatMap((step) => {
    const candidates = characters.flatMap((c, slot): BurstCandidate[] => {
      if (c === null || (steps[slot] !== step && steps[slot] !== 'AllStep')) return [];
      const repeated = ids.indexOf(c.resourceId) !== ids.lastIndexOf(c.resourceId);
      return [{ key: keys[slot]!, slot, name: repeated ? `${c.name.ja}（スロット ${slot + 1}）` : c.name.ja }];
    });
    const wanted = team.burstOrder[step] ?? [];
    const order = wanted.flatMap((key) => candidates.find((c) => c.key === key) ?? []);
    const unused = order.length < wanted.length;
    if (candidates.length < 2 && !unused) return [];
    return [{ step, candidates, order: unused ? [] : order, unused }];
  });
}

function holdChargeView(team: TeamState, slots: readonly InputSlot[]): HoldChargeView {
  const input = slots[team.controlledSlot]?.input;
  const definition = input?.skills?.definition;
  const nikke =
    input && definition && chargeHeldOf(definition) !== undefined
      ? { resourceId: input.character.resourceId, name: input.character.name.ja }
      : null;
  const on = nikke !== null && team.holdCharge === nikke.resourceId;
  // スキル定義の読み込みの前は、使っていないと知らせない
  const unused = team.holdCharge !== null && team.slots[team.controlledSlot]?.resourceId !== team.holdCharge;
  return { nikke, on, unused };
}

function hasSameNikke(team: TeamState): boolean {
  const ids = team.slots.flatMap((s) => s.resourceId ?? []);
  return new Set(ids).size < ids.length;
}

export function buildInputView(team: TeamState, deps: InputDeps): InputView {
  const resolved = resolveEnemy(team, deps.enemyMaster);
  const enemy = { ...resolved, fixedLevel: deps.modeLevel ?? resolved.fixedLevel };
  const slots = withHpRatios(
    team,
    team.slots.map((slot, i) => inputSlot(team, slot, i, deps, enemy)),
  );
  const { preset, values } = enemy;
  const eventSets = team.rangeJump ? (preset?.eventSets ?? []) : [];
  const noBurstSlots = team.slots.flatMap((s, i) => (s.noBurst && s.resourceId !== null ? [i] : []));
  const burstOrder = burstOrderViews(team, slots);
  const holdCharge = holdChargeView(team, slots);
  const ordered = burstOrder.filter((v) => v.order.length > 0);
  return {
    slots,
    burstOrder,
    holdCharge,
    enemy,
    input: {
      slots: slots.map((s) => s.input),
      enemy: withDowntimes(
        enemyForSim(values, deps.enemyMaster, preset, eventSets, team.durationSeconds),
        enemy.downtimes,
        team.durationSeconds,
      ),
      durationSeconds: team.durationSeconds,
      burst: true,
      ...(noBurstSlots.length === 0 ? {} : { noBurstSlots }),
      ...(ordered.length === 0
        ? {}
        : { burstOrder: Object.fromEntries(ordered.map((v) => [v.step, v.order.map((c) => c.slot)])) }),
      ...(hasSameNikke(team) ? { allowSameCharacter: true } : {}),
      controlledSlot: team.controlledSlot,
      ...(holdCharge.on ? { holdCharge: true } : {}),
    },
  };
}

/** スロットの欄に出す計算の結果。stale は、いまの入力の結果ではない（計算中。印を付けて出す） */
export type SlotResultView = { result: ScreenSlotResult; stale: boolean };

/**
 * いまの画面（view）のスロット index に出す計算の結果。結果の元でそのスロットにいたキャラが、いまのキャラと違うときは
 * 出さない（編成やキャラを替えた直後の計算中に、前のキャラの結果を出さないため）
 */
export function slotResultFor(shown: Shown<InputView> | null, view: InputView, index: number): SlotResultView | null {
  if (shown === null || !shown.computed.ok) return null;
  const result = shown.computed.result.slots[index] ?? null;
  if (result === null || result.resourceId !== view.slots[index]?.character?.resourceId) return null;
  return { result, stale: shown.source !== view };
}

/** 未対応の一覧（components/NotesSummary.tsx）の 1 枠の材料 */
export type NotesSummarySlot = {
  index: number;
  character: CharacterData;
  skills: SlotSkillsStatus;
  treasurePhase: TreasurePhase;
  /** 計算のモデルの注記（複数銃口・射撃の刻みの較正など）。計算前なら空 */
  modelNotes: readonly ModelNote[];
  /** 育成の効果層で計算に入らないもの（未対応だけ。ダメージに無関係なものは出さない） */
  buildNotes: readonly BuildEffectNote[];
};

/** 未対応の一覧の材料（NotesSummary）。育成の注記は buildInputView が未対応だけにしたもの（スペック固定では効果層が空） */
export function notesSummarySlots(
  view: InputView,
  slotResults: readonly (SlotResultView | null)[],
): (NotesSummarySlot | null)[] {
  return view.slots.map((slot, i) =>
    slot.character === undefined
      ? null
      : {
          index: i,
          character: slot.character,
          skills: slot.skillsStatus ?? { kind: 'loading' },
          treasurePhase: slot.treasurePhase,
          modelNotes: slotResults[i]?.result.notes ?? [],
          buildNotes: slot.buildNotes,
        },
  );
}
