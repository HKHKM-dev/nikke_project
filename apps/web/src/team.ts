// 編成の状態と reducer。React に依存しない純関数だけを置き、node 環境の vitest でテストする。
import {
  BURST_STEP_KEYS,
  ELEMENTS,
  MAX_SKILL_LEVELS,
  NIKKE_CLASSES,
  TEAM_SIZE,
  TREASURE_PHASE_MAX,
  emptyBuild,
  enemyEventsOf,
  enemyInputOf,
  enemyPresetById,
  enemyLandingsOf,
  parseBuildFieldsJson,
  parseSkillLevelsJson,
  rangeEnemyPreset,
  targetProfileOf,
  weaknessOf,
  type BuildInput,
  type BurstStepKey,
  type CharacterData,
  type CharacterIndexEntry,
  type Element,
  type EnemyInput,
  type EnemyPreset,
  type EnemyPresetMaster,
  type GrowthInput,
  type NikkeClass,
  type RecycleRoomInput,
  type SkillLevels,
  type SlotCondition,
  type EnemyDowntime,
  type WeaponType,
  type TreasurePhase,
} from '@nikke/core';

/** 射撃場の敵（防御力 100・コアあり）。画面では属性だけを選ぶ */
export const SHOOTING_RANGE_ENEMY: EnemyInput = { defence: 100, element: null, hasCore: true };
/**
 * 敵の選び方（plan/design-union-raid.md 10.3 節・plan/design-union-raid-presets.md 4 節）。
 * range = 射撃場の敵（属性だけを選び、的の条件は表から自動）、boss = ボスのプリセット（値は敵のデータ。射撃条件は敵の詳細設定）、
 * custom = 手入力の敵（防御力・属性・コアの有無を入れ、射撃条件は敵の詳細設定）
 */
const ENEMY_KINDS = ['range', 'boss', 'custom'] as const;
export type EnemyKind = (typeof ENEMY_KINDS)[number];
/** 敵の名前（選択欄と、編成ごとの敵）。ボスは、敵のデータが読めていればプリセットの名前を出す（resolveEnemy） */
export const ENEMY_KIND_LABEL: Record<EnemyKind, string> = { range: '射撃場BigArms', boss: 'ボス', custom: 'カスタム' };
/** 選んだボス: プリセットの id と、選んだ時の値（防御力・属性・コアの有無・ニケの Lv の固定）の写し。写しを使う場面は resolveEnemy */
export type EnemyBoss = { id: string; values: EnemyInput; fixedLevel?: number };
/** プリセットを選んだときの EnemyBoss（写しは、そのときのプリセットの値） */
export function enemyBossOf(preset: EnemyPreset): EnemyBoss {
  return { id: preset.id, values: enemyInputOf(preset), ...fixedLevelPart(preset.fixedLevel) };
}
function fixedLevelPart(fixedLevel: number | undefined): Pick<EnemyBoss, 'fixedLevel'> {
  return fixedLevel === undefined ? {} : { fixedLevel };
}
/** ボスにダメージが入らない・減る時間の種類（並びは画面の選択肢の順） */
export const DOWNTIME_KINDS = ['untargetable', 'invulnerable', 'barrier', 'damageReduction'] as const;
export type DowntimeKind = (typeof DOWNTIME_KINDS)[number];
/** 種類の名前（行の選択欄） */
export const DOWNTIME_KIND_LABEL: Record<DowntimeKind, { name: string }> = {
  untargetable: { name: '撃てない' },
  invulnerable: { name: '撃っても入らない' },
  barrier: { name: 'コードバリア' },
  damageReduction: { name: '受けるダメージが減る' },
};
/** ボスにダメージが入らない・減る時間 1 つ。利用者が入れるか、ボスの既定の行（core の型）。計算には敵の出来事として渡す（inputView.ts） */
export type Downtime = EnemyDowntime;
/** 防御率の増加の上限（%）。100% は「撃っても入らない」と同じ */
export const MAX_REDUCTION_PERCENT = 99;
/** 防御率の増加の初めの値（%）。説明文で見た値（plan/game-help/raid-rush-20261231.md） */
const DEFAULT_REDUCTION_PERCENT = 60;
/** 行の種類を替える。コードバリアの通る属性は、初めは敵の弱点（属性なしの敵は灼熱） */
export function withDowntimeKind(d: Downtime, kind: DowntimeKind, enemyElement: Element | null): Downtime {
  const { start, seconds } = d;
  if (kind === 'damageReduction') return { start, seconds, kind, percent: DEFAULT_REDUCTION_PERCENT };
  if (kind !== 'barrier') return { start, seconds, kind };
  return { start, seconds, kind, passes: enemyElement === null ? 'Fire' : weaknessOf(enemyElement) };
}
/** ダメージが入らない・減る時間の行の数の上限 */
export const MAX_DOWNTIMES = 10;
/** 戦闘時間の中の、行の秒数の合計（重なりは 1 回だけ数える） */
export function downtimeSecondsOf(downtimes: readonly Downtime[], durationSeconds: number): number {
  const seconds = downtimes.flatMap((d) => Array.from({ length: d.seconds }, (_, k) => d.start + k));
  return new Set(seconds.filter((s) => s < durationSeconds)).size;
}
/** 敵の属性の既定。灼熱（plan/design-ui-rebuild.md 4 節の 1） */
export const DEFAULT_ENEMY_ELEMENT: Element = 'Fire';

/** スロットの育成値。LV は編成共通のシンクロレベル（TeamState.synchroLevel）を使うので持たない */
export type SlotGrowth = Omit<GrowthInput, 'level'>;
/**
 * スロットの育成入力。リサイクルルームは編成共通のコンソールから取り、その他攻撃加算は 0 で計算するので持たない
 * （inputView.ts）
 */
export type SlotBuild = Omit<BuildInput, 'recycleRoom' | 'extraAttack'>;

export const DEFAULT_SLOT_GROWTH: SlotGrowth = { grade: 3, core: 0 };
/** シンクロレベルの既定 */
export const DEFAULT_SYNCHRO_LEVEL = 200;

