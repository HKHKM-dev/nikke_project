import { useCallback, useMemo, useReducer, useState } from 'react';
import { BUILD_LABEL } from './buildLabel.ts';
import { ComputeCache } from './compute.ts';
import { buildInputView, notesSummarySlots, slotResultFor } from './inputView.ts';
import { AccountMenu } from './components/AccountMenu.tsx';
import { FormationMenu } from './components/FormationMenu.tsx';
import { BadgeSprite } from './components/modern/BadgeIcon.tsx';
import { PartySearchWatch } from './components/PartySearchWatch.tsx';
import { RosterEditModal } from './components/RosterEditModal.tsx';
import { SettingsMenu } from './components/SettingsMenu.tsx';
import { UnreadableSavesNotice } from './components/UnreadableSavesNotice.tsx';
import { INITIAL_TEAM_STATE, teamReducer, type TeamAction } from './team.ts';
import { useCharacterCache } from './useCharacterCache.ts';
import {
  INITIAL_PARTIES,
  RAID_MODE_DEFS,
  exchangePartySlots,
  otherPartyResourceIds,
  bossGroupOf,
  enemyMasterForMode,
  partyEnemyLabels,
  partyLabel,
  placesOtherPartyNikke,
  swapParties,
  switchParty,
  updateOtherParty,
  withBuiltParties,
  type PartiesChange,
  type PartiesState,
  type PartySlotRef,
} from './parties.ts';
import { slotSkillsStatus, useSkillDefinitions } from './useSkillDefinitions.ts';
import { orderCharacters } from './listOrder.ts';
import { ListOrderContext, useListOrder } from './useListOrder.ts';
import { useMasters } from './useMasters.ts';
import { usePartyTotals } from './usePartyTotals.ts';
import { withRosterFields } from './roster.ts';
import { useRoster } from './useRoster.ts';
import { useSavedTeam } from './useSavedTeam.ts';
import { useTeamComputation } from './useTeamComputation.ts';
import { useUiMode } from './uiMode.ts';
import { ClassicView } from './views/ClassicView.tsx';
import { CockpitView } from './views/CockpitView.tsx';
import { ModernView } from './views/ModernView.tsx';
import type { ViewProps } from './views/ViewProps.ts';

const BASE_URL = import.meta.env.BASE_URL;

