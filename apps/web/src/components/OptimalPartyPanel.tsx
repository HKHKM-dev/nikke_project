// 「最適編成計算」のボタン（クラシックとモダン UI で同じ。ClassicView と ModernView が置く。plan/design-optimal-party-build-modern.md）。
// ポップアップは出さない。押すと、いまのモードの全部の編成を、候補のニケでまとめて組む探索（partySearch/buildStore.ts）を始め、
// 終わったら、いまの合計より大きい組なら、その組を全部の編成に置く（大きくなければ、何も変えない）。
// 押した後、探索が終わるまでは、押しても何もしない。その間は、ボタンの右に印（準備中・計算中）と「止める」のボタンを出す
// （ボタンは動かさない。styles.css の .party-optimize）。「止める」は、準備中ならやめ、探索の間なら止めて、そこまでのいちばん良い組を同じように置く。
// 候補は、スキルレベルの合計の絞り（optimalParty.ts の candidatePool）から、設定の「候補から除くニケ」を引いたもの
// （useOptimalParty.ts の usePartyBuildData）。探索への指定（partySearch/directives.ts）は、画面で変えないので、いつも無し。
// 押してから、候補のスキル定義と編成のダメージを読み終えるまで待って、探索を始める。
// 始められない訳と探索の失敗は、ボタンの下に出す。押した状態と出す文はページに 1 つで、UI を切り替えても続く。
// 探索はページに 1 つで、条件（編成・設定・育成状況）が変わると、止めて結果を消す（PartySearchWatch.tsx）
import type { BuildMasters, BuildSnapshot, CharacterIndexEntry, EnemyPresetMaster } from '@nikke/core';
import { useEffect, useMemo } from 'react';
import { useOptimalSettings } from '../optimalSettings.ts';
import { allPartyTeams, type PartiesState } from '../parties.ts';
import type { PartyTotal } from '../partyTotals.ts';
import { clearPartyBuild, startPartyBuild, stopPartyBuild, usePartyBuild } from '../partySearch/buildStore.ts';
import { buildDirectivesOf, useDirectives } from '../partySearch/directives.ts';
import { isEmptyTeam, type Members } from '../partySearch/search.ts';
import { DEFAULT_CONTROLLED_SLOT, DEFAULT_SLOT_CONDITION, type TeamState } from '../team.ts';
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

/** 編成に、既定に戻る値（射撃条件の手入力・バーストしない・操作キャラ）があるか（ニケのいない編成は見ない） */
function hasResetValues(team: TeamState): boolean {
  if (team.slots.every((s) => s.resourceId === null)) return false;
  const { coreHitRate, distanceBonus, hitRate } = DEFAULT_SLOT_CONDITION;
  return (
    team.controlledSlot !== DEFAULT_CONTROLLED_SLOT ||
    team.slots.some(
      (s) =>
        s.noBurst ||
        s.condition.coreHitRate !== coreHitRate ||
        s.condition.distanceBonus !== distanceBonus ||
        s.condition.hitRate !== hitRate,
    )
  );
}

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
  const directives = useDirectives(parties.mode);
  const { fixedParties: fixed, required, ownOnly } = directives;
  const teams = useMemo(() => allPartyTeams(parties, team), [parties, team]);
  const currents = useMemo(() => teams.map((t): Members => t.slots.map((s) => s.resourceId)), [teams]);
  const data = usePartyBuildData(teams, fixed, required, index, baseUrl, roster, minSkillTotal, excluded, ownOnly);
  const status = useMemo(() => candidateLoadStatus(data), [data]);
  const settled = optimalSlotSettled(status, masters);
  const applied = useMemo(() => buildDirectivesOf(directives, currents), [directives, currents]);

  // 始められない訳（読み込みが済むまでは待つ）
  const stuck = ((): string | null => {
    if (masters === null || !settled) return null;
    if (applied.rebuild.length === 0) return '組み直す編成がありません。';
    if (status.ready.length === 0) {
      const none = ownOnly && applied.rebuild.every((i) => isEmptyTeam(currents[i]!));
      return none ? '編成に、ニケがいません。' : '組めるニケがいません。';
    }
    return null;
  })();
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
      directives: applied,
      currentTotals: teams.map((_, i) => totals[i]?.total ?? null),
      notes: {
        excluded: status.excluded,
        excludedByUser: data.excludedByUser,
        skillFilter: data.skillFilter,
        minSkillTotal,
        defaultGrowth: roster === null && !team.fixedSpec,
        resets: applied.rebuild.some((i) => hasResetValues(teams[i]!)),
      },
    });
    request.set({ requested: false, message: null });
  }, [
    stuck,
    ready,
    parties,
    team,
    roster,
    masters,
    enemyMaster,
    data,
    status,
    excluded,
    applied,
    teams,
    totals,
    minSkillTotal,
  ]);
  return null;
}

export function OptimalPartyButton(props: Props) {
  const { onAdoptParties } = props;
  const build = usePartyBuild();
  const { requested, message } = request.use();

  // 探索が終わったら、いまより良い組を置いて、結果を消す。失敗したら、訳を出す
  useEffect(() => {
    if (build.kind === 'done') {
      const { proposal } = build;
      if (proposal.adoptable && proposal.placed) {
        onAdoptParties(new Map(proposal.view.rows.filter((row) => !row.fixed).map((row) => [row.party, row.members])));
      }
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
          <span className="party-search-mark">{running ? '計算中' : '準備中'}</span>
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
