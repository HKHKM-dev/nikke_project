// コックピット表示: 一覧・選んでいる編成（舞台）・全部の編成の行・育成と分析を 1 画面に並べる（plan/design-cockpit-ui.md 4 節）。
// 部品と操作はモダンと共用し、このモードだけの部品は components/cockpit、見た目は cockpit.css。絵が飛ぶ動きは付けない
import { DndContext } from '@dnd-kit/core';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { BurstOrderButton } from '../components/BurstOrderButton.tsx';
import { ClearPartiesButton } from '../components/ClearPartiesButton.tsx';
import { ErrorBoundary } from '../components/ErrorBoundary.tsx';
import { NotesSummary } from '../components/NotesSummary.tsx';
import { OptimalPartyButton } from '../components/OptimalPartyButton.tsx';
import { RaidModeSwitch } from '../components/RaidModeSwitch.tsx';
import { TeamSettingsForm } from '../components/TeamSettingsForm.tsx';
import { BurstPips, missingText } from '../components/cockpit/BurstPips.tsx';
import { PartyRow } from '../components/cockpit/PartyRow.tsx';
import { ContributionPane, GrowthPane } from '../components/cockpit/SidePane.tsx';
import { cockpitCollision } from '../components/cockpit/stageCollision.ts';
import { StageSlot } from '../components/cockpit/StageSlot.tsx';
import { trayPress } from '../components/cockpit/trayPress.ts';
import { centerOnPointer } from '../components/modern/centerOnPointer.ts';
import { CharacterTray } from '../components/modern/CharacterTray.tsx';
import { preloadCharacterImages } from '../components/modern/CharacterVisual.tsx';
import { SlotDragOverlay } from '../components/modern/SlotDragOverlay.tsx';
import { useAwaitingPlacement } from '../components/modern/useAwaitingPlacement.ts';
import { useSlotDrag } from '../components/modern/useSlotDrag.ts';
import { FavoritesContext, useFavorites } from '../favorites.ts';
import { formatDamage } from '../format.ts';
import { knownMissingSteps } from '../missingBurstSteps.ts';
import { partyLabel, partyNumber } from '../parties.ts';
import { commonGrowthOf } from '../roster.ts';
import { placeCharacterAction, type TeamAction } from '../team.ts';
import { useTrayShape } from '../trayShape.ts';
import type { ViewProps } from './ViewProps.ts';

/** 1 列にして、一覧・育成・分析を 1 つずつ出す幅（cockpit.css の境と同じ） */
const NARROW = '(max-width: 700px)';
const subscribeNarrow = (onChange: () => void) => {
  const query = window.matchMedia(NARROW);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};
const isNarrow = () => window.matchMedia(NARROW).matches;

const PANES = { list: '一覧', growth: '育成', analysis: '分析' } as const;
type Pane = keyof typeof PANES;

