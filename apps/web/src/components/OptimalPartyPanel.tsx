// 最適編成計算（クラシック）のポップアップ。欄は 3 つ: 「1 スロットを入れ替える」（このファイル）・「この編成を組み直す」
// （PartySearchPanel.tsx）・「全部の編成を組む」（PartyBuildPanel.tsx）。どちらかの探索が走っている間（partySearch/running.ts）は、
// 1 スロットの欄の計算の部品を外す（Worker の組の借り手は 1 つだけ）。
// 1 スロットの欄: 入れ替えるスロットを 1 つ選んで「計算」を押すと、そのスロットを、いまの編成にもほかの編成にもいない
// ニケに 1 人ずつ入れ替えて編成のダメージを計算し、いちばん大きい上位 10 人を出す（optimalParty.ts）。候補は、育成状況があれば、
// スキルレベルの合計が設定（optimalBackground.ts）の値以上のニケだけ（スペック固定では絞らない。設定の「候補から除くニケ」は入れない。
// optimalParty.ts の candidateEntries）。
// いまの編成と候補のニケのキャラとスキル定義を、ポップアップを開いたときに読み始める（候補はスロットに依らない）。計算は専用の Worker（useBatchComputation）で回し、画面の計算とは別。
// 「最適編成計算」のボタンで開くポップアップ（OptimalPartyPopover。クラシックの ClassicView が置く）の中身。
// ポップアップを閉じるとパネルが外れ、表示中の結果を捨てる。Worker の組は、裏の計算と同じ 1 つを借りる（batchWorkers.ts の
// optimalPartyWorkers）。計算の結果の覚えと 1 件の時間は App が持ち（memory）、開き直した後やスロットを行き来したときに、同じ編成なら
// 計算し直さない。設定で「バックグラウンドで計算」を入れると、閉じている間に OptimalPartyBackground.tsx が同じ覚えに先に計算しておく。
// 「採用」を押しても閉じない（ほかの候補も続けて試せる）
import type { BuildMasters, BuildSnapshot, CharacterIndexEntry, EnemyPresetMaster, TeamInput } from '@nikke/core';
import { useMemo, useState } from 'react';
import { InertButton } from './InertButton.tsx';
import { PartyBuildPanel } from './PartyBuildPanel.tsx';
import { PartySearchPanel } from './PartySearchPanel.tsx';
import { Popover } from './Popover.tsx';
import { optimalPartyWorkers } from '../batchWorkers.ts';
import { formatCompact, formatDamage, percentDiff } from '../format.ts';
import { useOptimalBackground, useOptimalPanelOpenMark } from '../optimalBackground.ts';
import { topRows, type OptimalPartyMemory } from '../optimalParty.ts';
import type { PartiesState } from '../parties.ts';
import type { PartyTotal } from '../partyTotals.ts';
import { usePartyBuild } from '../partySearch/buildStore.ts';
import { excludedByUserText } from '../partySearch/notes.ts';
import { useRunningSearch } from '../partySearch/running.ts';
import type { Members } from '../partySearch/search.ts';
import { usePartySearch } from '../partySearch/store.ts';
import type { TeamState } from '../team.ts';
import { useBatchComputation } from '../useBatchComputation.ts';
import {
  loadingText,
  optimalSlotInputs,
  optimalSlotSettled,
  optimalSlotStatus,
  useOptimalPartyData,
  type OptimalPartyData,
} from '../useOptimalParty.ts';

type Props = {
  team: TeamState;
  /** 編成の組（全部の編成を組む欄が、ほかの編成の中身を読む） */
  parties: PartiesState;
  /** 編成ごとの、いまのダメージ（画面の合計と同じもの）と、それを計算している途中か */
  totals: readonly PartyTotal[];
  totalsPending: boolean;
  roster: BuildSnapshot | null;
  index: readonly CharacterIndexEntry[];
  /** ほかの編成で選んでいるニケ（入れ替え先に入れない） */
  otherPartyIds: ReadonlyMap<number, unknown>;
  masters: BuildMasters | null;
  enemyMaster: EnemyPresetMaster | null;
  baseUrl: string;
  /** 計算の結果の覚えと、候補ごとの 1 件の時間（App が 1 つ持つ。optimalParty.ts の createOptimalPartyMemory） */
  memory: OptimalPartyMemory;
  /** 選んだスロットを、このニケに入れ替える（採用） */
  onAdopt: (slotIndex: number, resourceId: number) => void;
  /** 5 つの枠に、この並びのニケをまとめて置く（組み直した編成を入れる） */
  onAdoptMembers: (members: Members) => void;
  /** 組み直した編成（編成の番号 → 枠の順のニケ）を、まとめて置く（全部を入れる） */
  onAdoptParties: (built: ReadonlyMap<number, Members>) => void;
};

