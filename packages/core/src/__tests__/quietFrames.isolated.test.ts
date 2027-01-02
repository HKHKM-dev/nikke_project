// 静かなフレームの早送り（sim/frame/quiet/。plan/design-wasm-sim.md 3.5・10 節）: 早送りのある 1 パス目と、全フレームを 1 つずつ進める 1 パス目が
// 同じ結果になる。早送りは射手の状態機械の写しを持ち、何かが起きるフレームの知らせ（QuietWatch）の落とし漏れがあると、起きるはずのことを
// 飛ばすので、定義のある全キャラを 5 体ずつ組んで比べる。組み合わせでしか起きない食い違いは、無作為の部隊の比べで探す（毎日の
// .github/workflows/quiet-frames.yml）。手元では QUIET_SECONDS=60 npx vitest run --project core-isolated quietFrames
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { planTeamRun } from '../sim/frame/plan.ts';
import { run } from '../sim/frame/quiet/kernel.ts';
import type * as Kernel from '../sim/frame/quiet/kernel.ts';
import { createQuietWatch } from '../sim/frame/quiet/watch.ts';
import type * as Watch from '../sim/frame/quiet/watch.ts';
import type { TeamInput } from '../team.ts';
import { characterOf, DEFINED_IDS, rawDefinition, type RawDefinition } from './data.ts';
import { fixedSlot, fixedTeam, rangeEnemyWithEvents } from './teamHelpers.ts';

vi.mock('../sim/frame/quiet/kernel.ts', async (original) => {
  const kernel = await original<typeof Kernel>();
  return { ...kernel, run: vi.fn(kernel.run) };
});
vi.mock('../sim/frame/quiet/watch.ts', async (original) => {
  const watch = await original<typeof Watch>();
  return { ...watch, createQuietWatch: vi.fn(watch.createQuietWatch) };
});

/** 比べる部隊 1 つ */
type Party = {
  ids: readonly number[];
  /** 条件が自動・出来事のある射撃場の敵 */
  auto: boolean;
  /** 宝物のあるニケを段階 3 にする */
  treasure: boolean;
  controlledSlot: number | null;
  seconds: number;
};

/** 食い違いの見つかった部隊（直した後も残す。無作為の比べが出した部隊は、そのままここに足す） */
const FOUND: readonly Party[] = [
  // CT 待ちの間に付いた CT▼ で CT が明けたら、次のフレームに発動する（ティア）
  { ids: [311, 91, 451, 321, 403], auto: true, treasure: false, controlledSlot: 0, seconds: 180 },
];

function teamOf({ ids, auto, treasure, controlledSlot, seconds }: Party): TeamInput {
  return fixedTeam(
    ids.map((id) =>
      fixedSlot(id, {
        hp: true,
        defence: true,
        ...(auto ? { conditionMode: 'auto' } : {}),
        ...(treasure && characterOf(id).treasure ? { treasurePhase: 3 } : {}),
      }),
    ),
    controlledSlot,
    {
      durationSeconds: seconds,
      allowSameCharacter: true,
      ...(auto ? { enemy: rangeEnemyWithEvents({ durationSeconds: seconds }) } : {}),
    },
  );
}

/** 早送りが扱う機構だけのキャラか（単騎の 1 秒で見る） */
function isSupported(id: number): boolean {
  planTeamRun(teamOf({ ids: [id], auto: false, treasure: false, controlledSlot: 0, seconds: 1 }));
  return vi.mocked(createQuietWatch).mock.results.at(-1)!.value!.isSupported();
}

const supportedIds = () => [...DEFINED_IDS].filter(isSupported);

/** 扱うキャラを、バースト I・II・III が 1 体ずつ + 残りの並びで 5 体ずつに分ける（足りない分は先頭から足す）。1 つおきに、条件が自動・宝物あり */
function supportedParties(): Party[] {
  const ids = supportedIds();
  const count = Math.ceil(ids.length / 5);
  const heads = (['Step1', 'Step2', 'Step3'] as const).map((step) =>
    ids.filter((id) => characterOf(id).burstStep === step).slice(0, count),
  );
  const rest = ids.filter((id) => !heads.some((h) => h.includes(id)));
  rest.push(...ids.slice(0, count * 2 - rest.length));
  return Array.from({ length: count }, (_, k) => ({
    ids: [...heads.map((h) => h[k]!), rest[k]!, rest[k + count]!],
    auto: k % 2 === 1,
    treasure: k % 2 === 1,
    controlledSlot: k % 5,
    seconds: 60,
  }));
}

