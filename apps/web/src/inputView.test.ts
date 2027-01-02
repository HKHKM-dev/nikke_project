import {
  MASTER_FILES,
  masterDataPath,
  MAX_SKILL_LEVELS,
  computeCombatAttack,
  computeCombatStat,
  computeFixedSpecAttack,
  FIXED_SPEC_LEVEL,
  fixedSpecBuild,
  parseEnemyPresets,
  parseSkillDefinition,
  resolveBuildEffects,
  type BuildMasters,
  type CharacterData,
} from '@nikke/core';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { withBoss, withCharacters, withCustomEnemy } from './__tests__/team.ts';
import { enemyMasterForMode } from './parties.ts';
import { buildInputView, slotResultFor, type InputDeps, type InputView } from './inputView.ts';
import type { ScreenResult, Shown } from './compute.ts';
import {
  DEFAULT_CONTROLLED_SLOT,
  DEFAULT_SLOT_CONDITION,
  SHOOTING_RANGE_ENEMY,
  emptyConsole,
  initialTeamState,
  teamReducer,
  type SlotBuild,
  type TeamState,
  type SlotState,
} from './team.ts';
import type { SlotSkillsStatus } from './useSkillDefinitions.ts';

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T;
}
const character = (id: number) => readJson<CharacterData>(`../../../packages/core/data/characters/${id}.json`);

// ラピ（ELYSION・Attacker・宝物なし）、クラウン（PILGRIM・Defender・OVERSPEC）、ラプラス（宝物あり）。
// ドレイク（宝物と、宝物版の定義あり）。
// 想定 HP: ノワール（自分の HP の割合の条件）、マスト（HP の割合の窓のきっかけ）、I-DOLL・オーシャン（HP の割合が最も低い味方を回復）
const LAPI = 10;
const CROWN = 330;
const LAPLACE = 100;
const NOIR = 271;
const MAST = 350;
const OCEAN = 305;
const DRAKE = 101;
// レッドフード（全段階）、ラピ：レッドフード（III。編成の条件で I に替わる）
const RED_HOOD = 470;
const RAPI_RED_HOOD = 16;
const MILK_BB = 143;
const characters = new Map(
  [LAPI, CROWN, LAPLACE, NOIR, MAST, OCEAN, DRAKE, RED_HOOD, RAPI_RED_HOOD, MILK_BB].map((id) => [id, character(id)]),
);
const definitionOf = (id: number) =>
  parseSkillDefinition(readJson<unknown>(`../../../packages/core/data/skills/${id}.json`));
const ready = (id: number): SlotSkillsStatus => ({ kind: 'ready', definition: definitionOf(id) });
const enemyMaster = parseEnemyPresets(readJson<unknown>('../../../packages/core/data/enemies.json'));

function deps(over: Partial<InputDeps> = {}): InputDeps {
  return {
    characters,
    skillsStatuses: [0, 1, 2, 3, 4].map(() => ({ kind: 'undefined' as const })),
    masters: null,
    enemyMaster: null,
    modeLevel: null,
    ...over,
  };
}

/** 枠の射撃条件は画面から変えられないので、保存の値はテストで直接置く */
const withSlotCondition = (team: TeamState, index: number, condition: SlotState['condition']): TeamState => ({
  ...team,
  slots: team.slots.map((slot, i) => (i === index ? { ...slot, condition } : slot)),
});

