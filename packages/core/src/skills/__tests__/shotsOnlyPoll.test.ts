// 射撃のほかの出来事が無いフレームでの追い手の見方（ShotsOnlyPoll。plan/design-register-quiet-frames.md 3.1・3.2・7.1 節）。
// 件の登録は、never の追い手を射撃のほかの出来事が無いフレームで呼ばず、ownShot の追い手を自分の枠が撃たないそのフレームで呼ばない。
// 追い手を作る枝が返す見方で呼ぶフレームを絞っても、発火が毎フレーム呼ぶ追い手と同じになることを、作った出来事の列で見る
import { describe, expect, it } from 'vitest';
import type { BurstActivation, BurstStepKey } from '../../sim/burst/schedule.ts';
import type { ResolvedTrigger } from '../resolve.ts';
import { NAMED_STATE_IDS } from '../states.ts';
import {
  fireCount,
  createPolledTracker,
  createTriggerTracker,
  emptyFrameEvents,
  everyAtOf,
  isShotsOnlyFrame,
  isUnpolledAt,
  pollCheckedTracker,
  shotEventOf,
  type FrameEvents,
  type ShotEvent,
  type ShotsOnlyPoll,
} from '../../sim/effects/triggers.ts';

const STATE = NAMED_STATE_IDS[0]!;
/** 射撃の回数のきっかけの間隔の変更（cycleEvery の shotCounts）の窓（間隔は 1 発の量の上限より大きく） */
const EVERY_AT = everyAtOf([
  { start: 1000, end: 2500, every: 12 },
  { start: 4000, end: 4800, every: 15 },
]);
const OWN = 0;
const SLOTS = 2;
const FRAMES = 6000;

/** 種から決まる 0 以上 1 未満の数の列 */
function randomOf(seed: number): () => number {
  let x = seed;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 2 ** 32;
  };
}

function shotOf(random: () => number): ShotEvent {
  const hits = random() < 0.5 ? 1 : random();
  return shotEventOf(
    random() < 0.1,
    random() < 0.1,
    random() < 0.3,
    random() < 0.2,
    hits,
    hits * random(),
    hits * random() * 0.3,
    random() * 4,
    Math.floor(random() * 10) + 1,
    random() < 0.3,
    random() < 0.1,
  );
}

/**
 * 出来事の列。射撃は枠ごとに 3 割のフレームで起き、射撃のほかの出来事は 1 割のフレームで、欄ごとに 3 割で起きる
 * （フレーム 0 は戦闘開始。射撃のほかの出来事が無いフレームが 9 割近くになる）
 */
function eventsOf(seed: number): FrameEvents[] {
  const random = randomOf(seed);
  const slot = (): number => Math.floor(random() * SLOTS);
  const step = (): BurstStepKey => (['Step1', 'Step2', 'Step3'] as const)[Math.floor(random() * 3)]!;
  const activation = (frame: number): BurstActivation => {
    const at = step();
    return {
      frame,
      step: at,
      slotIndex: slot(),
      startsFullBurst: at === 'Step3',
      enteredStep: null,
    };
  };
  const slotFlags = (): boolean[] => Array.from({ length: SLOTS }, () => random() < 0.5);
  const slotList = (): number[] => [slot()];
  const out: FrameEvents[] = [];
  let inFullBurst = false;
  for (let frame = 0; frame < FRAMES; frame++) {
    const shots = Array.from({ length: SLOTS }, () => (random() < 0.3 ? shotOf(random) : null));
    const ev = emptyFrameEvents(
      frame,
      shots,
      Array.from({ length: SLOTS }, () => false),
    );
    if (frame > 0 && random() < 0.1) {
      const on = (): boolean => random() < 0.3;
      if (on()) ev.activations = [activation(frame)];
      if (on()) ev.burstEffects = [activation(frame)];
      if (on()) ev.burstHits = [activation(frame)];
      if (on()) {
        inFullBurst = !inFullBurst;
        if (inFullBurst) ev.fullBurstStart = true;
        else ev.fullBurstEnd = true;
      }
      if (on()) ev.gaugeFull = true;
      if (on()) {
        ev.healed = slotFlags();
        ev.healedByOthers = ev.healed.map((x) => x && random() < 0.5);
      }
      if (on()) ev.fullStacks = [{ slotIndex: slot(), state: STATE }];
      if (on()) ev.weaponChangeEnds = slotList();
      if (on()) ev.reloadEnds = slotList();
      if (on()) ev.coverHealed = slotFlags();
      if (on()) ev.skillFired = [{ slotIndex: slot(), skill: random() < 0.5 ? 'skill1' : 'skill2' }];
      if (on()) ev.stageEntries = [step()];
      if (on()) ev.chargeTicks = [{ slotIndex: slot(), everySeconds: 1 }];
      if (on()) ev.chargeFulls = slotList();
      if (on()) ev.chargeHelds = slotList();
    }
    out.push(ev);
  }
  return out;
}

