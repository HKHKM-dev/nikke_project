// 最適編成計算を裏で先に進めておく（右上の設定の「最適編成計算」の「バックグラウンドで計算」を入れたとき。optimalBackground.ts）。
// いまの編成の全スロット（空のスロットも）について、ポップアップ（OptimalPartyPanel.tsx）と同じ候補と入力を組み、スロット 1 から順に計算して
// App の覚え（memory）に入れておく。ポップアップで「計算」を押すと、覚えから引くので、済んだスロットはすぐに結果が出る。
// ポップアップを開いている間は止め（計算の部品を外す。Worker の組は、ポップアップと同じ 1 つを借りる。batchWorkers.ts の
// optimalPartyWorkers）、閉じると、覚えに無い件から続ける。編成や育成・敵、候補のスキルレベルの合計を変えたら、入力が変わるので
// 新しい入力で始め直す（それまでに済んだ件は覚えに残る）。どの Worker も backgroundDuty の割合でだけ働かせる（1 件ごとに休ませ、
// 1 つのコアの負荷の上限を下げる。設計書 plan/design-optimal-party-speed.md の経過。全部の Worker で 2 コア分まで。plan/design-optimal-party-workers.md 3.2 節）。
// むだな計算をしないように、変えてから CHANGE_QUIET_MS 待って、その間に続けて変えなければ始め直す（続けて変えている間は、入力
// （全スロットで数百件）を組み直さない）。
// 画面には何も描かない。クラシックの ClassicView が置く
import type { BuildMasters, BuildSnapshot, CharacterIndexEntry, EnemyPresetMaster, TeamInput } from '@nikke/core';
import { useEffect, useMemo, useState } from 'react';
import { optimalPartyWorkers } from '../batchWorkers.ts';
import {
  setOptimalBackgroundEnabled,
  setOptimalBackgroundProgress,
  setOptimalSkillTotal,
  useOptimalBackground,
  useOptimalSkillTotal,
  type OptimalBackgroundProgress,
} from '../optimalBackground.ts';
import { MIN_SKILL_TOTAL_RANGE, type OptimalPartyMemory } from '../optimalParty.ts';
import type { TeamState } from '../team.ts';
import { useBatchComputation } from '../useBatchComputation.ts';
import { optimalSlotInputs, optimalSlotSettled, optimalSlotStatus, useOptimalPartyData } from '../useOptimalParty.ts';

/** 編成・育成・敵・候補のスキルレベルの合計を変えてから始め直すまで待つ時間（ms） */
export const CHANGE_QUIET_MS = 1000;

/**
 * Worker ごとの働く割合の上限（backgroundDuty。useBatchComputation の schedule.duty）。0.25 では、1 件を返すたびに、かかった時間の 3 倍休む。
 * 4 コアで測ると、1 秒ごとのいちばん忙しいコアが 96% から約 60% に下がり、4 つのコアに均等に散った（終わるまでは約 3 倍）
 */
export const BACKGROUND_DUTY = 0.25;

/** 裏の計算の全部の Worker で使うコアの数の上限（Worker の数 × 働く割合） */
const BACKGROUND_CORES = 2;

/** Worker の数が workers のときの、Worker ごとの働く割合。BACKGROUND_DUTY か、全部で BACKGROUND_CORES に収まる割合の小さい方 */
export function backgroundDuty(workers: number): number {
  return Math.min(BACKGROUND_DUTY, BACKGROUND_CORES / workers);
}

const NO_INPUTS: TeamInput[] = [];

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
  // ページが隠れている間（別のタブ・アプリに移ったとき）も止めない（オーナーの指示）
  const { enabled, panelOpen } = useOptimalBackground();
  if (!enabled) return null;
  return panelOpen ? <BackgroundPaused /> : <BackgroundRunner {...props} />;
}

/** ポップアップを開いている間。進み具合に止めていることを出す（計算の部品を外した後に動く） */
function BackgroundPaused() {
  useEffect(() => setOptimalBackgroundProgress({ kind: 'paused' }), []);
  return null;
}

function sameValues(a: readonly unknown[], b: readonly unknown[]) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * values（同じかは === で見る）が変わってから ms 待ち、その間に続けて変わらなければ、返す値を替える。最初の値は待たずに返す。
 * waiting: 替える前の値を返している
 */
function useQuietValues<T extends readonly unknown[]>(values: T, ms: number): { values: T; waiting: boolean } {
  const [quiet, setQuiet] = useState(values);
  // 最後に見た値。値が変わったときだけ替えるので、待ち直すのも値が変わったときだけ（同じ値で描き直しても待ち直さない）
  const [latest, setLatest] = useState(values);
  if (!sameValues(latest, values)) setLatest(values);
  const waiting = !sameValues(quiet, latest);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setQuiet(latest), ms);
    return () => clearTimeout(timer);
  }, [latest, waiting, ms]);
  return { values: quiet, waiting };
}

function BackgroundRunner(props: Props) {
  const { baseUrl, memory } = props;
  const workers = optimalPartyWorkers();
  const skillTotal = useOptimalSkillTotal();
  const quiet = useQuietValues(
    [props.team, props.roster, props.index, props.otherPartyIds, props.masters, props.enemyMaster, skillTotal] as const,
    CHANGE_QUIET_MS,
  );
  const [team, roster, index, otherPartyIds, masters, enemyMaster, minSkillTotal] = quiet.values;
  const data = useOptimalPartyData(team, index, otherPartyIds, baseUrl, roster, minSkillTotal);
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

  // 変えた後に待っている間は、前の入力の計算も止める
  const batch = useBatchComputation(quiet.waiting ? NO_INPUTS : plan.inputs, memory.results, workers, true, {
    order: quiet.waiting ? undefined : plan.order,
    duty: backgroundDuty(workers.size),
    onTimed: (input, ms) => {
      const id = plan.candidateOf.get(input);
      if (id !== undefined) memory.durations.set(id, ms);
    },
  });

  const progress: OptimalBackgroundProgress = quiet.waiting
    ? { kind: 'waiting' }
    : empty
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
    case 'waiting':
      return '編成などの変更を待っています…';
    case 'computing':
      return `計算中… 残り ${progress.remaining} / ${progress.total} 通り`;
    case 'done':
      return `計算済み（${progress.total} 通り）`;
    case 'idle':
      return null;
  }
}

/** 候補のスキルレベルの合計の選択肢（範囲の全部） */
const SKILL_TOTAL_CHOICES = Array.from(
  { length: MIN_SKILL_TOTAL_RANGE.max - MIN_SKILL_TOTAL_RANGE.min + 1 },
  (_, i) => MIN_SKILL_TOTAL_RANGE.min + i,
);

/**
 * 右上の設定の「最適編成計算」の欄（SettingsMenu.tsx。最適編成計算のあるクラシックのときだけ出す）: バックグラウンドで計算するかと、
 * 候補にするニケのスキルレベルの合計（育成状況があるとき。plan/design-optimal-party-trained-candidates.md 6 節）
 */
export function OptimalPartySettings() {
  const { enabled, progress, minSkillTotal } = useOptimalBackground();
  const text = enabled ? progressText(progress) : null;
  return (
    <fieldset className="popover-group">
      <legend>最適編成計算</legend>
      <label className="popover-option">
        <span>候補のスキルレベルの合計</span>
        <select value={minSkillTotal} onChange={(e) => setOptimalSkillTotal(Number(e.currentTarget.value))}>
          {SKILL_TOTAL_CHOICES.map((v) => (
            <option key={v} value={v}>
              {v} 以上
            </option>
          ))}
        </select>
      </label>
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
