// 「最適編成計算」のボタン（クラシックとモダン UI で同じ。ClassicView と ModernView が置く。plan/design-optimal-party-build-modern.md）。
// ポップアップは出さない。押すと、いまのモードの全部の編成を、候補のニケでまとめて組む探索（partySearch/buildStore.ts）を始め、
// 終わったら、いまの合計より大きい組なら、その組を全部の編成に置く（大きくなければ、何も変えない）。
// 押した後、探索が終わるまでは、押しても何もしない。その間は、ボタンの右に印（準備中・計算中と進み具合。
// plan/design-optimal-party-build-progress.md）と「止める」のボタンを出す
// （ボタンは動かさない。styles.css の .party-optimize）。「止める」は、準備中ならやめ、探索の間なら止めて、そこまでのいちばん良い組を同じように置く。
// 候補は、スキルレベルの合計の絞りから、設定の「候補から除くニケ」を引いたもの（optimalParty.ts の buildCandidatePool。
// useOptimalParty.ts の usePartyBuildData が読む）。
// 押してから、候補のスキル定義と編成のダメージを読み終えるまで待って、探索を始める。
// 始められない訳と探索の失敗は、ボタンの下に出す。押した状態と出す文はページに 1 つで、UI を切り替えても続く。
// 探索はページに 1 つで、条件（編成・設定・育成状況）が変わると、止めて結果を消す（PartySearchWatch.tsx）
import type { BuildMasters, BuildSnapshot, CharacterIndexEntry, EnemyPresetMaster } from '@nikke/core';
import { useEffect, useMemo, useState } from 'react';
import { useOptimalSettings } from '../optimalSettings.ts';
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
  enemyMaster: EnemyPresetMaster | null;
  baseUrl: string;
  /** 組み直した編成（編成の番号 → 枠の順のニケ）を、まとめて置く */
  onAdoptParties: (built: ReadonlyMap<number, Members>) => void;
};

/** 押して、探索を始めるのを待っているか（requested）と、ボタンの下に出す文（始められない訳・探索の失敗） */
const request = createValueStore<{ requested: boolean; message: string | null }>({ requested: false, message: null });

/** 押した後に置き、読み込みが済んだら探索を始める（候補の読み込みは、押すまでしない）。始めるか、始められないと分かったら、押した状態を戻す */
function BuildLauncher({
  parties,
  team,
  roster,
  index,
  masters,
  enemyMaster,
  baseUrl,
  totals,
  totalsPending,
}: Omit<Props, 'onAdoptParties'>) {
  const { minSkillTotal, excluded } = useOptimalSettings();
  const teams = useMemo(() => allPartyTeams(parties, team), [parties, team]);
  const data = usePartyBuildData(teams, index, baseUrl, roster, minSkillTotal, excluded);
  const status = useMemo(() => candidateLoadStatus(data), [data]);
  const settled = optimalSlotSettled(status, masters);

  // 始められない訳（読み込みが済むまでは待つ）
  const stuck = masters !== null && settled && status.ready.length === 0 ? '組めるニケがいません。' : null;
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
      excluded,
      currentTotals: teams.map((_, i) => totals[i]?.total ?? null),
    });
    request.set({ requested: false, message: null });
  }, [stuck, ready, parties, team, roster, masters, enemyMaster, data, status, excluded, teams, totals]);
  return null;
}

/** 経過の秒を m:ss にする */
const elapsedText = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/**
 * 探索の間の印: 計算中・手順の番号・経過時間・途中の伸び（plan/design-optimal-party-build-progress.md 2 節）。
 * 時計はここで持つ（1 秒ごとに描き直すのは、この印だけ）。読み上げは、手順が替わったときだけ（経過時間は読み上げない）
 */
function RunningMark({ step, gain, startedAt }: BuildRunning) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  return (
    <span className="party-search-mark">
      計算中{' '}
      <span aria-live="polite" aria-atomic="true">
        <span className="visually-hidden">手順 </span>
        {`${step}/${BUILD_STEPS}`}
      </span>
      <span aria-hidden="true"> · {elapsedText(seconds)}</span>
      {gain !== null && ` · +${(gain * 100).toFixed(1)}%`}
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
    if (!busy) request.set({ requested: true, message: null });
  };
  const onStop = () => {
    if (running) stopPartyBuild();
    else request.set({ requested: false, message: null });
  };
  return (
    <>
      <button type="button" className="party-optimize-button" aria-busy={busy} onClick={onClick}>
        最適編成計算
      </button>
      {busy && (
        <span className="party-optimize-side">
          {running ? <RunningMark {...build} /> : <span className="party-search-mark">準備中</span>}
          <button type="button" className="party-optimize-stop" onClick={onStop}>
            止める
          </button>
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