export function OptimalPartyPanel(props: Props) {
  const { team, roster, index, otherPartyIds, masters, enemyMaster, baseUrl, onAdoptMembers } = props;
  // 開いている間は、裏の計算（OptimalPartyBackground）を止める（Worker を取り合わない）
  useOptimalPanelOpenMark();
  const { minSkillTotal, excluded } = useOptimalBackground();
  // いまの編成と候補のニケのキャラとスキル定義（1 スロットの欄と「この編成を組み直す」の欄が、同じものを使う）
  const data = useOptimalPartyData(team, index, otherPartyIds, baseUrl, roster, minSkillTotal, excluded);
  const searching = useRunningSearch();
  // 入れ替えるスロット（選んだだけでは計算しない）と、計算を始めたスロット（null: まだ始めていない）。編成を組み直している間も残す
  const [chosen, setChosen] = useState(0);
  const [target, setTarget] = useState<number | null>(null);
  return (
    <>
      <fieldset className="popover-group optimal-party">
        <legend>1 スロットを入れ替える</legend>
        {searching !== null ? (
          <p className="optimal-party-status" role="status">
            {searching === 'build' ? '全部の編成を組んでいる間は使えません。' : '編成を組み直している間は使えません。'}
          </p>
        ) : (
          <SlotSwap
            {...props}
            data={data}
            minSkillTotal={minSkillTotal}
            chosen={chosen}
            target={target}
            onChoose={(slot) => {
              setChosen(slot);
              setTarget(null);
            }}
            onStart={() => setTarget(chosen)}
          />
        )}
      </fieldset>
      <PartySearchPanel
        team={team}
        roster={roster}
        index={index}
        masters={masters}
        enemyMaster={enemyMaster}
        data={data}
        minSkillTotal={minSkillTotal}
        excluded={excluded}
        onAdoptMembers={onAdoptMembers}
      />
      <PartyBuildPanel
        parties={props.parties}
        team={team}
        roster={roster}
        index={index}
        masters={masters}
        enemyMaster={enemyMaster}
        baseUrl={baseUrl}
        totals={props.totals}
        totalsPending={props.totalsPending}
        minSkillTotal={minSkillTotal}
        excluded={excluded}
        onAdoptParties={props.onAdoptParties}
      />
    </>
  );
}