/** 無作為の部隊を次々に作る。機構（効果の種類・きっかけなどの語）を先に選び、それを持つキャラを入れるので、持つキャラの少ない機構も当たる */
function* randomParties(seed: number): Generator<Party> {
  let state = seed;
  const random = () => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return state / 0x80000000;
  };
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const ids = supportedIds();
  const holders = new Map<string, Set<number>>();
  for (const id of ids) {
    const { skills, treasureSkills } = rawDefinition<RawDefinition & { treasureSkills?: RawDefinition['skills'] }>(id);
    const effects = [skills, treasureSkills ?? {}].flatMap((s) => Object.values(s)).flatMap((s) => s.effects);
    // 状態の名前（ほとんどがキャラ固有）は、機構の違いではないので語にしない
    for (const [word] of JSON.stringify(effects).matchAll(/"(?:state|selfState)":|"\w+":(?:"\w+")?/g)) {
      if (!holders.has(word)) holders.set(word, new Set());
      holders.get(word)!.add(id);
    }
  }
  const words = [...holders.values()].map((set) => [...set]);
  const steps = (['Step1', 'Step2', 'Step3'] as const).map((step) =>
    ids.filter((id) => characterOf(id).burstStep === step),
  );
  for (;;) {
    // 7 割は、フルバーストの起きる並びにする
    const members = random() < 0.7 ? steps.map(pick) : [];
    while (members.length < 5) members.push(pick(pick(words)));
    yield {
      ids: members
        .map((id) => ({ id, at: random() }))
        .sort((a, b) => a.at - b.at)
        .map((m) => m.id),
      auto: random() < 0.5,
      treasure: random() < 0.5,
      controlledSlot: pick([null, 0, 1, 2, 3, 4]),
      seconds: pick([20, 60, 180]),
    };
  }
}

/** 早送りのある・なしの 1 パス目が同じか（same）と、早送りが動いたか（advanced） */
function compare(party: Party): { same: boolean; advanced: boolean } {
  return compareInput(teamOf(party));
}

function compareInput(input: TeamInput): { same: boolean; advanced: boolean } {
  vi.mocked(run).mockClear();
  const quiet = planTeamRun(input);
  const advanced = vi.mocked(run).mock.calls.length > 0;
  vi.mocked(createQuietWatch).mockReturnValue(null);
  vi.mocked(run).mockClear();
  const every = planTeamRun(input);
  vi.mocked(createQuietWatch).mockReset();
  expect(run).not.toHaveBeenCalled();
  return { same: isDeepStrictEqual(quiet, every), advanced };
}

describe('静かなフレームの早送り', () => {
  it('早送りしても、1 フレームずつ進めた 1 パス目と同じ結果になる', () => {
    const results = supportedParties().map((party) => ({ party, ...compare(party) }));
    expect(results.filter((r) => !r.same).map((r) => r.party)).toEqual([]);
    // 組み合わせで扱えなくなる編成もあるが、ほとんどの編成で早送りが動いている
    expect(results.filter((r) => r.advanced).length).toBeGreaterThan(results.length * 0.8);
  }, 60000);

  it.each(FOUND)('食い違いの見つかった部隊 $ids', (party) => {
    expect(compare(party).same).toBe(true);
  });

  it('付き直しで刻みを数え直す持続回復と、HP の割合を読む効果のある部隊でも、同じ結果になる（ミント。C-1877。受ける▲と回復独占誓約）', () => {
    const results = [
      [600, 811, 17, 601, 16],
      [600, 180, 310, 82, 16],
      [600, 222, 310, 82, 16],
      [836, 350, 222, 271, 830],
      [812, 93, 811, 350, 471],
      [242, 833, 180, 308, 310],
      [620, 131, 811, 222, 82],
    ].map((ids) => ({
      ids,
      ...compare({ ids, auto: false, treasure: false, controlledSlot: 0, seconds: 180 }),
    }));
    expect(results.filter((r) => !r.same).map((r) => r.ids)).toEqual([]);
    expect(results.some((r) => r.advanced)).toBe(true);
  });

  const seconds = Number(process.env.QUIET_SECONDS ?? 0);
  it.runIf(seconds > 0)('無作為の部隊でも同じ結果になる', { timeout: (seconds + 60) * 1000 }, () => {
    const seed = Number(process.env.QUIET_SEED ?? Date.now() % 0x7fffffff);
    const until = Date.now() + seconds * 1000;
    const found: string[] = [];
    let compared = 0;
    let advanced = 0;
    for (const party of randomParties(seed)) {
      if (Date.now() > until) break;
      compared += 1;
      try {
        const result = compare(party);
        if (result.advanced) advanced += 1;
        if (!result.same) found.push(JSON.stringify(party));
      } catch (e) {
        found.push(`${JSON.stringify(party)} ${String(e)}`);
        // 早送りを止めたまま落ちたときに、後の比べが止めたままにならないようにする
        vi.mocked(createQuietWatch).mockReset();
      }
    }
    console.log(
      `種 ${seed}: ${compared} 部隊を比べ、早送りが動いたのは ${advanced}、食い違い ${found.length}\n${found.join('\n')}`,
    );
    expect(found).toEqual([]);
    expect(advanced).toBeGreaterThan(compared * 0.5);
  });

  it('リロード速度▲の合計が 100% 以上で、発と発の間に込め直す SR でも、同じ結果になる（ヘルム。V-1087）', () => {
    const reload = { kind: 'cube', level: 15, name: { ja: '', en: '' } } as const;
    const slots = [513, 330, 352].map((id) => ({
      ...fixedSlot(id),
      buildEffects: [{ source: reload, stat: 'reloadSpeed' as const, value: 0.6 }],
    }));
    const input = fixedTeam(slots, 0);
    expect(compareInput(input)).toEqual({ same: true, advanced: true });
    const plan = planTeamRun(input);
    const window = plan.schedule!.fullBurstWindows[1]!;
    const last = plan.shots[2]!.lastShotFrames!;
    expect(last.length).toBeGreaterThan(0);
    expect(last.filter((f) => window.start + 120 <= f && f < window.end)).toEqual([]);
  });
});