/** 追い手が見るきっかけと、分け方 */
const TRIGGERS: [ResolvedTrigger, ShotsOnlyPoll][] = [
  ['battleStart', 'never'],
  ['burstUse', 'never'],
  ['allyBurstUse', 'never'],
  ['burstHit', 'never'],
  ['fullBurstStart', 'never'],
  ['fullBurstEnd', 'never'],
  ['healed', 'never'],
  ['healedByOthers', 'never'],
  ['burstStage1Enter', 'never'],
  ['burstStage2Enter', 'never'],
  ['burstStage3Enter', 'never'],
  [{ count: 'burstUse', atLeast: 2 }, 'never'],
  [{ count: 'burstUse', atLeast: 1, resetAfterSeconds: 2 }, 'never'],
  [{ count: 'fullBurstStart', atLeast: 2, atMost: 4 }, 'never'],
  [{ count: 'fullBurstEnd', atLeast: 3 }, 'never'],
  [{ count: 'burstStage3Enter', atLeast: 2 }, 'never'],
  [{ fullStack: STATE }, 'never'],
  [{ weaponChangeEnd: true }, 'never'],
  [{ reloadEnd: true }, 'never'],
  [{ coverHealed: true }, 'never'],
  [{ skillFired: 'skill1' }, 'never'],
  [{ chargeTick: { everySeconds: 1 } }, 'never'],
  [{ chargeFull: true }, 'never'],
  [{ chargeHeld: { seconds: 0.5, unless: [STATE] } }, 'never'],
  [{ count: 'normalShot', every: 3 }, 'ownShot'],
  [{ count: 'normalHit', every: 4 }, 'ownShot'],
  [{ count: 'coreHit', every: 2 }, 'ownShot'],
  [{ count: 'nonCoreHit', every: 2 }, 'ownShot'],
  [{ count: 'critHit', every: 1 }, 'ownShot'],
  [{ count: 'critPelletHit', every: 3 }, 'ownShot'],
  [{ count: 'fullChargeShot', every: 2 }, 'ownShot'],
  [{ count: 'partialChargeShot', every: 2 }, 'ownShot'],
  [{ count: 'lastShot', every: 1 }, 'ownShot'],
  [{ count: 'lastShotOnce', every: 1 }, 'ownShot'],
  [{ count: 'weaponChangeShot', every: 2 }, 'ownShot'],
  [{ count: 'pelletHit', every: 30 }, 'ownShot'],
  [{ count: 'normalShot', every: 2, minPellets: 5 }, 'ownShot'],
  [{ count: 'normalShot', every: 3, during: 'fullBurst', reset: 'fullBurstStart' }, 'ownShot'],
  [{ count: 'normalShot', every: 3, during: 'fullBurst', reset: 'never' }, 'ownShot'],
  [{ count: 'normalShot', every: 3, firesDuring: 'fullBurst' }, 'ownShot'],
  [{ count: 'normalShot', every: 3, firesDuring: 'weaponChange' }, 'ownShot'],
  [{ count: 'normalShot', every: 3, firesOutside: 'weaponChange' }, 'ownShot'],
  // 確率のきっかけは、回数の量が正の発のたびに発火する（機会を貯めるのは件の登録で、発が無ければ貯めない）
  [{ count: 'normalHit', every: 1, chance: 0.2 }, 'ownShot'],
  [{ count: 'teamAmmo', every: 5 }, 'always'],
];

const label = (t: ResolvedTrigger): string => (typeof t === 'string' ? t : JSON.stringify(t));