describe('buildInputView: inputs removed from the screen', () => {
  it('uses the defaults for the shooting condition, the HP ratio and the extra attack, and leaves the saved values', () => {
    let s = withCharacters([LAPI]);
    s = withSlotCondition(s, 0, { coreHitRate: 0.3, distanceBonus: false, hitRate: 0.5 });
    s = teamReducer(s, { type: 'setHpRatio', index: 0, hpRatio: 0.4 });
    s = teamReducer(s, { type: 'setBuild', index: 0, build: { ...s.slots[0]!.build, affectionRank: 20 } });

    const slot = buildInputView(s, deps()).slots[0]!;
    expect(slot.build.extraAttack).toBe(0);
    expect(slot.build.affectionRank).toBe(20);
    expect(slot.usesHpRatio).toBe(false);
    expect(slot.input).toMatchObject({ conditionMode: 'auto', condition: DEFAULT_SLOT_CONDITION, hpRatio: 1 });
    // 保存している値は消さない
    expect(s.slots[0]!.condition).toEqual({ coreHitRate: 0.3, distanceBonus: false, hitRate: 0.5 });
  });

  it('takes the recycle room from the console by class and corporation, and caps the affection rank per character', () => {
    let s = withCharacters([LAPI, CROWN]);
    const consoleInput = emptyConsole();
    consoleInput.personal = 5;
    consoleInput.class.Attacker = 7;
    consoleInput.class.Defender = 1;
    consoleInput.corporation.ELYSION = 2;
    consoleInput.corporation.PILGRIM = 9;
    s = teamReducer(s, { type: 'setConsole', console: consoleInput });
    for (const i of [0, 1]) {
      s = teamReducer(s, { type: 'setBuild', index: i, build: { ...s.slots[i]!.build, affectionRank: 40 } });
    }
    const [lapi, crown] = buildInputView(s, deps()).slots;
    expect(lapi!.build.recycleRoom).toEqual({ personal: 5, class: 7, corporation: 2 });
    expect(crown!.build.recycleRoom).toEqual({ personal: 5, class: 1, corporation: 9 });
    expect(lapi!.build.affectionRank).toBe(30);
    expect(crown!.build.affectionRank).toBe(40);
  });

  it('puts the synchro level into every slot growth', () => {
    let s = withCharacters([LAPI, CROWN]);
    s = teamReducer(s, { type: 'setGrowth', index: 1, growth: { grade: 3, core: 2 } });
    s = teamReducer(s, { type: 'setSynchroLevel', synchroLevel: 160 });
    const view = buildInputView(s, deps());
    expect(view.slots[1]!.growth).toEqual({ level: 160, grade: 3, core: 2 });
    expect(view.slots[0]!.growth.level).toBe(160);
    expect(view.slots[1]!.input?.growth).toEqual({ level: 160, grade: 3, core: 2 });
  });

  it('uses the fixed-spec presets and Lv10 skills, keeping the treasure phase', () => {
    let s = withCharacters([LAPLACE]);
    s = teamReducer(s, { type: 'setSkillLevels', index: 0, skillLevels: { skill1: 3, skill2: 3, burst: 3 } });
    s = teamReducer(s, { type: 'setTreasurePhase', index: 0, treasurePhase: 2 });
    s = teamReducer(s, { type: 'setFixedSpec', fixedSpec: true });
    const slot = buildInputView(s, deps()).slots[0]!;
    expect(slot.skillLevels).toEqual(MAX_SKILL_LEVELS);
    expect(slot.build).toEqual(fixedSpecBuild(characters.get(LAPLACE)!));
    expect(slot.treasurePhase).toBe(2);
    expect(slot.input?.attackOverride).toBeGreaterThan(0);
    expect(s.slots[0]!.skillLevels).toEqual({ skill1: 3, skill2: 3, burst: 3 });
  });

  it('uses phase 0 for characters without a treasure', () => {
    const s = teamReducer(withCharacters([LAPI]), { type: 'setTreasurePhase', index: 0, treasurePhase: 2 });
    expect(buildInputView(s, deps()).slots[0]!.treasurePhase).toBe(0);
  });

  it('leaves out slots whose character or skill status is not loaded', () => {
    const s = withCharacters([LAPI, 999]);
    const view = buildInputView(s, deps({ skillsStatuses: [null, null, null, null, null] }));
    expect(view.slots[0]!.character?.resourceId).toBe(LAPI);
    expect(view.slots[0]!.input).toBeNull();
    expect(view.slots[1]!.character).toBeUndefined();
    expect(view.slots[1]!.input).toBeNull();
    expect(view.input.slots).toEqual([null, null, null, null, null]);
  });
});

