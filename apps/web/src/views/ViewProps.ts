import type { BuildMasters, BuildSnapshot, CharacterData, CharacterIndexEntry, EnemyPresetMaster } from '@nikke/core';
import type { Dispatch } from 'react';
import type { CalcView, NotesSummarySlot, SlotResultView } from '../calcView.ts';
import type { Shown } from '../compute.ts';
import type { OptimalPartyMemory } from '../optimalParty.ts';
import type { BossGroup, OtherParties, PartiesState, PartySlotRef, RaidMode } from '../parties.ts';
import type { PartyTotal } from '../partyTotals.ts';
import type { EnemyLabel, TeamAction, TeamState } from '../team.ts';
import type { ListOrderControls } from '../useListOrder.ts';

export type ViewProps = {
  team: TeamState;
  dispatch: Dispatch<TeamAction>;
  index: readonly CharacterIndexEntry[];
  characterCache: {
    characters: ReadonlyMap<number, CharacterData>;
    errors: ReadonlyMap<number, string>;
  };
  fullySupported: ReadonlySet<number> | null;
  masters: BuildMasters | null;
  /** 選んでいるモードで使う敵のプリセット（最適編成計算が編成の入力を作るのに使う。parties.ts の enemyMasterForMode） */
  enemyMaster: EnemyPresetMaster | null;
  /** 敵の選択欄に出すボスのグループ（ボスを出さないモードは null） */
  bossGroup: BossGroup | null;
  /** 最適編成計算の覚え（App が 1 つ持ち、ポップアップを閉じても残す。optimalParty.ts） */
  optimalMemory: OptimalPartyMemory;
  /** データの置き場所（最適編成計算が候補のキャラを読む） */
  baseUrl: string;
  mastersError: string | null;
  calc: CalcView;
  shown: Shown<CalcView> | null;
  slotResults: readonly (SlotResultView | null)[];
  parties: PartiesState;
  /** モード（ソロレイド / ユニオンレイド）を切り替える。編成の組はモードごとに別（useSavedTeam.ts） */
  selectRaidMode: (mode: RaidMode) => void;
  /** 編成ごとの敵（編成が敵を持つモード＝ユニオンレイド。敵が全編成で共通のモードは null） */
  partyEnemies: readonly EnemyLabel[] | null;
  /** 敵が編成ごとのときの、選んでいる編成の名前（敵情報の枠の見出しに添える。敵が全編成で共通のモードは null） */
  enemyPartyLabel: string | null;
  /** ほかの編成で選んでいるニケ（parties.ts の otherPartyResourceIds） */
  otherPartyIds: OtherParties;
  selectParty: (to: number) => void;
  /** 一覧のニケを、ほかの編成 party のスロット index に置く（選んでいる編成は変えない） */
  placeInParty: (resourceId: number, party: number, index: number) => void;
  /** ほかの編成 party のスロット index を空にする */
  clearPartySlot: (party: number, index: number) => void;
  /** 2 つのスロット（どの編成でも）の中身を入れ替える（選んでいる編成は変えない） */
  exchangeSlots: (a: PartySlotRef, b: PartySlotRef) => void;
  /** 編成 a と b の中身を入れ替える（選んでいる編成の番号は変えない） */
  swapPartyContents: (a: number, b: number) => void;
  /** 組み直した編成（編成の番号 → 枠の順のニケ）を、まとめて置く（最適編成計算の「全部を入れる」「選んだ編成を入れる」。parties.ts の withBuiltParties） */
  adoptBuiltParties: (built: ReadonlyMap<number, readonly (number | null)[]>) => void;
  totals: { parties: PartyTotal[]; total: number | null };
  totalsPending: boolean;
  summarySlots: readonly (NotesSummarySlot | null)[];
  /** 読み込んだ育成状況（roster.ts。無ければ null） */
  roster: BuildSnapshot | null;
  /** 一覧の並び（設定のメニューと同じ。useListOrder.ts） */
  listOrder: ListOrderControls;
};