export function emptySlotBuild(): SlotBuild {
  const { recycleRoom: _recycleRoom, extraAttack: _extraAttack, ...build } = emptyBuild();
  return build;
}
export const WEAPON_TYPES = ['AR', 'SMG', 'SG', 'SR', 'RL', 'MG'] as const satisfies readonly WeaponType[];
export type WeaponConditions = Partial<Record<WeaponType, SlotCondition>>;
/** 射撃条件の既定値。hitRate は弾丸命中率（射撃場 = 1）。敵の conditions に無い武器種に使う */
export const DEFAULT_SLOT_CONDITION: SlotCondition = {
  coreHitRate: 1,
  distanceBonus: true,
  hitRate: 1,
};
/** スキル Lv の既定値。全部 10 */
export const DEFAULT_SKILL_LEVELS: SkillLevels = MAX_SKILL_LEVELS;
/** 戦闘時間の規定値。レイド・射撃場ともに 180 秒（スペック固定でも変えない） */
export const DEFAULT_DURATION_SECONDS = 180;
/** 戦闘時間の上限。大きな値は計算が終わらず、保存されて開き直しても固まるので、入力でも読み込みでもここで止める */
export const MAX_DURATION_SECONDS = 600;
/** 宝物の段階の既定。0 = 宝物なし（ユーザー指定） */
export const DEFAULT_TREASURE_PHASE: TreasurePhase = 0;
/**
 * HP の割合の想定の既定（plan/design-skill-stage6.md 1.4 節・論点 4）。全員満タン（1）。満タンかどうかで分かれる
 * 効果（「最大の時のみ」）を定義する時に、射撃場の撮影で決め直す
 */
export const DEFAULT_HP_RATIO = 1;

export type SlotState = {
  resourceId: number | null;
  growth: SlotGrowth;
  /** 計算には使わない（射撃条件は敵の conditions）。保存の形を変えないために残す */
  condition: SlotCondition;
  skillLevels: SkillLevels;
  /** 宝物の段階。キャラを選び直すと 0 に戻る。スペック固定でも上書きしない */
  treasurePhase: TreasurePhase;
  /** 育成入力（装備・キューブ・好感度・コレクション）。growth と同じくキャラを変えても残る */
  build: SlotBuild;
  /**
   * HP の割合の想定（現在の HP ÷ 最終最大HP。0 より大きく 1 以下）。被弾の時刻は計算に入れず、戦闘中は一定とみなす。
   * 入力欄は HP の割合の条件を持つ効果のある枠にだけ出す（論点 5）。キャラを選び直すと既定（満タン）に戻る
   */
  hpRatio: number;
  /**
   * バーストしない（スロットの詳細設定）。バーストのチェーンの候補から外す（core の TeamInput.noBurstSlots。
   * inputView.ts）。既定は使う
   */
  noBurst: boolean;
};

/**
 * 段ごとの撃つ順（ニケの鍵の並び。鍵は memberKeys で、同じニケが 1 体だけなら ID。最後まで行ったら初めに戻る。plan/design-burst-order.md 3 節）。段が無い・空の並びはオート。
 * ニケに結び付けるので、枠を並べ替えても変わらない（同じニケどうしを入れ替えたときは、左から何体目かで指す相手が替わる）。いまの編成で使えるかは inputView.ts が決める
 */
export type BurstOrderIds = Partial<Record<BurstStepKey, number[]>>;
/** 1 つの段の撃つ順の長さの上限 */
export const MAX_BURST_ORDER = 30;

export type TeamState = {
  /** 長さ TEAM_SIZE 固定 */
  slots: SlotState[];
  enemyKind: EnemyKind;
  /**
   * 敵の欄の値（防御力・属性・コアの有無）。カスタムの敵ではそのまま計算に使う。射撃場の敵では属性だけを使い、防御力と
   * コアの有無は残しておく（カスタムに戻すと元の値）。ボスを選んでいる間も変えない。計算に使う値は resolveEnemy
   */
  enemy: EnemyInput;
  /** 選んだボス（enemyKind が boss のとき。ほかは null） */
  enemyBoss: EnemyBoss | null;
  /** ボスにダメージが入らない・減る時間（既定は空）。ボスとカスタムの敵で使う。敵を選び直すと消す（時刻はボスごとに違う） */
  downtimes: Downtime[];
  /** 射撃条件（武器種ごと。ボスを選ぶと目安の値が入り、利用者が直せる。無い武器種は既定値）。ボスとカスタムの敵で使う。敵を選び直すと入れ直す */
  conditions: WeaponConditions;
  durationSeconds: number;
  /** ユニオン射撃場スペック固定（編成共通） */
  fixedSpec: boolean;
  /**
   * ON にした敵の出来事のセット（data/enemies.json の eventSets の id）。既定は空（OFF）。
   * 画面は使わず、rangeJump から出来事のセットを決める（inputView.ts）
   */
  enemyEventSets: string[];
  /** コンソール（前哨基地のリサイクルルームの研究 Lv）。編成共通 */
  console: ConsoleInput;
  /** シンクロレベル。編成共通（キャラの上限で収める） */
  synchroLevel: number;
  /**
   * 射撃場 3 分モード（的のジャンプ）を入れるか。既定は ON。詳細設定の欄で切り替え、enemyEventSets の代わりに使う
   * （inputView.ts）
   */
  rangeJump: boolean;
  /**
   * 操作キャラのスロット（0 から。編成ごと）。チャージ武器のフルチャージ倍率がゲージに乗るのは操作キャラだけ（core の TeamInput.controlledSlot）。
   * モダン UI のカードの操作の印をドラッグして別のスロットへ移す。スロットどうしの入れ替えでは動かない（位置に残る）
   */
  controlledSlot: number;
  /** バーストの撃つ順（編成ごと。既定は空 = オート） */
  burstOrder: BurstOrderIds;
  /**
   * 操作キャラのときにフルチャージを保つニケの ID（編成ごと。既定は null = オート。plan/design-manual-operation.md 7.3 節）。
   * いまの操作キャラで使えるかは inputView.ts が決める
   */
  holdCharge: number | null;
};

/** 編成のうち、スロットと操作キャラとバーストの撃つ順とフルチャージを保つニケ（編成ごとに持つ。parties.ts） */
export type TeamSlotsPart = Pick<TeamState, 'slots' | 'controlledSlot' | 'burstOrder' | 'holdCharge'>;
/** 編成のうち、敵の選び方・欄の値・選んだボス・ダメージが入らない・減る時間（ユニオンレイドでは編成ごとに持つ。parties.ts） */
export type TeamEnemyPart = Pick<TeamState, 'enemyKind' | 'enemy' | 'enemyBoss' | 'downtimes' | 'conditions'>;
/** 敵の部分だけを取り出す */
export function enemyPartOf(team: TeamEnemyPart): TeamEnemyPart {
  const { enemyKind, enemy, enemyBoss, downtimes, conditions } = team;
  return { enemyKind, enemy, enemyBoss, downtimes, conditions };
}
/**
 * 計算に使う敵の鍵（plan/design-optimal-party-build-stage4.md 2.3 節）。同じ鍵の敵は、同じ編成に同じ値を出す（敵のデータと、共通の設定が
 * 同じ間）。画面の入力（enemyPartOf）は、選んでいない種類の欄の値を持ったままなので、決めた後の敵（resolveEnemy）から作る
 */