export function CockpitView({
  team,
  dispatch,
  index,
  characterCache,
  masters,
  enemyMaster,
  bossGroup,
  baseUrl,
  mastersError,
  inputView,
  shown,
  slotResults,
  parties,
  selectRaidMode,
  partyEnemies,
  enemyPartyLabel,
  otherPartyIds,
  selectParty,
  applyParties,
  adoptBuiltParties,
  placeInParty,
  clearPartySlot,
  exchangeSlots,
  swapPartyContents,
  totals,
  totalsPending,
  partyInputs,
  skills,
  summarySlots,
  roster,
  listOrder,
}: ViewProps) {
  const indexMap = useMemo(() => new Map(index.map((c) => [c.resourceId, c])), [index]);
  const [trayShape, toggleTrayShape] = useTrayShape();
  const [favorites, toggleFavorite] = useFavorites();
  const narrow = useSyncExternalStore(subscribeNarrow, isNarrow);

  // 選んでいるスロット（いつも 1 つ）と、開いている欄。広い画面では一覧がいつも出ているので、「一覧」のときは育成を出す
  const [selected, setSelected] = useState(0);
  const [pane, setPane] = useState<Pane>('list');
  const shownPane = !narrow && pane === 'list' ? 'growth' : pane;

  // 5 人埋まっているときに一覧で押したニケ。次に押したスロットに置く（null なら待っていない）
  const [pendingId, setPendingId] = useState<number | null>(null);
  const awaiting = pendingId !== null;
  const cancelPending = useCallback(() => {
    // キーボードで「やめる」を押すとボタンごと消えるので、押していた一覧のニケへフォーカスを戻す
    if (document.activeElement?.closest('.cockpit-stage-footer')) {
      document.querySelector<HTMLElement>('.char-tray-item-pending')?.focus();
    }
    setPendingId(null);
  }, []);
  useAwaitingPlacement(awaiting, cancelPending);
  const stageSlotsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (awaiting) stageSlotsRef.current?.scrollIntoView({ block: 'nearest' });
  }, [awaiting]);

  // 一覧のニケを置いたら（押す・ドラッグ・置き先待ち）、そのスロットを選ぶ
  const dispatchAndSelect = (action: TeamAction) => {
    if (action.type === 'selectCharacter') setSelected(action.index);
    dispatch(action);
  };
  const place = (resourceId: number, slotIndex: number) => {
    const action = placeCharacterAction(team, resourceId, slotIndex);
    if (action) dispatchAndSelect(action);
  };
  const drag = useSlotDrag({
    team,
    parties,
    dispatch: dispatchAndSelect,
    inputView,
    roster,
    placement: null,
    placeInParty,
    clearPartySlot,
    exchangeSlots,
    swapPartyContents,
    onDragStart: cancelPending,
  });

  // 編成ごとのスロット（選んでいる編成の中身は team）
  const partySlots = useMemo(
    () => parties.parties.map((party, p) => (p === parties.active ? team.slots : (party?.slots ?? []))),
    [parties, team.slots],
  );
  const pressTrayCharacter = (resourceId: number) => {
    const to = trayPress(partySlots, parties.active, selected, resourceId);
    if (to.kind === 'wait') setPendingId(resourceId);
    else if (to.kind === 'place') place(resourceId, to.slotIndex);
    else {
      if (to.party !== parties.active) selectParty(to.party);
      setSelected(to.slotIndex);
      setPane('growth');
    }
  };
  const pressStageSlot = (slotIndex: number) => {
    if (pendingId === null) {
      setSelected(slotIndex);
      return;
    }
    place(pendingId, slotIndex);
    setPendingId(null);
  };

  const missingSteps = useMemo(
    () =>
      partySlots.map((slots, p) => {
        const party = partyInputs[p];
        const input = p === parties.active ? inputView.input : party?.kind === 'ready' ? party.input : null;
        return knownMissingSteps(input, slots, characterCache.characters, skills);
      }),
    [partySlots, partyInputs, parties.active, inputView.input, characterCache.characters, skills],
  );
  const takenIds = useMemo(
    () => new Set(team.slots.map((s) => s.resourceId).filter((id): id is number => id !== null)),
    [team.slots],
  );
  // 編成を切り替えても立ち絵が空にならないよう、すべての編成のニケの絵を先に読む
  useEffect(() => {
    preloadCharacterImages([...takenIds, ...otherPartyIds.keys()]);
  }, [takenIds, otherPartyIds]);

  const membersOf = (p: number) =>
    partySlots[p]!.map((s) => (s.resourceId === null ? undefined : indexMap.get(s.resourceId)));
  const members = membersOf(parties.active);
  const errorOf = (slotIndex: number) => {
    const id = team.slots[slotIndex]!.resourceId;
    return id === null ? undefined : characterCache.errors.get(id);
  };
  const activeTotal = totals.parties[parties.active];
  const activeMissing = missingSteps[parties.active] ?? null;
  const burst = shown?.source === inputView && shown.computed.ok ? shown.computed.result.burst : undefined;
  const maxTotal = Math.max(0, ...totals.parties.map((t) => t.total ?? 0));

  return (
    <FavoritesContext value={favorites}>
      <div className="cockpit">
        <div className="cockpit-settings">
          <RaidModeSwitch mode={parties.mode} onSelect={selectRaidMode} />
          <TeamSettingsForm
            enemy={inputView.enemy}
            bossGroup={bossGroup}
            enemyPartyLabel={enemyPartyLabel}
            fixedSpec={team.fixedSpec}
            consoleInput={team.console}
            synchroLevel={team.synchroLevel}
            durationSeconds={team.durationSeconds}
            rangeJump={team.rangeJump}
            rosterCommon={roster && commonGrowthOf(roster)}
            revertIcon
            elementBadge
            dispatch={dispatch}
          />
        </div>
        <div className="cockpit-main">
          <DndContext
            sensors={drag.sensors}
            collisionDetection={cockpitCollision}
            onDragStart={drag.handleDragStart}
            // 画面端の自動スクロールと、離した後にフォーカスを戻す動きは、モダンと同じく使わない（ModernView）
            autoScroll={false}
            onDragEnd={drag.handleDragEnd}
            onDragCancel={drag.handleDragCancel}
            accessibility={{ restoreFocus: false }}
          >
            <section className="cockpit-stage" aria-label={partyLabel(parties.active)}>
              <div className="cockpit-stage-header">
                <span className="cockpit-stage-number cockpit-number" aria-hidden="true">
                  {partyNumber(parties.active)}
                </span>
                <p>
                  この編成のダメージ
                  <strong className="cockpit-number" data-computing={activeTotal?.computing ?? false}>
                    {formatDamage(activeTotal?.total ?? null)}
                  </strong>
                </p>
                <p className="cockpit-stage-all">
                  {parties.parties.length} 編成の合計
                  <strong className="cockpit-number" data-computing={totalsPending}>
                    {formatDamage(totals.total)}
                  </strong>
                </p>
                <div className="party-optimize">
                  <OptimalPartyButton
                    team={team}
                    parties={parties}
                    totals={totals.parties}
                    totalsPending={totalsPending}
                    roster={roster}
                    index={index}
                    masters={masters}
                    mastersError={mastersError}
                    enemyMaster={enemyMaster}
                    baseUrl={baseUrl}
                    onAdoptParties={adoptBuiltParties}
                  />
                </div>
              </div>
              <div ref={stageSlotsRef} className="cockpit-slots">
                {team.slots.map((_, i) => (
                  <StageSlot
                    key={i}
                    slotIndex={i}
                    character={members[i]}
                    result={slotResults[i] ?? null}
                    selected={i === selected}
                    controlled={team.controlledSlot === i}
                    awaiting={awaiting}
                    narrow={narrow}
                    onPress={() => pressStageSlot(i)}
                  />
                ))}
              </div>
              {/* 読めなかったニケは合計に入らないので、選んでいなくても訳を出す */}
              {team.slots.map(
                (_, i) =>
                  errorOf(i) && (
                    <p key={i} className="cockpit-stage-error" role="alert">
                      スロット {i + 1}（{members[i]?.name.ja}）: {errorOf(i)}
                    </p>
                  ),
              )}
              <div className="cockpit-stage-footer">
                {awaiting ? (
                  <>
                    <span role="status">置くスロットを選んでください</span>
                    {/* 待っている間は、スロットのほかを押すとやめる（useAwaitingPlacement が受ける） */}
                    <button type="button" className="advanced-settings-button">
                      やめる
                    </button>
                  </>
                ) : (
                  <>
                    <BurstPips missing={activeMissing} />
                    {activeMissing !== null && activeMissing.length > 0 && <span>{missingText(activeMissing)}</span>}
                    {burst && <span>フルバースト {burst.fullBursts} 回</span>}
                    <div className="cockpit-stage-actions">
                      <BurstOrderButton
                        party={parties.active}
                        inputView={inputView}
                        shown={shown}
                        dispatch={dispatch}
                      />
                      <ClearPartiesButton
                        parties={parties}
                        team={team}
                        // 空にした編成の左端から置き直せるようにする
                        onClear={(next) => {
                          applyParties(next);
                          setSelected(0);
                        }}
                      />
                    </div>
                  </>
                )}
              </div>
            </section>
            <div className="cockpit-list" hidden={narrow && shownPane !== 'list'}>
              <CharacterTray
                index={index}
                takenIds={takenIds}
                otherPartyIds={otherPartyIds}
                activeParty={parties.active + 1}
                pendingId={pendingId}
                roster={roster}
                fixedSpec={team.fixedSpec}
                listOrder={listOrder}
                shape={trayShape}
                onToggleShape={toggleTrayShape}
                onSelectCharacter={pressTrayCharacter}
                otherPartySelectable
              />
            </div>
            <section className="cockpit-rows" aria-label="編成の一覧">
              {parties.parties.map((_, p) => (
                <PartyRow
                  key={p}
                  partyIndex={p}
                  active={p === parties.active}
                  members={membersOf(p)}
                  missing={missingSteps[p] ?? null}
                  total={totals.parties[p]}
                  maxTotal={maxTotal}
                  enemy={partyEnemies?.[p]}
                  onSelectParty={() => selectParty(p)}
                  onSelectSlot={setSelected}
                />
              ))}
            </section>
            <SlotDragOverlay
              overlay={drag.overlay}
              trayShape="square"
              dropAnimation={null}
              modifiers={[centerOnPointer]}
            />
          </DndContext>
          <div className="cockpit-tabs" role="group" aria-label="欄の切り替え">
            {(Object.keys(PANES) as Pane[])
              .filter((p) => narrow || p !== 'list')
              .map((p) => (
                <button
                  key={p}
                  type="button"
                  className="toggle-button"
                  aria-pressed={p === shownPane}
                  onClick={() => setPane(p)}
                >
                  {PANES[p]}
                </button>
              ))}
          </div>
          {/* 置き先を待っている間は、キーボードでも入力できないようにする */}
          {shownPane !== 'list' && (
            <section className="cockpit-pane" aria-label={PANES[shownPane]} inert={awaiting}>
              {shownPane === 'growth' ? (
                <GrowthPane
                  partyIndex={parties.active}
                  slotIndex={selected}
                  slot={team.slots[selected]!}
                  character={members[selected]}
                  error={errorOf(selected)}
                  shown={inputView.slots[selected]!}
                  controlled={team.controlledSlot === selected}
                  fixedSpec={team.fixedSpec}
                  masters={masters}
                  mastersError={mastersError}
                  manualCondition={inputView.enemy.manualCondition}
                  roster={roster}
                  onToggleFavorite={toggleFavorite}
                  dispatch={dispatch}
                />
              ) : (
                <ContributionPane
                  partyIndex={parties.active}
                  members={members}
                  results={slotResults}
                  selected={selected}
                  onSelectSlot={setSelected}
                />
              )}
            </section>
          )}
        </div>
        <ErrorBoundary
          resetKeys={[shown]}
          fallback={(e) => <p className="error">計算の結果を表示できませんでした: {e.message}</p>}
        >
          {shown?.computed.ok === false && <p className="error">{shown.computed.error}</p>}
          <NotesSummary
            slots={summarySlots}
            enemyNotes={shown?.computed.ok ? shown.computed.result.enemyNotes : []}
            enemy={inputView.enemy}
          />
        </ErrorBoundary>
      </div>
    </FavoritesContext>
  );
}