describe('buildInputView: slot advanced settings', () => {
  it('uses the assumed HP only in slots that have an HP-ratio condition, and full HP elsewhere', () => {
    let s = withCharacters([LAPI, NOIR, MAST]);
    for (const i of [0, 1, 2]) s = teamReducer(s, { type: 'setHpRatio', index: i, hpRatio: 0.5 });
    const statuses = [ready(LAPI), ready(NOIR), ready(MAST), null, null];
    const view = buildInputView(s, deps({ skillsStatuses: statuses }));
    expect(view.slots.map((x) => x.usesHpRatio)).toEqual([false, true, true, false, false]);
    expect(view.input.slots.map((x) => x?.hpRatio)).toEqual([1, 0.5, 0.5, undefined, undefined]);
    // スキル定義を読む前は欄を出さない
    expect(buildInputView(s, deps()).slots[1]!.usesHpRatio).toBe(false);
  });

  it('shows the assumed HP in every occupied slot when someone heals the ally with the lowest HP ratio', () => {
    const s = withCharacters([LAPI, OCEAN]);
    const view = buildInputView(s, deps({ skillsStatuses: [ready(LAPI), ready(OCEAN), null, null, null] }));
    expect(view.slots.map((x) => x.usesHpRatio)).toEqual([true, true, false, false, false]);
  });

  // 宝物版に差し替えた後の定義で決める（ドレイクの定義の S1 を、ノワールの S1 の自分の HP の割合の条件と入れ替えて見る。
  // ドレイクの宝物は段階 1 で S1 が替わる）
  it('decides the assumed HP from the definition after the treasure version replaces the skills', () => {
    const noirSkill1 = definitionOf(NOIR).skills.skill1;
    const base = definitionOf(DRAKE);
    const view = (treasurePhase: 0 | 1, definition: typeof base) => {
      let s = teamReducer(withCharacters([DRAKE]), { type: 'setTreasurePhase', index: 0, treasurePhase });
      s = teamReducer(s, { type: 'setHpRatio', index: 0, hpRatio: 0.5 });
      const v = buildInputView(s, deps({ skillsStatuses: [{ kind: 'ready', definition }, null, null, null, null] }));
      return [v.slots[0]!.usesHpRatio, v.input.slots[0]?.hpRatio];
    };
    expect(view(0, base)).toEqual([false, 1]);
    expect(view(1, base)).toEqual([false, 1]);
    // 宝物版の S1 だけが読む
    const treasureReads = { ...base, treasureSkills: { ...base.treasureSkills, skill1: noirSkill1 } };
    expect(view(0, treasureReads)).toEqual([false, 1]);
    expect(view(1, treasureReads)).toEqual([true, 0.5]);
    // 基礎の S1 だけが読む（宝物版に替わると読まない）
    const baseReads = { ...base, skills: { ...base.skills, skill1: noirSkill1 } };
    expect(view(0, baseReads)).toEqual([true, 0.5]);
    expect(view(1, baseReads)).toEqual([false, 1]);
  });

  it('lists only the occupied no-burst slots, and leaves the list out when there are none', () => {
    let s = withCharacters([LAPI, CROWN]);
    expect(buildInputView(s, deps()).input.noBurstSlots).toBeUndefined();
    s = teamReducer(s, { type: 'setNoBurst', index: 1, noBurst: true });
    s = teamReducer(s, { type: 'setNoBurst', index: 4, noBurst: true });
    expect(buildInputView(s, deps()).input.noBurstSlots).toEqual([1]);
  });
});