export function enemyKeyOf(team: TeamEnemyPart, master: EnemyPresetMaster | null): string {
  const { kind, values, fixedLevel, preset, downtimes, conditions } = resolveEnemy(team, master);
  const { defence, element, hasCore } = values;
  return JSON.stringify([
    kind,
    defence,
    element,
    hasCore,
    fixedLevel,
    preset?.id ?? null,
    downtimes,
    WEAPON_TYPES.map((t) => conditions[t] ?? null),
  ]);
}
/** 敵の部分を除く（enemyPartOf の残り） */
export function withoutEnemyPart<T extends TeamEnemyPart>(team: T): Omit<T, keyof TeamEnemyPart> {
  const {
    enemyKind: _kind,
    enemy: _enemy,
    enemyBoss: _boss,
    downtimes: _downtimes,
    conditions: _conditions,
    ...rest
  } = team;
  return rest;
}

/** コンソールの企業研究の企業（data/masters/recycleRoom.json の corporation と同じ） */
export const CONSOLE_CORPORATIONS = ['ELYSION', 'MISSILIS', 'TETRA', 'PILGRIM', 'ABNORMAL'] as const;
export type ConsoleCorporation = (typeof CONSOLE_CORPORATIONS)[number];
/** 企業の名前（コンソールの企業研究・ニケ一覧の企業の絞り込み） */
export const CORPORATION_LABEL: Record<ConsoleCorporation, string> = {
  ELYSION: 'エリシオン',
  MISSILIS: 'ミシリス',
  TETRA: 'テトラ',
  PILGRIM: 'ピルグリム',
  ABNORMAL: 'アブノーマル',
};
export const CONSOLE_CLASSES: readonly NikkeClass[] = NIKKE_CLASSES;

/** コンソール: 共通研究・クラス研究・企業研究の Lv */
export type ConsoleInput = {
  personal: number;
  class: Record<NikkeClass, number>;
  corporation: Record<ConsoleCorporation, number>;
};

export function emptyConsole(): ConsoleInput {
  return {
    personal: 0,
    class: Object.fromEntries(CONSOLE_CLASSES.map((c) => [c, 0])) as Record<NikkeClass, number>,
    corporation: Object.fromEntries(CONSOLE_CORPORATIONS.map((c) => [c, 0])) as Record<ConsoleCorporation, number>,
  };
}

/** キャラのクラスと企業から、コンソールのうちそのキャラに効く研究 Lv を枠のリサイクルルームの形にする */
export function recycleRoomFromConsole(
  input: ConsoleInput,
  character: Pick<CharacterData, 'class' | 'corporation'>,
): RecycleRoomInput {
  return {
    personal: input.personal,
    class: input.class[character.class],
    corporation: (input.corporation as Record<string, number>)[character.corporation] ?? 0,
  };
}

/** コンソールどうしが同じか（共通育成の「育成状況の値に戻す」を押せるか） */
export function sameConsole(a: ConsoleInput, b: ConsoleInput): boolean {
  return (
    a.personal === b.personal &&
    CONSOLE_CLASSES.every((c) => a.class[c] === b.class[c]) &&
    CONSOLE_CORPORATIONS.every((c) => a.corporation[c] === b.corporation[c])
  );
}

/** スロットの育成（育成の欄が出す値。育成状況（roster.ts）からスロットへ写す育成もこの形） */
export type SlotGrowthFields = Pick<SlotState, 'growth' | 'build' | 'skillLevels' | 'treasurePhase'>;

/** ニケに付く値（どの編成のどの枠に移っても、ニケが持って移る） */
export type NikkeFields = SlotGrowthFields & Pick<SlotState, 'hpRatio'>;

export function nikkeFieldsOfSlot(s: SlotState): NikkeFields {
  const { growth, skillLevels, build, treasurePhase, hpRatio } = s;
  return { growth, skillLevels, build, treasurePhase, hpRatio };
}

export type TeamAction =
  /** fields: 育成状況（roster.ts）にいるキャラの育成。別のニケに変えたときだけ写す */
  /** allowSame: 同じニケがほかの枠にいても置く（parties.ts の RAID_MODE_DEFS の sameNikke） */
  | { type: 'selectCharacter'; index: number; resourceId: number; fields?: SlotGrowthFields; allowSame?: boolean }
  /**
   * 5 つの枠のニケをまとめて置く（最適編成計算の「入れる」と、探索の入力。plan/design-optimal-party-build-stage1.md 2.1 節）。
   * members: 枠の順のニケ（空きは null）。fields: 育成状況にいるニケの育成（いまの編成にいないニケにだけ写す）
   */
  | { type: 'setMembers'; members: readonly (number | null)[]; fields?: ReadonlyMap<number, SlotGrowthFields> }
  | { type: 'swapSlots'; fromIndex: number; toIndex: number }
  | { type: 'setControlledSlot'; index: number }
  | { type: 'clearSlot'; index: number }
  | { type: 'setGrowth'; index: number; growth: SlotGrowth }
  | { type: 'setCondition'; weaponType: WeaponType; condition: SlotCondition }
  | { type: 'setSkillLevels'; index: number; skillLevels: SkillLevels }
  | { type: 'setTreasurePhase'; index: number; treasurePhase: TreasurePhase }
  | { type: 'setBuild'; index: number; build: SlotBuild }
  | { type: 'setHpRatio'; index: number; hpRatio: number }
  | { type: 'setNoBurst'; index: number; noBurst: boolean }
  /** 段 step の撃つ順（空はオート） */
  | { type: 'setBurstOrder'; step: BurstStepKey; order: number[] }
  | { type: 'setHoldCharge'; resourceId: number | null }
  /** 射撃場かカスタムを選ぶ（ボスは selectBoss） */
  | { type: 'setEnemyKind'; enemyKind: Exclude<EnemyKind, 'boss'> }
  /** ボスを選ぶ。values は選んだ時のプリセットの値（写し） */
  | { type: 'selectBoss'; boss: EnemyBoss; downtimes?: readonly Downtime[]; conditions?: WeaponConditions }
  /** 敵の欄の値を書き換える。ボスを選んでいる間に書き換えると、カスタムの敵に切り替わる */
  | { type: 'setEnemy'; enemy: EnemyInput }
  | { type: 'setDowntimes'; downtimes: Downtime[] }
  | { type: 'setDuration'; durationSeconds: number }
  | { type: 'setFixedSpec'; fixedSpec: boolean }
  | { type: 'setEnemyEventSets'; enemyEventSets: string[] }
  | { type: 'setConsole'; console: ConsoleInput }
  | { type: 'setSynchroLevel'; synchroLevel: number }
  | { type: 'setRangeJump'; rangeJump: boolean }
  | { type: 'replace'; state: TeamState };

