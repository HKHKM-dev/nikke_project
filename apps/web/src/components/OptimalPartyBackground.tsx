// 最適編成計算を裏で先に進めておく（右上の設定の「最適編成計算」の「バックグラウンドで計算」を入れたとき。optimalBackground.ts）。
// いまの編成の全スロット（空のスロットも）について、ポップアップ（OptimalPartyPanel.tsx）と同じ入力を組み、スロット 1 から順に計算して
// App の覚え（memory）に入れておく。ポップアップで「計算」を押すと、覚えから引くので、済んだスロットはすぐに結果が出る。
// ポップアップを開いている間は止め（計算の部品を外して Worker を捨てる。ポップアップも Worker を作るので、両方を同時に持たない）、
// 閉じると、覚えに無い件から続ける。編成や育成・敵を変えたら、
// 入力が変わるので新しい入力で始め直す（それまでに済んだ件は覚えに残る）。画面には何も描かない。クラシックの ClassicView が置く
import type { BuildMasters, BuildSnapshot, CharacterIndexEntry, EnemyPresetMaster, TeamInput } from '@nikke/core';
import { useEffect, useMemo, useState } from 'react';
import {
  setOptimalBackgroundEnabled,
  setOptimalBackgroundProgress,
  useOptimalBackground,
  type OptimalBackgroundProgress,
} from '../optimalBackground.ts';
import type { OptimalPartyMemory } from '../optimalParty.ts';
import type { TeamState } from '../team.ts';
import { batchWorkerCount, useBatchComputation } from '../useBatchComputation.ts';
import { optimalSlotInputs, optimalSlotSettled, optimalSlotStatus, useOptimalPartyData } from '../useOptimalParty.ts';

type Props = {
  team: TeamState;
  roster: BuildSnapshot | null;
  index: readonly CharacterIndexEntry[];
  otherPartyIds: ReadonlyMap<number, unknown>;
  masters: BuildMasters | null;
  enemyMaster: EnemyPresetMaster | null;
  baseUrl: string;
  memory: OptimalPartyMemory;
};

export function OptimalPartyBackground(props: Props) {
  const { enabled, panelOpen } = useOptimalBackground();
  if (!enabled) return null;
  return panelOpen ? <BackgroundPaused /> : <BackgroundRunner {...props} />;
}

/** ポップアップを開いている間。進み具合に止めていることを出す（計算の部品を外した後に動く） */
function BackgroundPaused() {
  useEffect(() => setOptimalBackgroundProgress({ kind: 'paused' }), []);
  return null;
}

function BackgroundRunner({ team, roster, index, otherPartyIds, masters, enemyMaster, baseUrl, memory }: Props) {
  const [workerCount] = useState(batchWorkerCount);
  const data = useOptimalPartyData(team, index, otherPartyIds, baseUrl);
  const empty = data.teamIds.every((id) => id === null);
  const statuses = useMemo(() => data.teamIds.map((_, slot) => optimalSlotStatus(data, slot)), [data]);
  // ニケの一覧（index）が届くまでは、候補が無いので「済んだ」ことにせず、読み込み中とする
  const settled = index.length > 0 && masters !== null && statuses.every((s) => optimalSlotSettled(s, masters));

  // 全スロットの入力を 1 つに並べる。「いまの編成」は先頭に 1 つだけ置き、続いてスロットごとに、入れ替えた編成を並べる。
  // 渡す順は、スロットの順に、スロットの中ではポップアップと同じ順（前に測った時間の長い候補から）
  const plan = useMemo(() => {
    const inputs: TeamInput[] = [];
    const order: number[] = [];
    const candidateOf = new Map<TeamInput, number>();
    if (empty || !settled || masters === null) return { inputs, order, candidateOf };
    statuses.forEach((status, slot) => {
      const s = optimalSlotInputs(data, team, roster, slot, status.ready, masters, enemyMaster, memory.durations);
      if (inputs.length === 0) {
        inputs.push(s.inputs[0]!);
        order.push(0);
      }
      // s の位置 j（1 から）は、並べた入力の offset + j
      const offset = inputs.length - 1;
      inputs.push(...s.inputs.slice(1));
      for (const j of s.order) if (j > 0) order.push(offset + j);
      for (const [input, id] of s.candidateOf) candidateOf.set(input, id);
    });
    return { inputs, order, candidateOf };
  }, [empty, settled, masters, statuses, data, team, roster, enemyMaster, memory]);

  const batch = useBatchComputation(plan.inputs, memory.results, workerCount, true, {
    order: plan.order,
    onTimed: (input, ms) => {
      const id = plan.candidateOf.get(input);
      if (id !== undefined) memory.durations.set(id, ms);
    },
  });

  const progress: OptimalBackgroundProgress = empty
    ? { kind: 'empty' }
    : !settled
      ? { kind: 'loading' }
      : batch.computing || batch.results === null
        ? { kind: 'computing', remaining: batch.remaining, total: plan.inputs.length }
        : { kind: 'done', total: plan.inputs.length };
  const progressKey = JSON.stringify(progress);
  useEffect(() => {
    setOptimalBackgroundProgress(JSON.parse(progressKey) as OptimalBackgroundProgress);
  }, [progressKey]);
  useEffect(() => () => setOptimalBackgroundProgress({ kind: 'idle' }), []);
  return null;
}

/** 進み具合の文 */
function progressText(progress: OptimalBackgroundProgress): string | null {
  switch (progress.kind) {
    case 'empty':
      return '編成にニケがいません';
    case 'loading':
      return 'ニケのデータを読み込み中…';
    case 'paused':
      return '最適編成計算を開いている間は止めています';
    case 'computing':
      return `計算中…（あと ${progress.remaining} / ${progress.total} 通り）`;
    case 'done':
      return `計算済み（${progress.total} 通り）`;
    case 'idle':
      return null;
  }
}

/** 右上の設定の「最適編成計算」の欄（SettingsMenu.tsx。最適編成計算のあるクラシックのときだけ出す） */
export function OptimalBackgroundSettings() {
  const { enabled, progress } = useOptimalBackground();
  const text = enabled ? progressText(progress) : null;
  return (
    <fieldset className="popover-group">
      <legend>最適編成計算</legend>
      <label className="popover-option">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setOptimalBackgroundEnabled(e.currentTarget.checked)}
        />
        <span>バックグラウンドで計算</span>
      </label>
      {text !== null && (
        <p className="optimal-background-status" role="status">
          {text}
        </p>
      )}
    </fieldset>
  );
}
