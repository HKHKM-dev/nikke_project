// クラシック表示: 左のニケ一覧から選んで（かドラッグして）、全部の編成の表に置く（plan/design-classic-layout.md 4 節）。画像は使わない。
// このモードだけの部品は components/classic、見た目は classic.css
import { DndContext, DragOverlay, pointerWithin, type DragEndEvent } from '@dnd-kit/core';
import type { CharacterIndexEntry } from '@nikke/core';
import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BurstOrderButton } from '../components/BurstOrderButton.tsx';
import { ClearPartiesButton } from '../components/ClearPartiesButton.tsx';
import { ErrorBoundary } from '../components/ErrorBoundary.tsx';
import { NotesSummary } from '../components/NotesSummary.tsx';
import { OptimalPartyButton } from '../components/OptimalPartyButton.tsx';
import { RaidModeSwitch } from '../components/RaidModeSwitch.tsx';
import { RosterRevertButton } from '../components/RosterRevertButton.tsx';
import { SlotBuildFields } from '../components/SlotBuildFields.tsx';
import { TeamSettingsForm } from '../components/TeamSettingsForm.tsx';
import {
  applyDrop,
  clearSelected,
  contentKey,
  locateNikkes,
  placeNikke,
  selectSlot,
  swapSelected,
  type ClassicState,
} from '../components/classic/classicEdit.ts';
import { NikkeList } from '../components/classic/NikkeList.tsx';
import { NikkeName } from '../components/classic/NikkeName.tsx';
import { PartyBoard } from '../components/classic/PartyBoard.tsx';
import { SlotActionBar } from '../components/classic/SlotActionBar.tsx';
import { centerOnPointer } from '../components/modern/centerOnPointer.ts';
import { activeDragData, dropIntentOf } from '../components/modern/dropIntent.ts';
import { DragCursorShield } from '../components/modern/SlotDragOverlay.tsx';
import { suppressNextClick, useDragSensors } from '../components/modern/useSlotDrag.ts';
import { formatDamage } from '../format.ts';
import { allPartyTeams, partyLabel, type PartySlotRef } from '../parties.ts';
import { commonGrowthOf, rosterGrowthOf } from '../roster.ts';
import { growthFieldsActions, type TeamState } from '../team.ts';
import type { ViewProps } from './ViewProps.ts';

/** 一覧を表の下に置く幅（classic.css の境と同じ） */
const NARROW = '(max-width: 820px)';

const PANES = { list: 'ニケ一覧', growth: 'ニケの育成' } as const;
type Pane = keyof typeof PANES;

/** 初めに選ぶマス: 最初の空き。無ければ左端 */
const firstSelected = (team: TeamState) =>
  Math.max(
    0,
    team.slots.findIndex((s) => s.resourceId === null),
  );