/**
 * 育成の欄の変更（スロットの育成の一部。components/GrowthEditor.tsx）を、スロット index の操作にする。全部の項目を渡せば、
 * スロットの育成をまとめて置き換える（「育成状況の値に戻す」）
 */
export function growthFieldsActions(index: number, fields: Partial<SlotGrowthFields>): TeamAction[] {
  const { treasurePhase, growth, build, skillLevels } = fields;
  return [
    ...(treasurePhase === undefined ? [] : [{ type: 'setTreasurePhase' as const, index, treasurePhase }]),
    ...(growth === undefined ? [] : [{ type: 'setGrowth' as const, index, growth }]),
    ...(build === undefined ? [] : [{ type: 'setBuild' as const, index, build }]),
    ...(skillLevels === undefined ? [] : [{ type: 'setSkillLevels' as const, index, skillLevels }]),
  ];
}

/** ニケを外したスロット（育成・スキル・条件は残し、キャラごとの宝物の段階と HP の割合の想定は既定に戻す） */
export function clearedSlot(s: SlotState): SlotState {
  return { ...s, resourceId: null, treasurePhase: DEFAULT_TREASURE_PHASE, hpRatio: DEFAULT_HP_RATIO };
}

/** 別のニケを選んだスロット（宝物の段階と HP の割合の想定はキャラごとのものなので既定に戻し、育成状況の育成があれば写す） */
function reselectedSlot(s: SlotState, resourceId: number, fields: SlotGrowthFields | undefined): SlotState {
  return { ...s, resourceId, treasurePhase: DEFAULT_TREASURE_PHASE, hpRatio: DEFAULT_HP_RATIO, ...fields };
}

/**
 * 5 つの枠に members を置いた編成（setMembers）。ニケに付く値（育成・スキルレベル・育成入力・宝物の段階・HP の割合の想定）は、
 * いまの編成にいるニケがどの枠に置かれても持って移る。枠に付く値（射撃条件の手入力・バーストしない）は枠に残る。
 * いまの編成にいないニケは、その枠で別のニケを選んだときと同じ（reselectedSlot）。空きにする枠は clearedSlot と同じ。
 * 長さが合わない・同じニケが 2 つあるときは、何もしない
 */
function withMembers(
  state: TeamState,
  members: readonly (number | null)[],
  fields: ReadonlyMap<number, SlotGrowthFields> | undefined,
): TeamState {
  if (members.length !== state.slots.length) return state;
  const ids = members.filter((id) => id !== null);
  if (new Set(ids).size !== ids.length) return state;
  const slots = state.slots.map((s, i): SlotState => {
    const id = members[i]!;
    if (id === s.resourceId) return s;
    if (id === null) return clearedSlot(s);
    const from = state.slots.find((o) => o.resourceId === id);
    if (from === undefined) return reselectedSlot(s, id, fields?.get(id));
    return { ...s, resourceId: id, ...nikkeFieldsOfSlot(from) };
  });
  return slots.every((s, i) => s === state.slots[i]) ? state : { ...state, slots };
}

/** memberKeys の、同じニケの 2 体目からに足す数（どのニケの ID よりも大きい） */
const COPY_KEY_STEP = 1_000_000;
/** 枠ごとのニケの鍵（枠の順。空きは null）。ID に、同じニケの n 体目（左から、0 始まり）なら n * COPY_KEY_STEP を足したもの */
export function memberKeys(ids: readonly (number | null)[]): (number | null)[] {
  return ids.map((id, i) =>
    id === null ? null : id + COPY_KEY_STEP * ids.slice(0, i).filter((other) => other === id).length,
  );
}

export function emptySlot(): SlotState {
  return {
    resourceId: null,
    growth: { ...DEFAULT_SLOT_GROWTH },
    condition: { ...DEFAULT_SLOT_CONDITION },
    skillLevels: { ...DEFAULT_SKILL_LEVELS },
    treasurePhase: DEFAULT_TREASURE_PHASE,
    build: emptySlotBuild(),
    hpRatio: DEFAULT_HP_RATIO,
    noBurst: false,
  };
}

/** 操作キャラのスロットの既定（スロット 3） */
export const DEFAULT_CONTROLLED_SLOT = 2;

export function initialTeamState(): TeamState {
  return {
    slots: Array.from({ length: TEAM_SIZE }, emptySlot),
    enemyKind: 'range',
    enemy: { ...SHOOTING_RANGE_ENEMY, element: DEFAULT_ENEMY_ELEMENT },
    enemyBoss: null,
    downtimes: [],
    conditions: {},
    durationSeconds: DEFAULT_DURATION_SECONDS,
    fixedSpec: false,
    enemyEventSets: [],
    console: emptyConsole(),
    synchroLevel: DEFAULT_SYNCHRO_LEVEL,
    rangeJump: true,
    controlledSlot: DEFAULT_CONTROLLED_SLOT,
    burstOrder: {},
    holdCharge: null,
  };
}

export const INITIAL_TEAM_STATE: TeamState = initialTeamState();

/** 敵の詳細設定に射撃条件の欄を出すか。的の条件の表の無い敵（ボス・カスタム）でだけ出し、コアの無い敵ではコア命中率の欄を出さない */
export type ManualConditionFields = { hasCore: boolean } | null;

/**
 * 画面と計算が使う敵。編成の敵の部分（選び方・欄の値・選んだボス）を、敵のデータと照らして決めたもの
 * （plan/design-union-raid-presets.md 3・4 節）
 */
export type ResolvedEnemy = {
  /** 扱い。ボスを選んでいても、敵のデータに無いボスはカスタムの敵として扱う */
  kind: EnemyKind;
  /** ボスとして扱うときの、プリセットの id */
  bossId: string | null;
  name: string;
  /** 計算に使う値（防御力・属性・コアの有無） */
  values: EnemyInput;
  /** 敵の欄に出す値。欄を書き換えるときは、これに書き換えた欄を入れて送る（setEnemy） */
  fields: EnemyInput;
  /** 固定されるニケの Lv（この敵の固定。モードの固定があれば buildInputView がそれに替える。シンクロ LV の代わりに使う）。固定しなければ null */
  fixedLevel: number | null;
  /** 的の条件の表と出来事のセットを引くプリセット（plan/design-union-raid.md 8.3 節）。射撃場の敵は属性から選ぶ。カスタムの敵と、敵のデータの読み込み前は無い */
  preset: EnemyPreset | undefined;
  manualCondition: ManualConditionFields;
  /** 計算に使う、ダメージが入らない・減る時間（射撃場の敵は空） */
  downtimes: readonly Downtime[];
  /** 射撃条件（ボスの目安か利用者が直した値。射撃場の敵は空） */
  conditions: WeaponConditions;
};