export function App() {
  const [uiMode, setUiMode] = useUiMode();
  // 見出しの行の、画面ごとの中身を差し込む所（クラシックの合計ダメージと最適編成計算）
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  const [team, dispatch] = useReducer(teamReducer, INITIAL_TEAM_STATE);
  // モードと、そのモードの編成の組（parties.ts。ソロレイドは 01〜05、ユニオンレイドは 01〜03、協同作戦は 1 つ）。選んでいる編成の中身は team
  const [parties, setParties] = useState<PartiesState>(INITIAL_PARTIES);
  // 育成のマスタと敵のプリセット（起動時に 1 回読む）。敵のプリセットは、選んでいるモードで使うものだけにして下へ渡す
  const { masters, mastersError, enemyMaster: allEnemies } = useMasters(BASE_URL);
  const enemyMaster = useMemo(() => enemyMasterForMode(allEnemies, parties.mode), [allEnemies, parties.mode]);
  const bossGroup = useMemo(() => bossGroupOf(enemyMaster, parties.mode), [enemyMaster, parties.mode]);
  // キャラ一覧の読み込みと、編成の保存の復元・保存（読めなかった保存の退避と知らせも）と、モードの切り替え
  const { index, loadError, unreadableControls, selectRaidMode, otherModeTeams, editOtherModes } = useSavedTeam({
    baseUrl: BASE_URL,
    team,
    dispatch,
    parties,
    setParties,
  });

  // 編成を直した結果（parties.ts の switchParty など）を、編成の一覧と選んでいる編成（team）に入れる
  const applyPartiesChange = (next: PartiesChange) => {
    setParties(next.parties);
    if (next.team !== team) dispatch({ type: 'replace', state: next.team });
  };

  // 育成状況（roster.ts）。キャラをスロットに入れる操作は、育成状況の育成を写す dispatch を通す
  const { controls: rosterControls, dispatchWithRoster } = useRoster({
    index,
    team,
    parties,
    dispatch,
    // 育成状況の変更は、いまの組と、開いていないモードの組の両方に入れる
    applyRosterEdit: (edit) => {
      applyPartiesChange(edit(team, parties));
      editOtherModes(edit);
    },
    otherModeTeams,
  });
  // 育成状況の編集画面を開いているか（育成のメニューの「編集」。plan/design-roster-edit.md 6 節）
  const [rosterEditing, setRosterEditing] = useState(false);
  const closeRosterEdit = useCallback(() => setRosterEditing(false), []);
  // 一覧の並び（listOrder.ts）。並べたキャラの一覧を画面に渡し、トレイと選択肢はその順のまま出す
  const { controls: listOrderControls, state: listOrder } = useListOrder(
    rosterControls.roster,
    masters,
    BASE_URL,
    team.fixedSpec,
  );
  const orderedIndex = useMemo(
    () => (index === null ? null : orderCharacters(index, listOrder.order, listOrder.values, listOrder.direction)),
    [index, listOrder],
  );

  const selectParty = (to: number) => applyPartiesChange(switchParty(parties, team, to));
  // 2 つのスロット（どの編成でも）の中身を入れ替える（ニケを編成の行どうしの間で移す。選んでいる編成は変えない）
  const exchangeSlots = (a: PartySlotRef, b: PartySlotRef) =>
    applyPartiesChange(exchangePartySlots(parties, team, a, b));
  // 編成 a と b の中身を入れ替える（選んでいる編成の番号は変えない）
  const swapPartyContents = (a: number, b: number) => applyPartiesChange(swapParties(parties, team, a, b));
  // 最適編成計算: 組み直した全部の編成を、まとめて置く
  const adoptBuiltParties = (built: ReadonlyMap<number, readonly (number | null)[]>) =>
    applyPartiesChange(withBuiltParties(parties, team, built, rosterControls.roster));

  // ほかの編成のキャラも読む（全編成の合計ダメージ）
  const resourceIds = useMemo(
    () => [...team.slots, ...parties.parties.flatMap((p) => p?.slots ?? [])].map((s) => s.resourceId),
    [team.slots, parties],
  );
  const cache = useCharacterCache(resourceIds, BASE_URL);
  const skills = useSkillDefinitions(resourceIds, BASE_URL);

  // 枠ごとのスキル定義の状態（未選択は null）
  const skillsStatuses = useMemo(
    () => team.slots.map((slot) => (slot.resourceId === null ? null : slotSkillsStatus(skills, slot.resourceId))),
    [team.slots, skills],
  );

  // 計算の入力と、画面に出す実効値（inputView.ts）。計算と画面の値はこれだけを読み、team は入力欄と dispatch だけが読む
  const inputView = useMemo(
    () =>
      buildInputView(team, {
        characters: cache.characters,
        skillsStatuses,
        masters,
        enemyMaster,
        modeLevel: RAID_MODE_DEFS[parties.mode].fixedLevel,
      }),
    [team, cache.characters, skillsStatuses, masters, enemyMaster, parties.mode],
  );
  // 計算は Web Worker で回す（plan/design-unify-sim-calc.md 6.2 節）。欄の表示は計算を待たない。計算中は前の結果を出したまま印を出し、
  // 古い入力の結果は捨てる（compute.ts の LatestComputeQueue）。
  // 結果はその計算の元（shown.source）と組で届く。結果の詳細はその元から読み、スロットの欄は slotResultFor で合わせる
  // 計算の結果を入力ごとに覚える（compute.ts の ComputeCache）。今の編成と全編成の合計で共有し、編成を切り替えたときや
  // 今の編成だけを変えたときに、中身の変わらない編成を計算し直さない
  const [computeCache] = useState(() => new ComputeCache());
  const { shown, computing } = useTeamComputation(inputView, computeCache);
  const slotResults = useMemo(
    () => inputView.slots.map((_, i) => slotResultFor(shown, inputView, i)),
    [inputView, shown],
  );

  // 全編成の合計ダメージ（usePartyTotals.ts）
  const { totals, totalsPending } = usePartyTotals({
    team,
    parties,
    cache,
    skills,
    masters,
    enemyMaster,
    computeCache,
    shown,
    computing,
  });

  // 未対応の一覧の材料（育成の注記は inputView が未対応だけにしたもの。スペック固定では効果層が空）
  const summarySlots = useMemo(() => notesSummarySlots(inputView, slotResults), [inputView, slotResults]);

  const otherPartyIds = useMemo(() => otherPartyResourceIds(parties), [parties]);
  // 編成ごとの敵（ユニオンレイド。編成のダメージに添える）
  const enemies = useMemo(() => partyEnemyLabels(parties, team, enemyMaster), [parties, team, enemyMaster]);
  // 一覧のニケを、ほかの編成 party のスロット index に置く（育成状況の育成を付ける。選んでいる編成は変えない）。
  // どこかの編成にいるニケは置かない（同じニケは 2 つの編成に入れられない）
  const placeInParty = (resourceId: number, party: number, index: number) => {
    if (otherPartyIds.has(resourceId) || team.slots.some((s) => s.resourceId === resourceId)) return;
    const action = withRosterFields({ type: 'selectCharacter', index, resourceId }, rosterControls.roster);
    setParties(updateOtherParty(parties, team, party, action));
  };
  // ほかの編成 party のスロット index を空にする（ニケを一覧へ戻す）
  const clearPartySlot = (party: number, index: number) =>
    setParties(updateOtherParty(parties, team, party, { type: 'clearSlot', index }));
  // ほかの編成で使っているニケは、いまの編成に入れない（同じニケは 2 つの編成に入れられない）。
  // 一覧と選択肢でも選べなくしてあるが、編成を変える操作はすべてここを通るので、ここで止める
  const dispatchToTeam = useCallback(
    (action: TeamAction) => {
      if (placesOtherPartyNikke(action, otherPartyIds)) return;
      dispatchWithRoster(action);
    },
    [otherPartyIds, dispatchWithRoster],
  );

  const viewProps: ViewProps | null = orderedIndex
    ? {
        team,
        dispatch: dispatchToTeam,
        index: orderedIndex,
        characterCache: cache,
        fullySupported: skills.fullySupported,
        masters,
        enemyMaster,
        bossGroup,
        baseUrl: BASE_URL,
        mastersError,
        inputView,
        shown,
        slotResults,
        parties,
        selectRaidMode,
        partyEnemies: enemies,
        enemyPartyLabel: enemies && partyLabel(parties.active),
        otherPartyIds,
        selectParty,
        placeInParty,
        clearPartySlot,
        exchangeSlots,
        swapPartyContents,
        applyParties: applyPartiesChange,
        adoptBuiltParties,
        totals,
        totalsPending,
        skills,
        summarySlots,
        roster: rosterControls.roster,
        listOrder: listOrderControls,
        headerSlot,
      }
    : null;

  return (
    <>
      <main className="app">
        {/* バッジ（BadgeIcon）が <use> で引くスプライト。モダン UI のほか、育成状況の編集画面（クラシックでも開く）が使う */}
        <BadgeSprite />
        <header className="app-header">
          <h1>NIKKE ダメージ計算</h1>
          {uiMode === 'classic' && <div ref={setHeaderSlot} className="app-header-slot" />}
          <div className="app-header-actions">
            {index !== null && (
              <FormationMenu
                team={team}
                parties={parties}
                index={index}
                roster={rosterControls.roster}
                onApply={applyPartiesChange}
                damage={{ masters, enemyMaster, baseUrl: BASE_URL }}
              />
            )}
            <AccountMenu uiMode={uiMode} roster={rosterControls} onEditRoster={() => setRosterEditing(true)} />
            <SettingsMenu uiMode={uiMode} onSelectUiMode={setUiMode} index={orderedIndex} />
          </div>
        </header>
        <UnreadableSavesNotice {...unreadableControls} />
        {loadError && <p className="error">データの読み込みに失敗しました: {loadError}</p>}
        {index === null && !loadError && <p>キャラ一覧を読み込み中…</p>}
        {/* 最適編成計算の探索（全部の編成を組む）の条件の見張り。画面を切り替えても外れない所に置く */}
        {index !== null && (
          <PartySearchWatch
            team={team}
            parties={parties}
            roster={rosterControls.roster}
            masters={masters}
            enemyMaster={enemyMaster}
            index={index}
          />
        )}
        {viewProps && (
          <ListOrderContext value={listOrder}>
            {uiMode === 'cockpit' ? (
              <CockpitView {...viewProps} />
            ) : uiMode === 'modern' ? (
              <ModernView {...viewProps} />
            ) : (
              <ClassicView {...viewProps} />
            )}
          </ListOrderContext>
        )}
        {rosterEditing && rosterControls.editor !== null && orderedIndex !== null && (
          <RosterEditModal
            editor={rosterControls.editor}
            hasEdits={rosterControls.hasEdits}
            revertAll={rosterControls.revertAll}
            index={orderedIndex}
            masters={masters}
            mastersError={mastersError}
            baseUrl={BASE_URL}
            onClose={closeRosterEdit}
          />
        )}
      </main>
      {/* 版の表記（ページの左下。ビルドのときに git から作る。vite.config.ts・scripts/buildLabel.ts） */}
      {BUILD_LABEL !== '' && <p className="build-label">{BUILD_LABEL}</p>}
    </>
  );
}