describe('buildInputView: team settings', () => {
  it('uses the shooting-range enemy with the saved element, always bursts, and controls slot 3', () => {
    let s = teamReducer(initialTeamState(), {
      type: 'setEnemy',
      enemy: { defence: 140, element: 'Wind', hasCore: false },
    });
    s = teamReducer(s, { type: 'setDuration', durationSeconds: 60 });
    const { input } = buildInputView(s, deps());
    expect(input.enemy).toEqual({ ...SHOOTING_RANGE_ENEMY, element: 'Wind' });
    expect(input.durationSeconds).toBe(60);
    expect(input.burst).toBe(true);
    expect(input.controlledSlot).toBe(DEFAULT_CONTROLLED_SLOT);
    // 操作の印を移したら、計算の操作キャラも移る
    const moved = teamReducer(s, { type: 'setControlledSlot', index: 0 });
    expect(buildInputView(moved, deps()).input.controlledSlot).toBe(0);
  });

  it('passes the custom enemy as entered, without the target table or the jumps, and with the manual slot conditions', () => {
    let s = withCustomEnemy(withCharacters([LAPI]), { defence: 11607, element: 'Wind', hasCore: false });
    const condition = { coreHitRate: 0.3, distanceBonus: false, hitRate: 0.5 };
    const weaponType = deps().characters.get(LAPI)!.weaponType;
    s = teamReducer(s, { type: 'setCondition', weaponType, condition });
    expect(s.rangeJump).toBe(true);

    const { input } = buildInputView(s, deps({ enemyMaster }));
    expect(input.enemy).toEqual({ defence: 11607, element: 'Wind', hasCore: false });
    expect(input.slots[0]).toMatchObject({ conditionMode: 'manual', condition });

    // 射撃場の敵に戻すと、表とジャンプが付き、条件は自動（手入力の値は残る）
    const back = teamReducer(s, { type: 'setEnemyKind', enemyKind: 'range' });
    const range = buildInputView(back, deps({ enemyMaster })).input;
    expect(range.enemy).toMatchObject({ ...SHOOTING_RANGE_ENEMY, element: 'Wind' });
    expect(range.enemy.target).toBeDefined();
    expect(range.enemy.events?.length).toBeGreaterThan(0);
    expect(range.slots[0]).toMatchObject({ conditionMode: 'auto', condition: DEFAULT_SLOT_CONDITION });
    // 敵を選び直したので、直した条件は消える
    expect(back.conditions).toEqual({});
  });

  it('passes a boss with the values of the enemy data, without a target table or jumps, and with the manual slot conditions', () => {
    const condition = { coreHitRate: 0.1, distanceBonus: false, hitRate: 1 };
    let s = withBoss(withCharacters([LAPI]), enemyMaster, 'union-hard-modernia');
    s = teamReducer(s, { type: 'setCondition', weaponType: deps().characters.get(LAPI)!.weaponType, condition });
    const view = buildInputView(s, deps({ enemyMaster }));
    expect(view.input.enemy).toEqual({ defence: 12181, element: 'Wind', hasCore: true });
    expect(view.input.slots[0]).toMatchObject({ conditionMode: 'manual', condition });
    expect(view.enemy).toMatchObject({ kind: 'boss', name: 'モダニア' });

    // 写しがデータと違っても、データの値で計算する。敵のデータの読み込み前は写し
    const stale = {
      ...s,
      enemyBoss: { id: 'union-hard-modernia', values: { defence: 1, element: null, hasCore: false } },
    };
    expect(buildInputView(stale, deps({ enemyMaster })).input.enemy).toEqual(view.input.enemy);
    expect(buildInputView(stale, deps()).input.enemy).toEqual({ defence: 1, element: null, hasCore: false });
    // そのモードに出さないボスは、写しの値のカスタムの敵
    const soloMaster = enemyMasterForMode(enemyMaster, 'solo');
    expect(buildInputView(stale, deps({ enemyMaster: soloMaster })).enemy).toMatchObject({
      kind: 'custom',
      values: { defence: 1, element: null, hasCore: false },
    });
  });

  it('uses the fixed level of a solo raid boss instead of the synchro level, which stays as it is', () => {
    const levelOf = (team: TeamState, master: typeof enemyMaster | null = enemyMaster) =>
      buildInputView(team, deps({ enemyMaster: master })).input.slots[0]!.growth.level;
    for (const synchroLevel of [200, 600]) {
      const own = teamReducer(withCharacters([LAPI]), { type: 'setSynchroLevel', synchroLevel });
      const s = withBoss(own, enemyMaster, 'solo-challenge-goddess-of-victory');
      expect(levelOf(s)).toBe(400);
      expect(levelOf(s, null)).toBe(400);
      expect(s.synchroLevel).toBe(synchroLevel);
      expect(levelOf(teamReducer(s, { type: 'setEnemyKind', enemyKind: 'range' }))).toBe(synchroLevel);
      expect(levelOf(withBoss(s, enemyMaster, 'union-hard-sinister'))).toBe(synchroLevel);
      // スペック固定が優先
      const fixed = teamReducer(s, { type: 'setFixedSpec', fixedSpec: true });
      expect(levelOf(fixed)).toBe(levelOf(teamReducer(own, { type: 'setFixedSpec', fixedSpec: true })));
    }
  });

  it('passes the downtimes of a boss as enemy events, and leaves the enemy as it is without them', () => {
    const boss = withBoss(withCharacters([LAPI]), enemyMaster, 'union-hard-mother-whale');
    expect(buildInputView(boss, deps({ enemyMaster })).input.enemy.events).toBeUndefined();
    const s = teamReducer(boss, {
      type: 'setDowntimes',
      downtimes: [
        { start: 56, seconds: 2, kind: 'untargetable' },
        { start: 70, seconds: 3, kind: 'invulnerable' },
        { start: 80, seconds: 4, kind: 'barrier', passes: 'Iron' },
        { start: 90, seconds: 5, kind: 'damageReduction', percent: 60 },
        { start: 180, seconds: 5, kind: 'untargetable' },
      ],
    });
    // 戦闘時間より後の行は使わない
    expect(buildInputView(s, deps({ enemyMaster })).input.enemy.events).toEqual([
      { kind: 'untargetable', start: 56, end: 58, blocksSkills: true },
      { kind: 'invulnerable', start: 70, end: 73 },
      { kind: 'barrier', passes: 'Iron', start: 80, end: 84 },
      { kind: 'damageReduction', percent: 60, start: 90, end: 95 },
    ]);
  });

  it('adds the jumps of the shooting-range target only while the 3-minute mode is on', () => {
    const on = buildInputView(initialTeamState(), deps({ enemyMaster })).input.enemy;
    expect(on.events?.length).toBeGreaterThan(0);
    expect(on.target).toBeDefined();
    const off = buildInputView(
      teamReducer(initialTeamState(), { type: 'setRangeJump', rangeJump: false }),
      deps({ enemyMaster }),
    ).input.enemy;
    expect(off.events).toBeUndefined();
    expect(off.target).toBeDefined();
    expect(buildInputView(initialTeamState(), deps()).input.enemy.events).toBeUndefined();
  });
});