/** 敵のデータのうち、選択欄に出すボス（射撃場の敵のほか） */
export function bossPresets(master: EnemyPresetMaster | null): EnemyPreset[] {
  return master === null ? [] : master.enemies.filter((p) => p.content !== 'range');
}

/**
 * 編成の敵を決める。master は、そのモードで使う敵のデータ（parties.ts の enemyMasterForMode。読み込みの前と失敗は null）。
 * - 射撃場: 防御力とコアの有無は決まっていて、欄の値からは属性だけを使う
 * - カスタム: 欄の値
 * - ボス: 敵のデータにあれば、データの値（保存の後にデータを直しても効く）。データの読み込み前は、選んだ時の値の写し。
 *   データに無い id（そのモードに出さないボスも）は、写しの値のカスタムの敵として扱う
 */
export function resolveEnemy(team: TeamEnemyPart, master: EnemyPresetMaster | null): ResolvedEnemy {
  const custom = (values: EnemyInput): ResolvedEnemy => ({
    kind: 'custom',
    bossId: null,
    name: ENEMY_KIND_LABEL.custom,
    values,
    fields: values,
    fixedLevel: null,
    preset: undefined,
    manualCondition: { hasCore: values.hasCore },
    downtimes: team.downtimes,
    conditions: team.conditions,
  });
  switch (team.enemyKind) {
    case 'range':
      return {
        kind: 'range',
        bossId: null,
        name: ENEMY_KIND_LABEL.range,
        values: { ...SHOOTING_RANGE_ENEMY, element: team.enemy.element },
        fields: team.enemy,
        fixedLevel: null,
        preset: master === null ? undefined : rangeEnemyPreset(master.enemies, team.enemy.element),
        manualCondition: null,
        downtimes: [],
        conditions: {},
      };
    case 'custom':
      return custom(team.enemy);
    case 'boss': {
      const boss = team.enemyBoss;
      if (boss === null) return custom(team.enemy);
      const preset = enemyPresetById(bossPresets(master), boss.id);
      if (master !== null && preset === undefined) return custom(boss.values);
      const values = preset === undefined ? boss.values : enemyInputOf(preset);
      return {
        kind: 'boss',
        bossId: boss.id,
        name: preset?.name.ja ?? ENEMY_KIND_LABEL.boss,
        values,
        fields: values,
        fixedLevel: (preset ?? boss).fixedLevel ?? null,
        preset,
        manualCondition: { hasCore: values.hasCore },
        downtimes: team.downtimes,
        conditions: team.conditions,
      };
    }
    default:
      return team.enemyKind satisfies never;
  }
}

/** 画面に出す敵の名前と属性（編成ごとの敵。components/PartyEnemyTag.tsx） */
export type EnemyLabel = { name: string; element: Element | null };
export function enemyLabelOf(enemy: ResolvedEnemy): EnemyLabel {
  return { name: enemy.name, element: enemy.values.element };
}

function updateSlot(state: TeamState, index: number, patch: (slot: SlotState) => SlotState): TeamState {
  const slot = state.slots[index];
  if (slot === undefined) return state;
  const slots = state.slots.slice();
  slots[index] = patch(slot);
  return { ...state, slots };
}

export function teamReducer(state: TeamState, action: TeamAction): TeamState {
  switch (action.type) {
    case 'selectCharacter': {
      // allowSame でなければ、同じニケは 1 枠まで。他の枠にいれば何もしない（UI 側でも選択肢から除外している）
      if (
        action.allowSame !== true &&
        state.slots.some((s, i) => i !== action.index && s.resourceId === action.resourceId)
      )
        return state;
      // 宝物の段階と HP の割合の想定はキャラごとのものなので、別のニケに変えたら既定に戻す
      return updateSlot(state, action.index, (s) =>
        s.resourceId === action.resourceId ? s : reselectedSlot(s, action.resourceId, action.fields),
      );
    }
    case 'setMembers':
      return withMembers(state, action.members, action.fields);
    case 'clearSlot':
      return updateSlot(state, action.index, clearedSlot);
    case 'swapSlots': {
      if (action.fromIndex === action.toIndex) return state;
      if (
        action.fromIndex < 0 ||
        action.fromIndex >= state.slots.length ||
        action.toIndex < 0 ||
        action.toIndex >= state.slots.length
      )
        return state;
      const slots = [...state.slots];
      const tmp = slots[action.fromIndex]!;
      slots[action.fromIndex] = slots[action.toIndex]!;
      slots[action.toIndex] = tmp;
      return { ...state, slots };
    }
    case 'setControlledSlot':
      if (!Number.isInteger(action.index) || action.index < 0 || action.index >= state.slots.length) return state;
      return action.index === state.controlledSlot ? state : { ...state, controlledSlot: action.index };
    case 'setGrowth':
      return updateSlot(state, action.index, (s) => ({ ...s, growth: action.growth }));
    case 'setCondition':
      return { ...state, conditions: { ...state.conditions, [action.weaponType]: action.condition } };
    case 'setSkillLevels':
      return updateSlot(state, action.index, (s) => ({ ...s, skillLevels: action.skillLevels }));
    case 'setTreasurePhase':
      return updateSlot(state, action.index, (s) => ({ ...s, treasurePhase: action.treasurePhase }));
    case 'setBuild':
      return updateSlot(state, action.index, (s) => ({ ...s, build: action.build }));
    case 'setHpRatio':
      return updateSlot(state, action.index, (s) => ({ ...s, hpRatio: action.hpRatio }));
    case 'setNoBurst':
      return updateSlot(state, action.index, (s) => ({ ...s, noBurst: action.noBurst }));
    case 'setBurstOrder':
      return { ...state, burstOrder: { ...state.burstOrder, [action.step]: action.order.slice(0, MAX_BURST_ORDER) } };
    case 'setHoldCharge':
      return { ...state, holdCharge: action.resourceId };
    case 'setEnemyKind':
      return { ...state, enemyKind: action.enemyKind, enemyBoss: null, downtimes: [], conditions: {} };
    case 'selectBoss':
      return {
        ...state,
        enemyKind: 'boss',
        enemyBoss: action.boss,
        downtimes: [...(action.downtimes ?? [])],
        conditions: { ...action.conditions },
      };
    case 'setEnemy':
      return state.enemyKind === 'boss'
        ? { ...state, enemyKind: 'custom', enemy: action.enemy, enemyBoss: null }
        : { ...state, enemy: action.enemy };
    case 'setDowntimes':
      return { ...state, downtimes: action.downtimes };
    case 'setDuration':
      return { ...state, durationSeconds: action.durationSeconds };
    case 'setFixedSpec':
      return { ...state, fixedSpec: action.fixedSpec };
    case 'setEnemyEventSets':
      return { ...state, enemyEventSets: action.enemyEventSets };
    case 'setConsole':
      return { ...state, console: action.console };
    case 'setSynchroLevel':
      return { ...state, synchroLevel: action.synchroLevel };
    case 'setRangeJump':
      return { ...state, rangeJump: action.rangeJump };
    case 'replace':
      return action.state;
  }
}

