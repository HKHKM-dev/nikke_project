// 1 パス目の最適化の段 1（plan/design-first-pass-perf.md 3.1・4 節）: 件の列は、件を作る関数が読む入力が変わったときだけ作り直す。
// 読む入力の落とし漏れがあると、その入力が変わった後も古い件を読む。いまの定義では古い件を読んでも結果に出ないことがある
// （ループの後の履歴は作り直されるので）ため、1 パス目を verifyItems で回し、ループの中で読むたびに、いまの入力から作り直した件と比べる。
// 編成は、定義にある件の列の種類と分かれ道（3.1 節の表）がそろうように選んだ（状態の N 発の間・フルバーストの終わりまでは定義に無い）
import { describe, expect, it } from 'vitest';
import { runFirstPass } from '../sim/frame/firstPass.ts';
import { applyCompositionToTeam } from '../skills/composition.ts';
import type { HeldTrack } from '../sim/effects/holders.ts';
import { applyTreasureToTeam } from '../skills/treasure.ts';
import { toTimelineSlots } from '../sim/timelineSlots.ts';
import type { TeamInput, TeamSlotInput } from '../team.ts';
import { battleSecondsToFrames } from '../time.ts';
import { fixedEnemy, fixedSlot, fixedTeam, rangeEnemyWithEvents } from './teamHelpers.ts';

function team(slots: TeamSlotInput[], durationSeconds = 180): TeamInput {
  return {
    slots,
    enemy: fixedEnemy(),
    durationSeconds,
    burst: true,
    controlledSlot: 2,
  };
}

/** 条件は自動・射撃場の敵の 60 秒 */
function autoTeam(ids: number[]): TeamInput {
  return {
    ...fixedTeam(
      ids.map((id) => fixedSlot(id, { conditionMode: 'auto' })),
      2,
      { enemy: rangeEnemyWithEvents({ defence: 100, element: 'Wind', durationSeconds: 60 }) },
    ),
    durationSeconds: 60,
  };
}

const TEAMS: [string, TeamInput][] = [
  // 主力: スタック・消費・フルバーストの終わりまでの timed・循環の間隔の変更
  ['主力（82, 330, 271, 870, 225）', team([82, 330, 271, 870, 225].map((id) => fixedSlot(id)))],
  // N 発の間（ミランダの宝物版）・減少（ソーダ：トゥインクルバニー）・解除（マナ）
  [
    '32 宝物 3, 20, 314, 290, 352',
    team([fixedSlot(32, { treasurePhase: 3 }), ...[20, 314, 290, 352].map((id) => fixedSlot(id))]),
  ],
  // 撃ち切り・リロードの込め終わりまで・確率のきっかけ・敵の状態・while（確かめが重いので 60 秒）
  [
    '103, 511, 300, 862, 95（60 秒）',
    team(
      [103, 511, 300, 862, 95].map((id) => fixedSlot(id)),
      60,
    ),
  ],
  // フルバーストの終わりまでの件が、窓より前に始まる（作った定義。870 の S2 の属性ダメージ▲のきっかけを戦闘開始時に変える）。
  // 定義にある fullBurstEnd の件は、窓が伸びるのと始まりが足されるのが同じ時なので、窓を読む入力を落としても上の編成では落ちない
  // （plan/design-first-pass-perf.md の経過）
  [
    '82, 330, 271, 870（S2 の▲を戦闘開始時に）, 225（60 秒）',
    team(
      [
        fixedSlot(82),
        fixedSlot(330),
        fixedSlot(271),
        fixedSlot(870, {
          edit: (raw) => {
            const effect = raw.skills['skill2']!.effects[2]!;
            if (effect['durationUntil'] !== 'fullBurstEnd') throw new Error('870 の S2 の effects[2] が変わった');
            effect['trigger'] = 'battleStart';
          },
        }),
        fixedSlot(225),
      ],
      60,
    ),
  ],
  // 維持の延長（ミント・プリカのアンコール。条件は自動・射撃場の敵。mintPrikaTeam.test.ts の撮影 D）
  ['304, 601, 600, 308, 161（条件は自動。60 秒）', autoTeam([304, 601, 600, 308, 161])],
  // 上限を上げる状態（471）・HP の割合の窓の終わり（350）・デバフ解除を持つ枠（310）・被弾の窓（43）・始まりごとの維持（280）
  ['471, 350, 310, 43, 280（条件は自動。60 秒）', autoTeam([471, 350, 310, 43, 280])],
];