// 育成のマスタ（画面は起動時に読む。useMasters.ts の loadBuildMasters）
const masters = Object.fromEntries(
  Object.keys(MASTER_FILES).map((k) => [
    k,
    readJson<unknown>(`../../../packages/core/data/${masterDataPath(k as keyof BuildMasters)}`),
  ]),
) as BuildMasters;
// クラッシュキューブ: 防御力無視ダメージ▲は未対応（未対応の一覧に出す育成の注記）
const CRUSH_CUBE = 1000315;

function withBuild(state: TeamState, index: number, patch: Partial<SlotBuild>): TeamState {
  return teamReducer(state, { type: 'setBuild', index, build: { ...state.slots[index]!.build, ...patch } });
}

describe('buildInputView: build layer (masters loaded)', () => {
  it('overrides attack, HP and defence with the build, passes the build effects, and keeps only the unsupported notes', () => {
    const s = withBuild(withCharacters([LAPI]), 0, {
      affectionRank: 10,
      gear: {
        head: {
          type: 'OL',
          level: 3,
          overload: [
            { option: 'attack', level: 5 },
            { option: 'defence', level: 5 },
          ],
        },
        body: { type: 'T9', level: 5 },
        arm: null,
        leg: null,
      },
      cube: { id: CRUSH_CUBE, level: 3 },
    });
    const slot = buildInputView(s, deps({ masters })).slots[0]!;
    const lapi = characters.get(LAPI)!;
    const options = { treasurePhase: 0 };
    expect(slot.input).toMatchObject({
      attackOverride: computeCombatAttack(lapi, slot.growth, slot.build, masters, options).attack,
      hpOverride: computeCombatStat(lapi, slot.growth, slot.build, masters, 'hp', options).value,
      defenceOverride: computeCombatStat(lapi, slot.growth, slot.build, masters, 'defence', options).value,
    });
    const resolved = resolveBuildEffects(lapi, slot.build, masters, options);
    expect(slot.input?.buildEffects).toEqual(resolved.effects);
    expect(slot.input?.buildEffects?.some((e) => e.stat === 'attack')).toBe(true);
    // OL の防御力▲（ダメージに無関係）は出さず、キューブの未対応だけを出す
    expect(resolved.notes.length).toBeGreaterThan(slot.buildNotes.length);
    expect(slot.buildNotes.map((n) => [n.level, n.source.kind])).toEqual([['unsupported', 'cube']]);
  });

  it('leaves the stats to the character data when the build is empty and the treasure phase is 0', () => {
    const empty = buildInputView(withCharacters([LAPLACE]), deps({ masters })).slots[0]!;
    expect(empty.input).not.toHaveProperty('attackOverride');
    expect(empty.input).not.toHaveProperty('buildEffects');
    expect(empty.buildNotes).toEqual([]);

    // 宝物の段階があれば、育成が空でも宝物のステータスを乗せる
    const s = teamReducer(withCharacters([LAPLACE]), { type: 'setTreasurePhase', index: 0, treasurePhase: 1 });
    const slot = buildInputView(s, deps({ masters })).slots[0]!;
    const laplace = characters.get(LAPLACE)!;
    expect(slot.input?.attackOverride).toBe(
      computeCombatAttack(laplace, slot.growth, slot.build, masters, { treasurePhase: 1 }).attack,
    );
    expect(slot.input?.attackOverride).not.toBe(
      computeCombatAttack(laplace, slot.growth, slot.build, masters, { treasurePhase: 0 }).attack,
    );
  });

  it('keeps only the notes when the stats cannot be computed, and drops both when the effects cannot be resolved', () => {
    const s = withBuild(withCharacters([LAPI]), 0, {
      gear: { head: { type: 'T9', level: 5 }, body: null, arm: null, leg: null },
      cube: { id: CRUSH_CUBE, level: 3 },
    });
    // 装備のマスタに値が無い（攻撃力などを計算できない）
    const broken = structuredClone(masters);
    broken.gear.tiers.T9.Attacker.head.attack = [];
    const slot = buildInputView(s, deps({ masters: broken })).slots[0]!;
    expect(slot.input).not.toBeNull();
    expect(slot.input).not.toHaveProperty('attackOverride');
    expect(slot.input).not.toHaveProperty('buildEffects');
    expect(slot.buildNotes.map((n) => n.source.kind)).toEqual(['cube']);

    // マスタに無いキューブ（効果を解決できない）
    const unknown = buildInputView(withBuild(s, 0, { cube: { id: 1, level: 3 } }), deps({ masters })).slots[0]!;
    expect(unknown.input).not.toHaveProperty('attackOverride');
    expect(unknown.buildNotes).toEqual([]);
  });

  it('ignores the saved build in fixed spec', () => {
    let s = withBuild(withCharacters([LAPI]), 0, { cube: { id: CRUSH_CUBE, level: 3 } });
    s = teamReducer(s, { type: 'setFixedSpec', fixedSpec: true });
    const slot = buildInputView(s, deps({ masters })).slots[0]!;
    expect(slot.buildNotes).toEqual([]);
    expect(slot.input).not.toHaveProperty('buildEffects');
    expect(slot.input?.attackOverride).toBe(computeFixedSpecAttack(characters.get(LAPI)!).attack);
  });
});