/**
 * ニケを枠に置く操作（モダン UI のトレイからのドラッグ・クリック。plan/design-modern-ui.md）。同じニケは 1 枠までなので、
 * どこかの枠にいれば何もしない（null）。allowSame（parties.ts の RAID_MODE_DEFS の sameNikke）なら、その枠に同じニケがいるときだけ何もしない。スロットどうしの入れ替えは、スロットのドラッグ（swapSlots）でする
 * （plan/design-ui-rebuild.md 5.2 節）
 */
export function placeCharacterAction(
  state: TeamState,
  resourceId: number,
  index: number,
  allowSame = false,
): TeamAction | null {
  if (allowSame) {
    return state.slots[index]?.resourceId === resourceId
      ? null
      : { type: 'selectCharacter', index, resourceId, allowSame };
  }
  if (state.slots.some((s) => s.resourceId === resourceId)) return null;
  return { type: 'selectCharacter', index, resourceId };
}

/** ON にした出来事のセットのうち、プリセットが持つもの */
function ownEventSets(preset: EnemyPreset, setIds: readonly string[]): string[] {
  return setIds.filter((id) => preset.eventSets.includes(id));
}

/**
 * 計算に渡す敵。ON にした出来事のセットのうち、選んだプリセット（射撃場の敵は core の rangeEnemyPreset。属性なしの
 * 射撃場の的も射撃場のプリセット）が持つものだけを戦闘時間ぶん展開して足す。プリセットなしの敵・プリセットの読み込み前は出来事なし
 */
export function enemyWithEvents(
  enemy: EnemyInput,
  master: EnemyPresetMaster | null,
  preset: EnemyPreset | undefined,
  setIds: readonly string[],
  durationSeconds: number,
): EnemyInput {
  if (master === null || preset === undefined) return enemy;
  const ids = ownEventSets(preset, setIds);
  if (ids.length === 0) return enemy;
  return { ...enemy, events: enemyEventsOf(master, ids, durationSeconds) };
}

/**
 * 計算に渡す敵。出来事（enemyWithEvents）に、選んだプリセットの的の条件の表と着地点の時間割りを足す。表があるのは
 * 射撃場のプリセット（属性なしの射撃場の的も使う）。3 分モードが OFF なら全体を初期位置（中近）にする。プリセットなしの敵と
 * 表が無いプリセットの敵はそのまま（自動の枠も手入力の値で計算し、注記が出る）。条件が手入力の枠には、表を付けても何も変わらない
 */
export function enemyForSim(
  enemy: EnemyInput,
  master: EnemyPresetMaster | null,
  preset: EnemyPreset | undefined,
  setIds: readonly string[],
  durationSeconds: number,
): EnemyInput {
  const withEvents = enemyWithEvents(enemy, master, preset, setIds, durationSeconds);
  if (master === null || preset === undefined) return withEvents;
  const target = targetProfileOf(master, preset);
  if (target === undefined) return withEvents;
  return {
    ...withEvents,
    target,
    landings: enemyLandingsOf(master, ownEventSets(preset, setIds), durationSeconds, target),
  };
}

/** min..max の整数に丸める（数でなければ min）。入力欄の打ちかけの値は intDraft.ts が持つ */
export function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

// ---- 永続化 ----

/**
 * 編成の保存形式の版。版 3 で、画面から消した項目（バースト・操作キャラ・撃たない・スロットごとの LV・リサイクルルーム・
 * その他攻撃加算）を書かなくした。版 1・2 の保存データのそれらは読み捨てる。版 4 で操作キャラ（controlledSlot）を戻した
 * （版 3 までの保存データは既定のスロット 3）。版 5 で敵の選び方（enemyKind）を足し、敵の防御力とコアの有無を読むようにした
 * （版 4 までの保存データは射撃場の敵で、スロットの射撃条件は既定に戻す）。版 6 で、選んだボス（enemyBoss）を足した。
 * 古い保存データのスロットの条件の決め方（conditionMode）は、どの版でも読み捨てる。版のない旧形式は読まない
 */
export const TEAM_FORMAT_VERSION = 6;

export function serializeTeamState(state: TeamState): string {
  return JSON.stringify({ formatVersion: TEAM_FORMAT_VERSION, ...state });
}

/** 読めた版。版のないもの・未知の版・形が合わないものは null。保存した編成の一覧（parties.ts）も同じ版を使う */
function formatVersionOf(raw: Record<string, unknown>): number | null {
  const v = raw.formatVersion;
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= TEAM_FORMAT_VERSION ? v : null;
}

type Json = unknown;

export function isRecord(v: Json): v is Record<string, Json> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function isFinite_(v: Json): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}
function isInt(v: Json, min: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min;
}
function isBool(v: Json): v is boolean {
  return typeof v === 'boolean';
}

/** 版 2 までの保存データの level は読み捨てる */
function parseGrowth(v: Json): SlotGrowth | null {
  if (!isRecord(v) || !isInt(v.grade, 0) || !isInt(v.core, 0)) return null;
  return { grade: v.grade, core: v.core };
}

function parseCondition(v: Json): SlotCondition | null {
  if (!isRecord(v)) return null;
  if (!isFinite_(v.coreHitRate) || v.coreHitRate < 0 || v.coreHitRate > 1) return null;
  if (!isBool(v.distanceBonus)) return null;
  // 古い保存データの fullCharge（フルチャージで撃つか）は読まない。チャージ武器は常にフルチャージで撃つ（plan/design-manual-full-charge.md 2 節）
  const condition: SlotCondition = {
    coreHitRate: v.coreHitRate,
    distanceBonus: v.distanceBonus,
  };
  // 弾丸命中率。古い保存データには無い。欠落は欠落のまま読む（計算では 1 = 射撃場）
  if (v.hitRate !== undefined) {
    if (!isFinite_(v.hitRate) || v.hitRate < 0 || v.hitRate > 1) return null;
    condition.hitRate = v.hitRate;
  }
  return condition;
}

/** 0..3 の整数だけ許す */
function parseTreasurePhase(v: Json): TreasurePhase | null {
  if (!isInt(v, 0) || v > TREASURE_PHASE_MAX) return null;
  return v as TreasurePhase;
}

