// 静かなフレームの早送り（sim/frame/quiet/。plan/design-wasm-sim.md 3.5・10 節）: 早送りのある 1 パス目と、全フレームを 1 つずつ進める 1 パス目が
// 同じ結果になる。早送りは射手の状態機械の写しを持ち、何かが起きるフレームの知らせ（QuietWatch）の落とし漏れがあると、起きるはずのことを
// 飛ばすので、定義のある全キャラを 5 体ずつ組んで比べる
import { describe, expect, it, vi } from 'vitest';
import { planTeamRun } from '../sim/frame/plan.ts';
import { run } from '../sim/frame/quiet/kernel.ts';
import type * as Kernel from '../sim/frame/quiet/kernel.ts';
import { createQuietWatch } from '../sim/frame/quiet/watch.ts';
import type * as Watch from '../sim/frame/quiet/watch.ts';
import type { TeamInput } from '../team.ts';
import { characterOf, DEFINED_IDS } from './data.ts';
import { fixedSlot, fixedTeam, rangeEnemyWithEvents } from './teamHelpers.ts';

vi.mock('../sim/frame/quiet/kernel.ts', async (original) => {
  const kernel = await original<typeof Kernel>();
  return { ...kernel, run: vi.fn(kernel.run) };
});
vi.mock('../sim/frame/quiet/watch.ts', async (original) => {
  const watch = await original<typeof Watch>();
  return { ...watch, createQuietWatch: vi.fn(watch.createQuietWatch) };
});

const SECONDS = 60;
/** 1 つおきに、条件が自動・出来事のある射撃場の敵・宝物の段階 3 にする */
function teamOf(ids: readonly number[], index: number, durationSeconds = SECONDS): TeamInput {
  const auto = index % 2 === 1;
  return fixedTeam(
    ids.map((id) =>
      fixedSlot(id, {
        hp: true,
        defence: true,
        ...(auto ? { conditionMode: 'auto', ...(characterOf(id).treasure ? { treasurePhase: 3 } : {}) } : {}),
      }),
    ),
    index % ids.length,
    { durationSeconds, ...(auto ? { enemy: rangeEnemyWithEvents({ durationSeconds }) } : {}) },
  );
}

/** 早送りが扱う機構だけのキャラか（単騎の 1 秒で見る） */
function isSupported(id: number): boolean {
  planTeamRun(teamOf([id], 0, 1));
  return vi.mocked(createQuietWatch).mock.results.at(-1)!.value!.isSupported();
}

/** 扱うキャラを、バースト I・II・III が 1 体ずつ + 残りの並びで 5 体ずつに分ける（足りない分は先頭から足す） */
function supportedTeams(): number[][] {
  const ids = [...DEFINED_IDS].filter(isSupported);
  const count = Math.ceil(ids.length / 5);
  const heads = (['Step1', 'Step2', 'Step3'] as const).map((step) =>
    ids.filter((id) => characterOf(id).burstStep === step).slice(0, count),
  );
  const rest = ids.filter((id) => !heads.some((h) => h.includes(id)));
  rest.push(...ids.slice(0, count * 2 - rest.length));
  return Array.from({ length: count }, (_, k) => [...heads.map((h) => h[k]!), rest[k]!, rest[k + count]!]);
}

/** 早送りのある・なしの 1 パス目が同じか見て、早送りが動いたかを返す */
function expectSamePlan(input: TeamInput, label: string): boolean {
  vi.mocked(run).mockClear();
  const quiet = planTeamRun(input);
  const advanced = vi.mocked(run).mock.calls.length > 0;
  vi.mocked(createQuietWatch).mockReturnValue(null);
  vi.mocked(run).mockClear();
  const every = planTeamRun(input);
  vi.mocked(createQuietWatch).mockReset();
  expect(run).not.toHaveBeenCalled();
  expect(quiet, label).toEqual(every);
  return advanced;
}

describe('静かなフレームの早送り', () => {
  it('早送りしても、1 フレームずつ進めた 1 パス目と同じ結果になる', () => {
    const teams = supportedTeams();
    const advanced = teams.filter((ids, index) => expectSamePlan(teamOf(ids, index), ids.join(', ')));
    // 組み合わせで扱えなくなる編成もあるが、ほとんどの編成で早送りが動いている
    expect(advanced.length).toBeGreaterThan(teams.length * 0.8);
  }, 60000);

  it('CT 待ちの間に付いた CT▼ で CT が明けたら、次のフレームに発動する（ティア）', () => {
    const slots = [311, 91, 451, 321, 403].map((id) =>
      fixedSlot(id, { hp: true, defence: true, conditionMode: 'auto' }),
    );
    expect(expectSamePlan(fixedTeam(slots, 0, { enemy: rangeEnemyWithEvents() }), 'ティア')).toBe(true);
  });

  it('付き直しで刻みを数え直す持続回復と、HP の割合を読む効果のある部隊でも、同じ結果になる（ミント。C-1877。受ける▲と回復独占誓約）', () => {
    const advanced = [
      [600, 811, 17, 601, 16],
      [600, 180, 310, 82, 16],
      [600, 222, 310, 82, 16],
      [836, 350, 222, 271, 830],
      [812, 93, 811, 350, 471],
      [242, 833, 180, 308, 310],
      [620, 131, 811, 222, 82],
    ].filter((ids) =>
      expectSamePlan(
        fixedTeam(
          ids.map((id) => fixedSlot(id, { hp: true, defence: true })),
          0,
        ),
        ids.join(),
      ),
    );
    expect(advanced.length).toBeGreaterThan(0);
  });
});