describe('slotResultFor: the result shown in a slot', () => {
  // 結果は、スロットのキャラと合計だけを持つ形にする（slotResultFor が読むのはそこだけ）
  function shownFor(view: InputView): Shown<InputView> {
    const slots = view.slots.map((s) =>
      s.character === undefined ? null : { resourceId: s.character.resourceId, totalDamage: 100, notes: [] },
    );
    const result: ScreenResult = { totalDamage: 100, slots, enemyNotes: [] };
    return { computed: { ok: true, result }, source: view };
  }
  const party01 = withCharacters([LAPI]);
  const party02 = teamReducer(withCharacters([LAPLACE]), { type: 'setTreasurePhase', index: 0, treasurePhase: 1 });

  it('shows the result of the current input as it is', () => {
    const view = buildInputView(party01, deps());
    expect(slotResultFor(shownFor(view), view, 0)).toMatchObject({ stale: false, result: { totalDamage: 100 } });
    expect(slotResultFor(shownFor(view), view, 1)).toBeNull();
  });

  it('marks the result of the previous input of the same character as stale', () => {
    const before = buildInputView(party01, deps());
    const after = buildInputView(teamReducer(party01, { type: 'setDuration', durationSeconds: 60 }), deps());
    expect(slotResultFor(shownFor(before), after, 0)).toMatchObject({ stale: true });
  });

  it('does not show the result of another character while the switched party is being computed', () => {
    const before = buildInputView(party01, deps());
    const after = buildInputView(party02, deps());
    expect(slotResultFor(shownFor(before), after, 0)).toBeNull();
    expect(slotResultFor({ computed: { ok: false, error: 'x' }, source: after }, after, 0)).toBeNull();
    expect(slotResultFor(null, after, 0)).toBeNull();
  });
});

