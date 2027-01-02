// 「最適編成計算」のボタン（クラシックとモダン UI で同じ。ClassicView と ModernView が置く。plan/design-optimal-party-build-modern.md）。
// ポップアップは出さない。押すと、いまのモードの全部の編成を、候補のニケでまとめて組む探索（partySearch/buildStore.ts）を始め、
// 終わったら、いまの合計より大きい組なら、その組を全部の編成に置く（大きくなければ、何も変えない）。
// 押した後、探索が終わるまでは、ボタンを「止める」にし、右に印（準備中か、探索の進み具合。plan/design-optimal-party-build-progress.md）を出す
// （ボタンの中心は動かさない。styles.css の .party-optimize）。「止める」は、準備中ならやめ、探索の間なら止めて、そこまでのいちばん良い組を同じように置く。
// 候補は、optimalParty.ts の buildCandidatePool が決め、useOptimalParty.ts の usePartyBuildData が読む。
// 押してから、候補のスキル定義と編成のダメージを読み終えるまで待って、探索を始める。
// 始められない訳と探索の失敗と、データを読めずに候補から外したニケの数は、ボタンの下に出す。押した状態と出す文はページに 1 つで、UI を切り替えても続く。
// 探索はページに 1 つで、条件（編成・設定・育成状況）が変わると、止めて結果を消す（PartySearchWatch.tsx）
import type { BuildMasters, BuildSnapshot, CharacterIndexEntry, EnemyPresetMaster } from '@nikke/core';
import { useEffect, useMemo } from 'react';
import { buildCandidatePool } from '../optimalParty.ts';
import { useCandidateRules } from '../optimalSettings.ts';
import { allPartyTeams, type PartiesState } from '../parties.ts';
import type { PartyTotal } from '../partyTotals.ts';
import {
  BUILD_STEPS,
  clearPartyBuild,
  startPartyBuild,
  stopPartyBuild,
  usePartyBuild,
  type BuildRunning,
} from '../partySearch/buildStore.ts';
import type { Members } from '../partySearch/search.ts';
import type { TeamState } from '../team.ts';
import { candidateLoadStatus, optimalSlotSettled, usePartyBuildData } from '../useOptimalParty.ts';
import { createValueStore } from '../valueStore.ts';

type Props = {
  team: TeamState;
  /** 編成の組（全部の編成を組むので、ほかの編成の中身も読む） */
  parties: PartiesState;
  /** 編成ごとの、いまのダメージ（画面の合計と同じもの）と、それを計算している途中か */
  totals: readonly PartyTotal[];
  totalsPending: boolean;
  roster: BuildSnapshot | null;
  index: readonly CharacterIndexEntry[];
  masters: BuildMasters | null;
  mastersError: string | null;
  enemyMaster: EnemyPresetMaster | null;
  baseUrl: string;
  /** 組み直した編成（編成の番号 → 枠の順のニケ）を、まとめて置く */
  onAdoptParties: (built: ReadonlyMap<number, Members>) => void;
};

/** 押して、探索を始めるのを待っているか（requested）と、ボタンの下に出す文（始められない訳・探索の失敗・候補から外したニケの数） */
const request = createValueStore<{ requested: boolean; message: string | null }>({ requested: false, message: null });

/** 押した後に置き、読み込みが済んだら探索を始める（候補の読み込みは、押すまでしない）。始めるか、始められないと分かったら、押した状態を戻す */
function BuildLauncher({
  parties,
  team,
  roster,
  index,
  masters,
  mastersError,
  enemyMaster,
  baseUrl,
  totals,
  totalsPending,
}: Omit<Props, 'onAdoptParties'>) {
  const rules = useCandidateRules();
  const teams = useMemo(() => allPartyTeams(parties, team), [parties, team]);
  const { entries, sure } = useMemo(
    () => buildCandidatePool(index, teams, roster, rules),
    [index, teams, roster, rules],
  );
  const data = usePartyBuildData(teams, entries, baseUrl);
  const status = useMemo(() => candidateLoadStatus(data), [data]);
  const settled = optimalSlotSettled(status, masters);

  // 始められない訳（読み込みが済むか、失敗するまでは待つ）。ニケのデータは押すたびに読み直し、育成のマスタはページを開いたときだけ読む
  const stuck =
    mastersError !== null
      ? `育成のマスタの読み込みに失敗しました。ページを読み込み直してください: ${mastersError}`
      : status.failed
        ? 'ニケのデータを読み込めませんでした。もう一度押すと、読み直します。'
        : settled && status.ready.length === 0
          ? '組めるニケがいません。'
          : null;
  const ready = masters !== null && settled && stuck === null && !totalsPending;

  useEffect(() => {
    if (stuck !== null) {
      request.set({ requested: false, message: stuck });
      return;
    }
    if (!ready) return;
    startPartyBuild({
      parties,
      team,
      roster,
      masters,
      enemyMaster,
      characters: data.characters,
      skills: data.skills,
      candidates: status.ready.map((c) => c.resourceId),
      sure,
      excluded: rules.excluded,
      currentTotals: teams.map((_, i) => totals[i]?.total ?? null),
    });
    const message =
      status.unreadable > 0 ? `ニケ ${status.unreadable} 体のデータを読み込めなかったので、候補から外しました。` : null;
    request.set({ requested: false, message });
  }, [stuck, ready, parties, team, roster, masters, enemyMaster, data, status, sure, rules, teams, totals]);
  return null;
}

/**
 * 探索の間の印: 段階と調べた件数（plan/design-optimal-party-build-progress.md 2 節）。読み上げは、段階が替わったときだけ
 */
function RunningMark({ step, evaluated }: BuildRunning) {
  return (
    <span className="party-search-mark">
      <span aria-live="polite" aria-atomic="true">{`段階 ${step}/${BUILD_STEPS}`}</span>
      {` · ${evaluated.toLocaleString('ja-JP')}件`}
    </span>
  );
}

export function OptimalPartyButton(props: Props) {
  const { onAdoptParties } = props;
  const build = usePartyBuild();
  const { requested, message } = request.use();

  // 探索が終わったら、いまより良い組を置いて、結果を消す。失敗したら、訳を出す
  useEffect(() => {
    if (build.kind === 'done') {
      if (build.adopt !== null) onAdoptParties(build.adopt);
      clearPartyBuild();
    } else if (build.kind === 'failed') {
      request.set({ requested: false, message: build.message });
      clearPartyBuild();
    }
  }, [build, onAdoptParties]);

  const running = build.kind === 'running';
  const busy = running || requested;
  const onClick = () => {
    if (running) stopPartyBuild();
    else request.set({ requested: !requested, message: null });
  };
  return (
    <>
      <button type="button" className="party-optimize-button" aria-busy={busy} onClick={onClick}>
        {busy ? '止める' : '最適編成計算'}
      </button>
      {busy && (
        <span className="party-optimize-side">
          {running ? <RunningMark {...build} /> : <span className="party-search-mark">準備中</span>}
        </span>
      )}
      {requested && !running && <BuildLauncher {...props} />}
      {message !== null && (
        <p className="optimal-party-note" role="status">
          {message}
        </p>
      )}
    </>
  );
}