/** HP の割合の想定。古い保存データには無いので、欠落は既定（満タン）。0 より大きく 1 以下 */
function parseHpRatio(v: Json): number | null {
  if (v === undefined) return DEFAULT_HP_RATIO;
  if (!isFinite_(v) || v <= 0 || v > 1) return null;
  return v;
}

/** 敵の属性（null は属性なし）。形が合わなければ undefined */
export function parseEnemyElement(v: Json): Element | null | undefined {
  if (v === null) return null;
  return (ELEMENTS as readonly Json[]).includes(v) ? (v as Element) : undefined;
}

/** 敵の値（防御力は 0 以上の整数・属性・コアの有無） */
function parseEnemyValues(v: Json): EnemyInput | null {
  if (!isRecord(v)) return null;
  const element = parseEnemyElement(v.element);
  if (element === undefined || !isInt(v.defence, 0) || !isBool(v.hasCore)) return null;
  return { defence: v.defence, element, hasCore: v.hasCore };
}

/** 選んだボス（id は空でない文字列。敵のデータにあるかは見ない。照らし合わせは resolveEnemy） */
function parseEnemyBoss(v: Json): EnemyBoss | null {
  if (!isRecord(v) || typeof v.id !== 'string' || v.id === '') return null;
  const values = parseEnemyValues(v.values);
  const { id, fixedLevel } = v;
  if (values === null || (fixedLevel !== undefined && !isInt(fixedLevel, 1))) return null;
  return { id, values, ...fixedLevelPart(fixedLevel) };
}

/** ダメージが入らない・減る時間。古い保存データには無いので、欠落は空。種類の欄の無い行は「撃てない」 */
function parseDowntimes(v: Json): Downtime[] | null {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > MAX_DOWNTIMES) return null;
  const downtimes: Downtime[] = [];
  for (const d of v as Json[]) {
    if (!isRecord(d) || !isInt(d.start, 0) || !isInt(d.seconds, 1)) return null;
    if (d.start > MAX_DURATION_SECONDS || d.seconds > MAX_DURATION_SECONDS) return null;
    const { start, seconds, kind = 'untargetable' } = d;
    if (kind === 'barrier') {
      const passes = parseEnemyElement(d.passes);
      if (!passes) return null;
      downtimes.push({ start, seconds, kind, passes });
    } else if (kind === 'damageReduction') {
      const { percent } = d;
      if (!isInt(percent, 1) || percent > MAX_REDUCTION_PERCENT) return null;
      downtimes.push({ start, seconds, kind, percent });
    } else if (kind === 'untargetable' || kind === 'invulnerable') downtimes.push({ start, seconds, kind });
    else return null;
  }
  return downtimes;
}

/**
 * 敵の選び方・欄の値・選んだボス・ダメージが入らない・減る時間。版 5 から、選び方と防御力・コアの有無を読む。ボスのときは、選んだボスも要る（版 6 から。
 * 射撃場とカスタムの保存にあるボスは読み捨てる）。版 4 までは属性だけを読み、射撃場の敵にする（画面で選べたのは射撃場の敵だけ）
 */
export function parseEnemyPart(raw: Record<string, Json>, version: number): TeamEnemyPart | null {
  const { enemyKind: kind, enemy: v } = raw;
  if (version < 5) {
    const element = isRecord(v) ? parseEnemyElement(v.element) : undefined;
    if (element === undefined) return null;
    return {
      enemyKind: 'range',
      enemy: { ...SHOOTING_RANGE_ENEMY, element },
      enemyBoss: null,
      downtimes: [],
      conditions: {},
    };
  }
  const enemy = parseEnemyValues(v);
  const downtimes = parseDowntimes(raw.downtimes);
  const conditions = parseConditions(raw.conditions);
  if (enemy === null || downtimes === null || conditions === null || !(ENEMY_KINDS as readonly Json[]).includes(kind))
    return null;
  if (kind !== 'boss') return { enemyKind: kind as EnemyKind, enemy, enemyBoss: null, downtimes, conditions };
  const enemyBoss = parseEnemyBoss(raw.enemyBoss);
  return enemyBoss === null ? null : { enemyKind: 'boss', enemy, enemyBoss, downtimes, conditions };
}

/** 射撃条件の上書き。欄の無い保存（前の版）は空 */
function parseConditions(v: Json | undefined): WeaponConditions | null {
  if (v === undefined) return {};
  if (!isRecord(v)) return null;
  const conditions: WeaponConditions = {};
  for (const type of WEAPON_TYPES) {
    const raw = v[type];
    if (raw === undefined) continue;
    const condition = parseCondition(raw);
    if (condition === null) return null;
    conditions[type] = condition;
  }
  return conditions;
}

export type ReadResult<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * 版つきの JSON（編成・保存した編成の一覧）の前置き: JSON として読め、オブジェクトで、読める版か。読めたら、中身と版を返す。
 * what は理由の文の名前（「編成」「編成の一覧」）
 */
export function readVersionedJson(
  json: string,
  what: string,
): ReadResult<{ fields: Record<string, Json>; version: number }> {
  let raw: Json;
  try {
    raw = JSON.parse(json);
  } catch {
    return { ok: false, error: 'JSON として読めません' };
  }
  if (!isRecord(raw)) return { ok: false, error: `${what}の JSON ではありません` };
  const version = formatVersionOf(raw);
  if (version === null) {
    return { ok: false, error: `この版の${what}は読めません（formatVersion ${String(raw.formatVersion)}）` };
  }
  return { ok: true, value: { fields: raw, version } };
}

/** 編成の中身の形が合わないときの理由（保存した編成の一覧の 1 つの編成にも使う。parties.ts） */
export const TEAM_SHAPE_ERROR = '部隊の JSON の形が合いません（範囲外の値・未知のニケ・同じニケが 2 スロットなど）';

/**
 * 編成の JSON（localStorage・書き出したファイル・貼り付け）を検証して復元する。失敗の理由を返す（取り込み欄に出す）。
 * 未知の formatVersion（新しい版で書き出したもの）・形が合わない・index に存在しないニケ・同じニケが 2 枠（sameNikke なら読む）は失敗
 */
export function readTeamJson(
  json: string,
  index: readonly CharacterIndexEntry[],
  sameNikke = false,
): ReadResult<TeamState> {
  const raw = readVersionedJson(json, '部隊');
  if (!raw.ok) return raw;
  const state = parseTeamFields(raw.value.fields, index, raw.value.version, sameNikke);
  return state === null ? { ok: false, error: TEAM_SHAPE_ERROR } : { ok: true, value: state };
}