describe('buildInputView: burst order (plan/design-burst-order.md 4 節)', () => {
  const names = (view: InputView) =>
    view.burstOrder.map((v) => [v.step, v.candidates.map((c) => c.key), v.order.map((c) => c.key), v.unused]);
  const order = (s: TeamState, ids: number[]) => teamReducer(s, { type: 'setBurstOrder', step: 'Step2', order: ids });

  it('offers the steps with two or more Nikkes, and passes the order as slots of the current positions', () => {
    // クラウンとマストが II、ラピとラプラスが III
    const s = withCharacters([CROWN, MAST, LAPI, LAPLACE]);
    const auto = buildInputView(s, deps());
    expect(names(auto)).toEqual([
      ['Step2', [CROWN, MAST], [], false],
      ['Step3', [LAPI, LAPLACE], [], false],
    ]);
    expect(auto.input).not.toHaveProperty('burstOrder');
    const ordered = order(s, [CROWN, CROWN, MAST]);
    expect(buildInputView(ordered, deps()).input.burstOrder).toEqual({ Step2: [0, 0, 1] });
    const swapped = teamReducer(ordered, { type: 'swapSlots', fromIndex: 0, toIndex: 4 });
    expect(buildInputView(swapped, deps()).input.burstOrder).toEqual({ Step2: [4, 4, 1] });
  });

  it('lists a Nikke of every step in each step, and decides the step after the condition of the team', () => {
    // 基本の段が I の味方がいない（全段階は数えない）ので、ラピ：レッドフードは III から I に替わる
    const ids = [CROWN, RED_HOOD, LAPI, RAPI_RED_HOOD];
    const view = buildInputView(withCharacters(ids), deps({ skillsStatuses: [...ids.map(ready), null] }));
    expect(names(view)).toEqual([
      ['Step1', [RED_HOOD, RAPI_RED_HOOD], [], false],
      ['Step2', [CROWN, RED_HOOD], [], false],
      ['Step3', [RED_HOOD, LAPI], [], false],
    ]);
  });

  it('同じニケが 2 体いれば、左からの何体目かで見分け、名前にスロットの番号を添える', () => {
    const s = withCharacters([CROWN, null, MAST, CROWN]);
    const [step] = buildInputView(s, deps()).burstOrder;
    expect(step!.candidates.map((c) => c.slot)).toEqual([0, 2, 3]);
    expect(step!.candidates.map((c) => c.name)).toEqual([
      'クラウン（スロット 1）',
      expect.not.stringContaining('スロット'),
      'クラウン（スロット 4）',
    ]);
    const keys = step!.candidates.map((c) => c.key);
    const ordered = order(s, [keys[2]!, keys[1]!, keys[0]!]);
    expect(buildInputView(ordered, deps()).input.burstOrder).toEqual({ Step2: [3, 2, 0] });
  });

  it('does not use an order with a Nikke that cannot fire at the step, and uses it again when the Nikke is back', () => {
    const s = order(withCharacters([CROWN, MAST, OCEAN]), [CROWN, MAST]);
    const noBurst = teamReducer(s, { type: 'setNoBurst', index: 1, noBurst: true });
    expect(names(buildInputView(noBurst, deps()))).toEqual([['Step2', [CROWN], [], true]]);
    expect(buildInputView(noBurst, deps()).input).not.toHaveProperty('burstOrder');
    // 段の違うニケ（ラピは III）が入っている
    const wrong = buildInputView(order(s, [CROWN, LAPI]), deps());
    expect(names(wrong)).toEqual([['Step2', [CROWN, MAST], [], true]]);
    expect(wrong.input).not.toHaveProperty('burstOrder');
    const back = teamReducer(noBurst, { type: 'setNoBurst', index: 1, noBurst: false });
    expect(buildInputView(back, deps()).input.burstOrder).toEqual({ Step2: [0, 1] });
  });
});