/** 「1 スロットを入れ替える」の欄の中身。描かれている間、Worker の組を借りる（編成を組み直している間は描かない） */
function SlotSwap({
  team,
  roster,
  index,
  masters,
  enemyMaster,
  memory,
  onAdopt,
  data,
  minSkillTotal,
  chosen,
  target,
  onChoose,
  onStart,
}: Pick<Props, 'team' | 'roster' | 'index' | 'masters' | 'enemyMaster' | 'memory' | 'onAdopt'> & {
  data: OptimalPartyData;
  minSkillTotal: number;
  /** 入れ替えるスロットと、計算を始めたスロット（null: まだ始めていない） */
  chosen: number;
  target: number | null;
  onChoose: (slot: number) => void;
  onStart: () => void;
}) {
  // 候補は数百通りなので、Worker を複数にして並列で回す。組は裏の計算と同じものを借りる
  const workers = optimalPartyWorkers();

  const nameOf = (id: number | null) => index.find((c) => c.resourceId === id)?.name.ja ?? '';
  // 空のスロットにも、ニケを入れて計算できる（そのときの「現在」は、空のまま）
  const active = target !== null && target < team.slots.length ? target : null;
  const slotLabel = (i: number) => `スロット ${i + 1}（${nameOf(team.slots[i]!.resourceId) || '空'}）`;

  const status = useMemo(() => optimalSlotStatus(data, active), [data, active]);
  const settled = active !== null && optimalSlotSettled(status, masters);
  // 計算の入力（useOptimalParty.ts の optimalSlotInputs）。裏の計算（OptimalPartyBackground）と同じ組み方なので、その結果を覚えから引ける
  const { inputs, order, candidateOf } = useMemo(
    () =>
      !settled || active === null || masters === null
        ? { inputs: [], order: [], candidateOf: new Map<TeamInput, number>() }
        : optimalSlotInputs(data, team, roster, active, status.ready, masters, enemyMaster, memory.durations),
    [settled, active, data, team, roster, status.ready, masters, enemyMaster, memory],
  );

  // 総ダメージしか読まないので、内訳のまとめ（simTeamResult）は作らない。1 件の時間は、その入力の候補の時間として覚える
  // （「現在」と、入力が変わって表に無い古い入力は覚えない）
  const batch = useBatchComputation(inputs, memory.results, workers, true, {
    order,
    onTimed: (input, ms) => {
      const id = candidateOf.get(input);
      if (id !== undefined) memory.durations.set(id, ms);
    },
  });
  const done = settled && inputs.length > 0 && !batch.computing && batch.results !== null;

  const view = useMemo(() => {
    if (!done || batch.results === null) return null;
    const first = batch.results[0];
    const base = first?.ok ? first.result.totalDamage : null;
    const rows = status.ready.flatMap((c, i) => {
      const r = batch.results![i + 1];
      return r?.ok ? [{ resourceId: c.resourceId, total: r.result.totalDamage }] : [];
    });
    return { base, rows: topRows(rows), failed: status.ready.length - rows.length };
  }, [done, batch.results, status.ready]);

  return (
    <>
      <div className="optimal-party-controls">
        <label className="field">
          入れ替えるスロット
          <select value={chosen} onChange={(e) => onChoose(Number(e.target.value))}>
            {team.slots.map((_, i) => (
              <option key={i} value={i}>
                {slotLabel(i)}
              </option>
            ))}
          </select>
        </label>
        <InertButton className="party-optimize-run" enabled onPress={onStart}>
          計算
        </InertButton>
      </div>
      {active !== null && !done && (
        <p className="optimal-party-status" role="status">
          {masters === null
            ? '育成のデータを読み込み中…'
            : !settled
              ? loadingText(status)
              : `計算中…（あと ${batch.remaining} / ${inputs.length} 通り）`}
        </p>
      )}
      {view !== null && (
        <>
          <p className="optimal-party-base">
            現在の{slotLabel(active!)}: 編成のダメージ <strong>{formatDamage(view.base)}</strong>
          </p>
          <ol className="optimal-party-list">
            {view.rows.map((r) => (
              <li key={r.resourceId} className="optimal-party-row">
                <span className="optimal-party-name">{nameOf(r.resourceId)}</span>
                <span className="optimal-party-total">{formatCompact(r.total)}</span>
                <span className="optimal-party-diff">{view.base === null ? '—' : percentDiff(r.total, view.base)}</span>
                <button type="button" className="optimal-party-adopt" onClick={() => onAdopt(active!, r.resourceId)}>
                  採用
                </button>
              </li>
            ))}
          </ol>
          {view.rows.length === 0 && <p>入れ替えられるニケがいません。</p>}
          {(status.excluded > 0 || view.failed > 0) && (
            <p className="optimal-party-note">
              スキル定義が無い・読めない・計算できないため除いたニケ: {status.excluded + view.failed} 人
            </p>
          )}
          {data.excludedByUser > 0 && <p className="optimal-party-note">{excludedByUserText(data.excludedByUser)}</p>}
          {data.skillFilter.kind === 'fixedSpec' && (
            <p className="optimal-party-note">スペック固定なので、スキルレベルでは絞っていません。</p>
          )}
          {data.skillFilter.kind === 'noRoster' && (
            <p className="optimal-party-note">育成状況が無いので、スキルレベルでは絞っていません。</p>
          )}
          {data.skillFilter.kind === 'filtered' && data.skillFilter.untrained > 0 && (
            <p className="optimal-party-note">
              スキルレベルの合計が {minSkillTotal} に届かないため除いたニケ: {data.skillFilter.untrained}{' '}
              人（育成状況にいないニケを含む）
            </p>
          )}
          {status.noneFullBurst && (
            <p className="optimal-party-note">
              どのニケを入れてもフルバーストが起きない編成なので、フルバーストが起きるかでは絞っていません。
            </p>
          )}
        </>
      )}
    </>
  );
}

/** ボタンの中身。探索が走っている間と、入れられる提案がある間は、印を添える（ポップアップを閉じていても分かる） */
function PopoverButton() {
  const search = usePartySearch();
  const build = usePartyBuild();
  const proposed =
    (search.kind === 'done' && search.proposal.better) || (build.kind === 'done' && build.proposal.adoptable);
  const mark = useRunningSearch() !== null ? '計算中' : proposed ? '提案あり' : null;
  return (
    <>
      最適編成計算
      {mark !== null && <span className="party-search-mark">{mark}</span>}
    </>
  );
}

/** 「最適編成計算」のボタンと、それで開くポップアップ（画面の上寄りの中央） */
export function OptimalPartyPopover(props: Props) {
  return (
    <Popover
      button={<PopoverButton />}
      buttonClassName="party-optimize-button"
      label="最適編成計算"
      align="center"
      panelClassName="optimal-party-popover"
    >
      <OptimalPartyPanel {...props} />
    </Popover>
  );
}