function parseTeamFields(
  raw: Record<string, Json>,
  index: readonly CharacterIndexEntry[],
  version: number,
  sameNikke: boolean,
): TeamState | null {
  const slotsPart = parseSlotsPart(raw, index, version, sameNikke);
  if (slotsPart === null) return null;
  const enemy = parseEnemyPart(raw, version);
  if (enemy === null) return null;
  if (!isFinite_(raw.durationSeconds) || raw.durationSeconds < 0) return null;
  if (!isBool(raw.fixedSpec)) return null;
  // 古い保存データには無いので、欠落は空（OFF）
  const eventSets = raw.enemyEventSets;
  if (eventSets !== undefined && !(Array.isArray(eventSets) && eventSets.every((id) => typeof id === 'string'))) {
    return null;
  }

  // 古い保存データには無いので、欠落は全部 0
  const consoleInput = raw.console === undefined ? emptyConsole() : parseConsole(raw.console);
  if (consoleInput === null) return null;
  // 古い保存データには無いので、欠落は既定（LV200）
  if (raw.synchroLevel !== undefined && !isInt(raw.synchroLevel, 1)) return null;
  // 古い保存データには無いので、欠落は既定（ON）
  if (raw.rangeJump !== undefined && !isBool(raw.rangeJump)) return null;

  return {
    ...slotsPart,
    ...enemy,
    durationSeconds: Math.min(raw.durationSeconds, MAX_DURATION_SECONDS),
    fixedSpec: raw.fixedSpec,
    enemyEventSets: eventSets === undefined ? [] : (eventSets as string[]),
    console: consoleInput,
    synchroLevel: raw.synchroLevel === undefined ? DEFAULT_SYNCHRO_LEVEL : raw.synchroLevel,
    rangeJump: raw.rangeJump === undefined ? true : raw.rangeJump,
  };
}

/**
 * スロットと操作キャラ（編成ごとに持つ部分）を、版 version の保存データから読む。保存した編成の一覧（parties.ts）も、編成 1 つを
 * これで読む。形が合わない・index に存在しないニケ・同じニケが 2 スロット（sameNikke なら読む）は null
 */
export function parseSlotsPart(
  raw: Record<string, Json>,
  index: readonly CharacterIndexEntry[],
  version: number,
  sameNikke: boolean,
): TeamSlotsPart | null {
  if (!Array.isArray(raw.slots) || raw.slots.length !== TEAM_SIZE) return null;

  const known = new Set(index.map((e) => e.resourceId));
  const seen = new Set<number>();
  const slots: SlotState[] = [];
  for (const s of raw.slots) {
    if (!isRecord(s)) return null;
    const id = s.resourceId;
    if (id !== null) {
      if (!isInt(id, 0) || !known.has(id) || (!sameNikke && seen.has(id))) return null;
      seen.add(id);
    }
    const growth = parseGrowth(s.growth);
    // 射撃条件は版 5 から読む。版 4 までの値は、形だけ確かめて既定に戻す（欄が画面に無かった間に残っていた古い手入力の値を、
    // カスタムの敵の初めの値にしない。plan/design-union-raid.md 10.3 節）
    const saved = parseCondition(s.condition);
    const condition = saved === null || version >= 5 ? saved : { ...DEFAULT_SLOT_CONDITION };
    // スキル Lv と育成は範囲だけ見る（マスタとの照合は計算時。core の buildJson.ts）。版 2 までの保存データのリサイクルルームと
    // その他攻撃加算は読み捨てる
    const skillLevels = parseSkillLevelsJson(s.skillLevels, 'skillLevels', []);
    const treasurePhase = parseTreasurePhase(s.treasurePhase);
    const build = parseBuildFieldsJson(s.build, 'build', []);
    const hpRatio = parseHpRatio(s.hpRatio);
    // 古い保存データには無いので、欠落は使う
    if (s.noBurst !== undefined && !isBool(s.noBurst)) return null;
    if (
      growth === null ||
      condition === null ||
      skillLevels === null ||
      treasurePhase === null ||
      build === null ||
      hpRatio === null
    ) {
      return null;
    }
    slots.push({
      resourceId: id,
      growth,
      condition,
      skillLevels,
      treasurePhase,
      build,
      hpRatio,
      noBurst: s.noBurst === true,
    });
  }

  // 操作キャラは版 4 から読む（版 1・2 の値は、画面で選べなかった頃のものなので読み捨てる）。欠落は既定
  const controlled = version >= 4 ? raw.controlledSlot : undefined;
  if (controlled !== undefined && !(isInt(controlled, 0) && controlled < TEAM_SIZE)) return null;

  const burstOrder = parseBurstOrder(raw.burstOrder);
  if (burstOrder === null) return null;

  // 古い保存データには無いので、欠落はオート。編成にいないニケの ID も読む（使うかは inputView.ts が決める）
  const holdCharge = raw.holdCharge ?? null;
  if (holdCharge !== null && !isInt(holdCharge, 0)) return null;

  return {
    slots,
    controlledSlot: controlled === undefined ? DEFAULT_CONTROLLED_SLOT : controlled,
    burstOrder,
    holdCharge,
  };
}

/** バーストの撃つ順。古い保存データには無いので、欠落はオート。編成にいないニケの ID も読む（使うかは inputView.ts が決める） */
function parseBurstOrder(v: Json): BurstOrderIds | null {
  if (v === undefined) return {};
  if (!isRecord(v)) return null;
  const burstOrder: BurstOrderIds = {};
  for (const step of BURST_STEP_KEYS) {
    const ids = v[step];
    if (ids === undefined) continue;
    if (!Array.isArray(ids) || ids.length > MAX_BURST_ORDER || !ids.every((id) => isInt(id, 0))) return null;
    burstOrder[step] = ids;
  }
  return burstOrder;
}

/**
 * コンソールの保存データ。クラス・企業の欠けたキーは 0（クラスや企業を足したときに、前の保存データを読めなくして初期値で
 * 上書きしない）。ある値が 0 以上の整数でなければ読まない
 */
function parseConsole(v: Json): ConsoleInput | null {
  if (!isRecord(v) || !isInt(v.personal, 0) || !isRecord(v.class) || !isRecord(v.corporation)) return null;
  const result = emptyConsole();
  result.personal = v.personal;
  for (const c of CONSOLE_CLASSES) {
    const lv = v.class[c];
    if (lv === undefined) continue;
    if (!isInt(lv, 0)) return null;
    result.class[c] = lv;
  }
  for (const c of CONSOLE_CORPORATIONS) {
    const lv = v.corporation[c];
    if (lv === undefined) continue;
    if (!isInt(lv, 0)) return null;
    result.corporation[c] = lv;
  }
  return result;
}