export function ClassicView({
  team,
  dispatch,
  index,
  characterCache,
  fullySupported,
  masters,
  enemyMaster,
  bossGroup,
  baseUrl,
  mastersError,
  inputView,
  shown,
  parties,
  selectRaidMode,
  partyEnemies,
  enemyPartyLabel,
  applyParties,
  adoptBuiltParties,
  totals,
  totalsPending,
  summarySlots,
  roster,
  listOrder,
  headerSlot,
}: ViewProps) {
  const characters = useMemo(() => new Map(index.map((c) => [c.resourceId, c])), [index]);
  const teams = useMemo(() => allPartyTeams(parties, team), [parties, team]);
  const located = useMemo(() => locateNikkes({ parties, team }), [parties, team]);

  // 選んでいるマス（選んでいる編成のスロット。いつも 1 つ）
  const [selected, setSelected] = useState(() => firstSelected(team));
  const [pane, setPane] = useState<Pane>('list');
  const [swapping, setSwapping] = useState(false);
  // モードを切り替えたら、選び直す（前のモードの番号のままだと、埋まったマスを差し替えうる）
  const [lastMode, setLastMode] = useState(parties.mode);
  if (lastMode !== parties.mode) {
    setLastMode(parties.mode);
    setSelected(firstSelected(team));
    setSwapping(false);
    setPane('list');
  }
  // 直前の「置く・外す・入れ替え・空にする」の前の組と、後の中身の鍵。後から中身が変わったら戻せない（ほかの変更まで戻さない）。
  // 差し替えたニケは編成にいないので、その育成を変えたことは、育成状況が替わったかで見る
  const [last, setLast] = useState<{ before: ClassicState; after: string; roster: typeof roster } | null>(null);
  const undoable = useMemo(
    () =>
      last !== null && last.roster === roster && last.after === contentKey({ parties, team }) ? last.before : null,
    [last, roster, parties, team],
  );
  const barRef = useRef<HTMLElement>(null);

  const current: ClassicState = { parties, team, selected };
  /** 組と選んでいるマスを変える。空きを選んだら、左の欄を一覧に戻す */
  const show = (next: ClassicState) => {
    applyParties(next);
    setSelected(next.selected);
    setSwapping(false);
    if (next.team.slots[next.selected]!.resourceId === null) setPane('list');
  };
  const edit = (next: ClassicState) => {
    setLast({ before: current, after: contentKey(next), roster });
    show(next);
  };
  const pressSlot = (to: PartySlotRef) => {
    const same = to.party === parties.active && to.index === selected;
    if (swapping && !same) return edit(swapSelected(current, to));
    show(selectSlot(current, to));
    // 狭い画面では、すぐ下の一覧から置けるように、操作バーを画面の上へ出す
    if (teams[to.party]!.slots[to.index]!.resourceId === null && window.matchMedia(NARROW).matches)
      barRef.current?.scrollIntoView({ block: 'start' });
  };
  const pressNikke = (resourceId: number) => {
    // 入れ替えの相手を待っている間は、やめるだけにする
    if (swapping) return setSwapping(false);
    const at = located.get(resourceId);
    if (at) return show(selectSlot(current, at));
    const next = placeNikke(current, resourceId, roster);
    if (next) edit(next);
  };

  const sensors = useDragSensors();
  const [dragged, setDragged] = useState<CharacterIndexEntry | null>(null);
  const drop = ({ active, over }: DragEndEvent) => {
    setDragged(null);
    // マスは押すと選ぶボタンなので、離した後に届くクリックを止める
    suppressNextClick();
    const next = applyDrop(current, dropIntentOf(active.data.current, over?.data.current), roster);
    if (next) edit(next);
  };

  const slot = team.slots[selected]!;
  const character = slot.resourceId === null ? undefined : characters.get(slot.resourceId);
  // 計算できない編成と、データを読めなかったニケの訳（全部の編成）
  const errors = teams.flatMap((t, p) => [
    ...t.slots.flatMap(({ resourceId }) => {
      const error = resourceId === null ? undefined : characterCache.errors.get(resourceId);
      return error === undefined
        ? []
        : [`${partyLabel(p)}・${characters.get(resourceId!)?.name.ja}: 読み込みに失敗しました: ${error}`];
    }),
    ...(totals.parties[p]?.error === undefined ? [] : [`${partyLabel(p)}: ${totals.parties[p].error}`]),
  ]);

  return (
    <div className="classic-view">
      {headerSlot &&
        createPortal(
          <>
            <span className="classic-total">
              合計ダメージ <strong data-computing={totalsPending}>{formatDamage(totals.total)}</strong>
            </span>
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
          </>,
          headerSlot,
        )}
      <div className="classic-settings">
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
          dispatch={dispatch}
        />
      </div>
      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        // 左の欄は画面に貼り付くので、持ち上げたままスクロールすると、始めに測った位置とずれる。動かしている間も測り直す
        measuring={{ droppable: { frequency: 100 } }}
        // 画面端の自動スクロールと、離した後にフォーカスを戻す動きは、モダンと同じく使わない（ModernView）
        autoScroll={false}
        accessibility={{ restoreFocus: false }}
        onDragStart={({ active }) => {
          const data = activeDragData(active.data.current);
          setDragged((data && 'character' in data && data.character) || null);
          setSwapping(false);
        }}
        onDragEnd={drop}
        onDragCancel={() => setDragged(null)}
      >
        <div className="classic-main">
          <aside className="classic-pane" aria-label="ニケ一覧と育成">
            <div className="classic-pane-tabs" role="radiogroup" aria-label="左の欄に出すもの">
              {(Object.keys(PANES) as Pane[]).map((p) => (
                <label key={p} className="classic-check">
                  <input type="radio" name="classicPane" checked={pane === p} onChange={() => setPane(p)} />
                  {PANES[p]}
                </label>
              ))}
            </div>
            {/* 育成を開いている間も一覧を外さない（検索と絞り込みを残す） */}
            <div className="classic-pane-list" hidden={pane !== 'list'}>
              <NikkeList
                index={index}
                located={located}
                fullySupported={fullySupported}
                listOrder={listOrder}
                onPress={pressNikke}
              />
            </div>
            {pane === 'growth' && (
              <div className="classic-growth">
                <p className="hint">
                  {partyLabel(parties.active)}・スロット {selected + 1}
                </p>
                <h2>{character ? <NikkeName name={character.name.ja} /> : '空き'}</h2>
                {slot.resourceId === null ? (
                  <p>「ニケ一覧」からニケを選んでください。</p>
                ) : (
                  <>
                    <RosterRevertButton
                      fields={slot}
                      rosterGrowth={rosterGrowthOf(roster, slot.resourceId)}
                      fixedSpec={team.fixedSpec}
                      onRevert={(growth) => growthFieldsActions(selected, growth).forEach(dispatch)}
                    />
                    {inputView.slots[selected]!.character ? (
                      <SlotBuildFields
                        // ニケが替わったら、入力の途中の値を持ち越さない
                        key={`${parties.mode}-${parties.active}-${selected}-${slot.resourceId}`}
                        slotIndex={selected}
                        slot={slot}
                        character={inputView.slots[selected]!.character}
                        fixedSpec={team.fixedSpec}
                        shown={inputView.slots[selected]!}
                        masters={masters}
                        mastersError={mastersError}
                        usesHpRatio={inputView.slots[selected]!.usesHpRatio}
                        manualCondition={inputView.enemy.manualCondition}
                        dispatch={dispatch}
                      />
                    ) : (
                      !characterCache.errors.has(slot.resourceId) && <p>読み込み中…</p>
                    )}
                  </>
                )}
              </div>
            )}
          </aside>
          <div className="classic-center">
            <PartyBoard
              teams={teams}
              active={parties.active}
              selected={selected}
              characters={characters}
              totals={totals.parties}
              enemies={partyEnemies}
              onPress={pressSlot}
            />
            <SlotActionBar
              ref={barRef}
              party={parties.active}
              slotIndex={selected}
              slot={slot}
              character={character}
              controlled={team.controlledSlot === selected}
              swapping={swapping}
              onSwap={() => setSwapping((s) => !s)}
              onClear={() => edit(clearSelected(current))}
              onUndo={undoable && (() => show(undoable))}
              burstOrder={
                <BurstOrderButton party={parties.active} inputView={inputView} shown={shown} dispatch={dispatch} />
              }
              clearParties={
                <ClearPartiesButton
                  parties={parties}
                  team={team}
                  // 空にした編成の左端から置き直せるようにする
                  onClear={(next) => edit({ ...next, selected: 0 })}
                />
              }
              dispatch={dispatch}
            />
            {errors.map((error) => (
              <p key={error} className="error">
                {error}
              </p>
            ))}
          </div>
          <div className="classic-notes">
            <ErrorBoundary
              resetKeys={[shown]}
              fallback={(e) => <p className="error">計算の結果を表示できませんでした: {e.message}</p>}
            >
              <NotesSummary
                slots={summarySlots}
                enemyNotes={shown?.computed.ok ? shown.computed.result.enemyNotes : []}
                enemy={inputView.enemy}
              />
            </ErrorBoundary>
          </div>
        </div>
        <DragCursorShield />
        <DragOverlay
          dropAnimation={null}
          modifiers={[centerOnPointer]}
          className="drag-overlay-root classic-drag-overlay"
        >
          {dragged && <span>{dragged.name.ja}</span>}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