describe('追い手の見方（createPolledTracker の poll）', () => {
  it.each(TRIGGERS.map(([t, poll]) => [label(t), t, poll] as const))('%s', (_, trigger, poll) => {
    expect(createPolledTracker(trigger, OWN, null).poll).toBe(poll);
  });

  // isShotsOnlyFrame が見る欄ごとの、その欄だけが起きた出来事
  const ACTIVATION: BurstActivation = {
    frame: 10,
    step: 'Step1',
    slotIndex: OWN,
    startsFullBurst: false,
    enteredStep: null,
  };
  const SEEN = {
    frame: { frame: 0 },
    activations: { activations: [ACTIVATION] },
    burstEffects: { burstEffects: [ACTIVATION] },
    burstHits: { burstHits: [ACTIVATION] },
    fullBurstStart: { fullBurstStart: true },
    fullBurstEnd: { fullBurstEnd: true },
    gaugeFull: { gaugeFull: true },
    healed: { healed: [false, true] },
    fullStacks: { fullStacks: [{ slotIndex: OWN, state: STATE }] },
    weaponChangeEnds: { weaponChangeEnds: [OWN] },
    reloadEnds: { reloadEnds: [OWN] },
    coverHealed: { coverHealed: [false, true] },
    skillFired: { skillFired: [{ slotIndex: OWN, skill: 'skill1' }] },
    stageEntries: { stageEntries: ['Step1'] },
    chargeTicks: { chargeTicks: [{ slotIndex: OWN, everySeconds: 1 }] },
    chargeFulls: { chargeFulls: [OWN] },
    chargeHelds: { chargeHelds: [OWN] },
  } satisfies { [K in keyof FrameEvents]?: Pick<FrameEvents, K> };
  const shotsOnly = (): FrameEvents => emptyFrameEvents(10, [shotOf(randomOf(1)), null], [false, false]);

  it('isShotsOnlyFrame が見る欄と見ない欄で、FrameEvents の欄が尽きる', () => {
    // 射撃は枠ごとに見る（ownShot）。開いたチェーンの枠はフルバーストの出入りと、healedByOthers は healed と一緒に立つ
    type Unseen = 'shots' | 'fullBurstStartUsers' | 'fullBurstEndUsers' | 'healedByOthers';
    // 欄を足すと、ここが型のエラーになる
    const rest: Record<Exclude<keyof FrameEvents, keyof typeof SEEN | Unseen>, never> = {};
    expect(rest).toEqual({});
    expect(isShotsOnlyFrame(shotsOnly())).toBe(true);
  });

  it.each(Object.entries(SEEN))('%s だけが起きたフレームは、射撃のほかの出来事があるフレーム', (_, patch) => {
    expect(isShotsOnlyFrame({ ...shotsOnly(), ...patch })).toBe(false);
  });

  it.each([1, 2, 3])('呼ばない追い手の発火は、毎フレーム呼ぶ追い手と同じ（種 %i）', (seed) => {
    const events = eventsOf(seed);
    const quiet = events.filter(isShotsOnlyFrame);
    // 射撃のほかの出来事が無いフレームが大半で、自分の枠が撃つフレームも撃たないフレームもある
    expect(quiet.length).toBeGreaterThan(FRAMES * 0.8);
    expect(quiet.filter((ev) => ev.shots[OWN] !== null).length).toBeGreaterThan(FRAMES * 0.2);
    for (const model of ['fixed', 'dynamic'] as const) {
      for (const [trigger, poll] of TRIGGERS) {
        // 射撃の回数のきっかけは、間隔の変更の窓（everyAt）のある追い手も比べる
        for (const everyAt of poll === 'ownShot' ? [undefined, EVERY_AT] : [undefined]) {
          const everyTracker = createTriggerTracker(trigger, OWN, model, everyAt);
          const every = (e: FrameEvents) => fireCount(everyTracker(e));
          const polledTracker = createTriggerTracker(trigger, OWN, model, everyAt);
          const polled = (e: FrameEvents) => fireCount(polledTracker(e));
          const fired: [number, number][] = [];
          const firedPolled: [number, number][] = [];
          for (const ev of events) {
            const n = every(ev);
            if (n > 0) fired.push([ev.frame, n]);
            if (isUnpolledAt(poll, OWN, ev)) continue;
            const m = polled(ev);
            if (m > 0) firedPolled.push([ev.frame, m]);
          }
          expect(firedPolled, label(trigger)).toEqual(fired);
          // 発火が無いと比べにならない
          expect(fired.length, label(trigger)).toBeGreaterThan(0);
        }
      }
    }
  });
});

// テスト用の指定（verifyItems）で件の一覧の追い手（sim/effects/holders/fires.ts の firesOf）が使う確かめ
describe('pollCheckedTracker', () => {
  const events = eventsOf(1);
  const checked = (trigger: ResolvedTrigger, poll: ShotsOnlyPoll) =>
    pollCheckedTracker(poll, OWN, createTriggerTracker(trigger, OWN, null), createTriggerTracker(trigger, OWN, null));
  const run = (trigger: ResolvedTrigger, poll: ShotsOnlyPoll) => () => events.map(checked(trigger, poll));

  it('分け方が正しければ、毎フレーム呼ぶ追い手の発火を返す', () => {
    for (const [trigger, poll] of TRIGGERS) {
      const plain = createTriggerTracker(trigger, OWN, null);
      expect(run(trigger, poll)(), label(trigger)).toEqual(events.map(plain));
    }
  });

  it('呼ばなくてよいフレームに発火するきっかけを投げる', () => {
    // 撃つたびに発火するきっかけを、呼ばなくてよい（never）に分ける
    expect(run({ count: 'normalShot', every: 1 }, 'never')).toThrow(/fires differently/);
  });

  it('呼ばなくてよいフレームに発火しなくても、数が進むきっかけを投げる', () => {
    // 味方の弾の合計は、自分が撃たないフレームも数える。N が大きいと、自分が撃たないフレームでは発火しにくい
    expect(run({ count: 'teamAmmo', every: 50 }, 'ownShot')).toThrow(/fires differently/);
  });
});