describe('フルチャージを保つ操作（plan/design-manual-operation.md 7.3 節）', () => {
  const ids = [CROWN, MILK_BB, MAST];
  const viewOf = (controlledSlot: number, holdCharge: number | null) =>
    buildInputView(
      { ...withCharacters(ids), controlledSlot, holdCharge },
      deps({ skillsStatuses: [...ids.map(ready), null, null] }),
    );

  it('効果のあるニケが操作キャラのときだけ使い、外れたら使っていないと出す', () => {
    expect(viewOf(1, null).holdCharge).toMatchObject({ nikke: { resourceId: MILK_BB }, on: false, unused: false });
    expect(viewOf(1, null).input).not.toHaveProperty('holdCharge');
    expect(viewOf(1, MILK_BB).holdCharge.on).toBe(true);
    expect(viewOf(1, MILK_BB).input.holdCharge).toBe(true);
    expect(viewOf(0, MILK_BB).holdCharge).toEqual({ nikke: null, on: false, unused: true });
    expect(viewOf(0, MILK_BB).input).not.toHaveProperty('holdCharge');
  });
});

describe('モードが固定する LV（協同作戦。plan/design-coop-mode.md 8 節）', () => {
  it('シンクロ LV と、ボスの固定より優先し、スペック固定には譲る', () => {
    const level = (s: TeamState) => {
      const view = buildInputView(s, deps({ enemyMaster, modeLevel: 40 }));
      return [view.enemy.fixedLevel, view.slots[0]!.growth.level];
    };
    const s = teamReducer(withCharacters([LAPI]), { type: 'setSynchroLevel', synchroLevel: 300 });
    expect(level(s)).toEqual([40, 40]);
    expect(level(teamReducer(s, { type: 'setEnemyKind', enemyKind: 'custom' }))).toEqual([40, 40]);
    expect(level(withBoss(s, enemyMaster, 'solo-challenge-nostalgia'))).toEqual([40, 40]);
    expect(level({ ...s, fixedSpec: true })[1]).toBe(FIXED_SPEC_LEVEL);
  });
});