/** 件の列の種類と分かれ道（3.1 節の表の行） */
function kindsOf(track: HeldTrack): string[] {
  const o = track.origin;
  const fields = o.kind === 'timed' ? o.grant : null;
  const kind = fields?.state === undefined ? o.kind : 'state';
  const kinds: string[] = [kind];
  if (fields?.durationShots !== undefined) kinds.push(`${kind}:shots`);
  if (fields?.durationUntil !== undefined) kinds.push(`${kind}:${fields.durationUntil}`);
  if (fields?.maxStacks !== undefined) kinds.push(`${kind}:stack`);
  if (track.opportunities !== null) kinds.push('chance');
  if (track.closes.length > 0) kinds.push('closes');
  if (track.consumes.length > 0) kinds.push('consumes');
  if (track.decreases.length > 0) kinds.push('decreases');
  if ((track.extensions?.length ?? 0) > 0) kinds.push('extensions');
  if ((track.untilEnds?.length ?? 0) > 0) kinds.push('untilEnds');
  if ((track.startDurations?.size ?? 0) > 0) kinds.push('startDurations');
  return kinds;
}

/**
 * 件の登録の見る出どころを絞る版と絞らない版を比べる編成（上の編成に無い、射撃のほかの出来事のきっかけを足す）: 消去（162）・遮蔽物 HP 回復を
 * 受けた時（451。82 の遮蔽物 HP 回復も受ける）・溜めの周期と溜めが満ちた時（471）・スロットの発動（80）・リロードの込め終わり（841）
 */
const POLL_TEAMS: [string, TeamInput][] = [
  [
    '162, 451, 471, 80, 841（60 秒）',
    team(
      [162, 451, 471, 80, 841].map((id) => fixedSlot(id)),
      60,
    ),
  ],
  [
    '82, 451, 471, 80, 600（60 秒）',
    team(
      [82, 451, 471, 80, 600].map((id) => fixedSlot(id)),
      60,
    ),
  ],
];

/** sim/frame/plan.ts の planTeamRun と同じ入力の 1 パス目（条件は手入力なので、着地点の区間は無い） */
function firstPassOf(input: TeamInput, verifyItems: boolean) {
  const { slots } = applyCompositionToTeam(applyTreasureToTeam(input));
  return runFirstPass(toTimelineSlots(slots), {
    frames: battleSecondsToFrames(input.durationSeconds),
    burst: true,
    controlledSlot: input.controlledSlot ?? null,
    verifyItems,
  });
}

describe('件の列は、件を作る関数が読む入力が変わったときに作り直す（plan/design-first-pass-perf.md 3.1 節）', () => {
  // verifyItems の 1 パス目は、読む件が作り直した件と違えば投げる。その件の登録は全部の出どころを毎フレーム見るので、ふだんの件の登録
  // （射撃のほかの出来事が無いフレームでは、追い手を呼ぶ要のある出どころだけを見る。plan/design-register-quiet-frames.md 7.1 節）と結果も比べる
  it.each([...TEAMS, ...POLL_TEAMS])(
    '%s: ループの中で読む件 = いまの入力から作り直した件、見る出どころを絞った件の登録 = 全部を見る件の登録',
    (_, input) => {
      expect(firstPassOf(input, false)).toEqual(firstPassOf(input, true));
    },
  );

  it('編成が 3.1 節の表の種類と分かれ道をそろえる', () => {
    const kinds = TEAMS.flatMap(([, input]) => firstPassOf(input, false).history.tracks.flatMap(kindsOf));
    expect(kinds).toEqual(
      expect.arrayContaining([
        'chance',
        'closes',
        'consumes',
        'cycleEvery',
        'decreases',
        'enemyState',
        'extensions',
        'healWindow',
        'passive',
        'startDurations',
        'state:stack',
        'timed:ammoSpent',
        'timed:fullBurstEnd',
        'timed:reloadEnd',
        'timed:shots',
        'untilEnds',
        'while',
      ]),
    );
  });
});
