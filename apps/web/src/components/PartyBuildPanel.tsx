// 最適編成計算のポップアップ（OptimalPartyPanel.tsx）の「全部の編成を組む」の欄（plan/design-optimal-party-build-stage2.md 5 節）。
// 「組む」で、ソロレイドの編成 01〜05 のうち「組み直す」にチェックのある編成を、候補のニケでまとめて組む探索（partySearch/buildStore.ts）を
// 始める。探索はページに 1 つで、ポップアップを閉じても続き、開き直すと進み具合か提案が見える。途中でも、その時点のいちばん良い組を出す。
// 提案は、「全部を入れる」（行のチェックを外すと「選んだ編成を入れる」）を押したときだけ、チェックのある編成にまとめて置く
// （いまの編成は上書きしない。plan/design-optimal-party-build-stage2b.md 3.1 節）。終わった提案には「さらに探す」を置く（同 3.3 節）。
// 候補は、1 スロットの欄と同じ絞りから、固定する編成のニケと、設定の「候補から除くニケ」を引いたもの（useOptimalParty.ts の usePartyBuildData）。
// 指定（partySearch/directives.ts。plan/design-optimal-party-build-stage2b.md 2 節）: 編成ごとの「組み直す」のチェック・枠のニケのボタン
// （押すと、その編成に固定する）・「必ず入れるニケ」の一覧。探索の間は変えられない（固定するニケは、どちらの探索の間も）。
// 「この編成を組み直す」（PartySearchPanel.tsx）が走っている間は始められない
import type { BuildMasters, BuildSnapshot, CharacterIndexEntry, EnemyPresetMaster } from '@nikke/core';
import { useMemo, useState } from 'react';
import { InertButton } from './InertButton.tsx';
import { NikkePickList } from './NikkePickList.tsx';
import { FixedNikkeButtons, SearchControls, SearchNotes } from './PartySearchParts.tsx';
import { formatCompact, formatDamage, percentDiff } from '../format.ts';
import { nikkeName, requirableEntries } from '../optimalParty.ts';
import { allPartyTeams, membersMovingIn, partyLabel, type PartiesState } from '../parties.ts';
import type { PartyTotal } from '../partyTotals.ts';
import { BUILD_LIMIT, type BuildPhase } from '../partySearch/buildSearch.ts';
import {
  EXTEND_LIMIT,
  clearPartyBuild,
  extendPartyBuild,
  startPartyBuild,
  stopPartyBuild,
  usePartyBuild,
  type BuildProposal,
  type BuildRow,
  type BuildView,
} from '../partySearch/buildStore.ts';
import { buildDirectivesOf, setNikkeRequired, setPartyFixed, useDirectives } from '../partySearch/directives.ts';
import { candidateNoteTexts, endNoteTexts } from '../partySearch/notes.ts';
import { useRunningSearch } from '../partySearch/running.ts';
import type { Members } from '../partySearch/search.ts';
import { DEFAULT_CONTROLLED_SLOT, DEFAULT_SLOT_CONDITION, type TeamState } from '../team.ts';
import { candidateLoadStatus, loadingText, optimalSlotSettled, usePartyBuildData } from '../useOptimalParty.ts';

type Props = {
  /** 編成の組と、選んでいる編成の中身 */
  parties: PartiesState;
  team: TeamState;
  roster: BuildSnapshot | null;
  index: readonly CharacterIndexEntry[];
  masters: BuildMasters | null;
  enemyMaster: EnemyPresetMaster | null;
  baseUrl: string;
  /** 編成ごとの、いまのダメージ（画面の合計と同じもの）と、それを計算している途中か */
  totals: readonly PartyTotal[];
  totalsPending: boolean;
  /** 候補を絞るスキルレベルの合計の下限と、候補から除くニケ（設定の値） */
  minSkillTotal: number;
  excluded: ReadonlySet<number>;
  /** 組み直した編成（編成の番号 → 枠の順のニケ）を、まとめて置く（全部を入れる・選んだ編成を入れる） */
  onAdoptParties: (built: ReadonlyMap<number, Members>) => void;
};

/** どこまで進んだか */
function phaseText(phase: BuildPhase | { kind: 'notes' }): string {
  switch (phase.kind) {
    case 'solo':
      return '出発点を並べています';
    case 'exchange': {
      const from = { seeds: '', current: 'いまの編成からの', proposal: '提案の組からの' }[phase.from];
      return `${from}${phase.reorder ? '並び順を試す入れ替え' : '入れ替え'}の ${phase.pass} 周目`;
    }
    case 'single':
      return `1 編成ずつ組んでいます（${phase.index + 1} 編成目）`;
    case 'select':
      return '計算した編成から選び直しています';
    case 'seats':
      return '並べ方を試しています';
    case 'notes':
      return '未対応の効果を調べています';
  }
}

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

const RESET_TEXT = '組み直す編成の、射撃条件の手入力・バーストしない・操作キャラは既定に戻ります。';

/** 提案に添える文 */
function noteTexts(proposal: BuildProposal): string[] {
  const { notes, end, view } = proposal;
  const built = view.rows.filter((row) => !row.fixed);
  const fullBurst = built.filter((row) => row.fullBurst).length;
  return [
    ...endNoteTexts(end, BUILD_LIMIT, '組'),
    ...(fullBurst < built.length ? [`フルバーストが起きる編成: ${fullBurst} / ${built.length} 編成`] : []),
    ...(proposal.adoptable && !proposal.better ? ['指定を守った組なので、いまの合計よりダメージが下がります。'] : []),
    ...(notes.lockedCount + notes.requiredCount > 0
      ? [`指定: 固定するニケ ${notes.lockedCount} 人・必ず入れるニケ ${notes.requiredCount} 人`]
      : []),
    ...(built.some((row) => row.unsupported)
      ? [
          '「未対応あり」の編成には、計算に入っていない効果を持つニケがいます。入れた後に、未対応の一覧で確かめられます。',
        ]
      : []),
    ...(built.some((row) => row.indirect)
      ? ['「間接あり」の編成には、計算に入っていない値（HP・防御力など）を読む効果があります。']
      : []),
    ...(built.some((row) => row.unsupported === null) ? ['未対応の効果があるかは、調べていません。'] : []),
    ...(proposal.extended > 0 ? [`「さらに探す」で足した探索: ${proposal.extended} 回`] : []),
    ...candidateNoteTexts(notes),
    ...(notes.defaultGrowth ? ['育成状況が無いので、どの編成にもいないニケは、既定の育成で計算しています。'] : []),
    ...(notes.resets ? [RESET_TEXT] : []),
    ...(notes.customEnemy
      ? [
          'カスタムの敵では、射撃条件を既定（コア命中率 100%・距離ボーナスあり・弾丸命中率 100%）で計算します。コアや距離に頼る編成は、実際より大きく出ることがあります。',
        ]
      : []),
    '生存・ギミックへの対応・操作の難しさは測っていません。',
  ];
}

const addRequired = (id: number) => setNikkeRequired(id, true);
const removeRequired = (id: number) => setNikkeRequired(id, false);

export function PartyBuildPanel(props: Props) {
  return (
    <fieldset className="popover-group optimal-party party-search party-build">
      <legend>全部の編成を組む</legend>
      {props.parties.mode === 'solo' ? (
        <SoloBuild {...props} />
      ) : (
        <p className="optimal-party-status" role="status">
          ユニオンレイドでは、まだ使えません。
        </p>
      )}
    </fieldset>
  );
}

function SoloBuild({
  parties,
  team,
  roster,
  index,
  masters,
  enemyMaster,
  baseUrl,
  totals,
  totalsPending,
  minSkillTotal,
  excluded,
  onAdoptParties,
}: Props) {
  const build = usePartyBuild();
  const directives = useDirectives();
  const { fixedParties: fixed, required } = directives;
  const other = useRunningSearch() === 'party';
  const teams = useMemo(() => allPartyTeams(parties, team), [parties, team]);
  const currents = useMemo(() => teams.map((t): Members => t.slots.map((s) => s.resourceId)), [teams]);
  const data = usePartyBuildData(teams, fixed, required, index, baseUrl, roster, minSkillTotal, excluded);
  const status = useMemo(() => candidateLoadStatus(data), [data]);
  const settled = optimalSlotSettled(status, masters);
  const nameOf = (id: number | null) => nikkeName(index, id);
  // いまの編成に当てた指定と、必ず入れるニケに選べるニケ
  const applied = useMemo(() => buildDirectivesOf(directives, currents), [directives, currents]);
  const rebuilt = applied.rebuild.map((i) => teams[i]!);
  const resets = rebuilt.some(hasResetValues);
  const requirable = useMemo(() => requirableEntries(index, teams, roster, excluded), [index, teams, roster, excluded]);
  const requiredIds = useMemo(() => [...required], [required]);
  /** 必ず入れるニケのうち、スキル定義が無い・読めないもの（読み込みが済んでから見る） */
  const unreadable = applied.required.filter((id) => !status.ready.some((c) => c.resourceId === id));
  /** 始められない訳（始められるなら null） */
  const blockedReason = (): string | null => {
    if (other) return '「この編成を組み直す」の計算が終わるまで使えません。';
    if (masters === null) return '育成のデータを読み込み中…';
    if (!settled) return loadingText(status);
    if (rebuilt.length === 0) return '組み直す編成を、1 つ以上選んでください。';
    if (status.ready.length === 0) return '組めるニケがいません。';
    if (applied.required.length > applied.openSlots) {
      return '必ず入れるニケが、組み直す編成の、固定していない枠より多いです。';
    }
    if (unreadable.length > 0) {
      return `スキル定義を読めないニケは、必ず入れるニケにできません: ${unreadable.map(nameOf).join('・')}`;
    }
    return totalsPending ? '編成のダメージを計算中…' : null;
  };
  const blocked = blockedReason();

  const launch = (begin: typeof startPartyBuild) => {
    if (masters === null) return;
    begin({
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
        resets,
        customEnemy: team.enemyKind === 'custom',
      },
    });
  };

  const running = build.kind === 'running';
  return (
    <>
      <p className="optimal-party-note party-search-lead">
        候補のニケで、編成をまとめて組みます。数分かかります。途中で止めても、そこまでの結果を使えます。
      </p>
      <div className="party-build-targets" role="group" aria-label="組み直す編成">
        <span>組み直す編成</span>
        {teams.map((_, i) => (
          <div key={i} className="party-build-target-row">
            <label className="party-build-target">
              <input
                type="checkbox"
                checked={!fixed.has(i)}
                disabled={running}
                onChange={(e) => setPartyFixed(i, !e.currentTarget.checked)}
              />
              {partyLabel(i)}
            </label>
            <FixedNikkeButtons
              party={i}
              members={currents[i]!}
              index={index}
              disabled={running || other || fixed.has(i)}
            />
          </div>
        ))}
      </div>
      <p className="optimal-party-note party-search-lead">
        ニケの名前を押すと、その編成に固定します（編成から出しません。並べ方は、計算が決めます）。
      </p>
      <NikkePickList
        label="必ず入れるニケ"
        ids={requiredIds}
        choices={requirable}
        index={index}
        onAdd={addRequired}
        onRemove={removeRequired}
        disabled={running}
      />
      {!running && resets && <p className="optimal-party-note">{RESET_TEXT}</p>}
      <SearchControls
        running={running}
        label="組む"
        blocked={blocked}
        onStart={() => launch(startPartyBuild)}
        onStop={stopPartyBuild}
      />
      {build.kind === 'running' && (
        <>
          <p className="optimal-party-status" role="status">
            {phaseText(build.phase)}（計算した編成: {build.evaluated} 通り）
          </p>
          {build.view !== null && <ProposalRows view={build.view} nameOf={nameOf} />}
        </>
      )}
      {build.kind === 'failed' && <p className="error">{build.message}</p>}
      {build.kind === 'done' && (
        <DoneProposal
          proposal={build.proposal}
          nameOf={nameOf}
          extendBlocked={blocked}
          onExtend={() => launch(extendPartyBuild)}
          onAdoptParties={onAdoptParties}
        />
      )}
    </>
  );
}

const NO_PARTIES: ReadonlySet<number> = new Set();

/** 選んだ編成だけを入れると、空きができる編成と、その数（選ばなかった編成にいるニケのうち、選んだ編成へ移るもの） */
function vacanciesOf(view: BuildView, picked: readonly BuildRow[]): { party: number; count: number }[] {
  const moving = membersMovingIn(picked.map((row) => row.members));
  return view.rows.flatMap((row) => {
    if (picked.includes(row)) return [];
    const count = row.current.filter((id) => moving.has(id)).length;
    return count === 0 ? [] : [{ party: row.party, count }];
  });
}

/** 選んだ編成だけを入れると、どの編成からもいなくなるニケ（選んだ編成のいまのニケのうち、選んだ編成の提案にいないもの） */
function leavingOf(picked: readonly BuildRow[]): number[] {
  const staying = membersMovingIn(picked.map((row) => row.members));
  return picked.flatMap((row) => row.current.filter((id): id is number => id !== null && !staying.has(id)));
}

/** 終わった提案: 行のチェック・入れるボタン・「さらに探す」・添える文 */
function DoneProposal({
  proposal,
  nameOf,
  extendBlocked,
  onExtend,
  onAdoptParties,
}: {
  proposal: BuildProposal;
  nameOf: (id: number | null) => string;
  /** 「さらに探す」を始められない訳（始められるなら null） */
  extendBlocked: string | null;
  onExtend: () => void;
  onAdoptParties: Props['onAdoptParties'];
}) {
  // チェックを外した編成（提案が替わったら、全部にチェックのある形に戻す）
  const [choice, setChoice] = useState<{ of: BuildProposal; off: ReadonlySet<number> }>({
    of: proposal,
    off: NO_PARTIES,
  });
  const off = choice.of === proposal ? choice.off : NO_PARTIES;
  const toggle = (party: number, on: boolean) => {
    const next = new Set(off);
    if (on) next.delete(party);
    else next.add(party);
    setChoice({ of: proposal, off: next });
  };
  const { view } = proposal;
  const built = view.rows.filter((row) => !row.fixed);
  const picked = built.filter((row) => !off.has(row.party));
  const all = picked.length === built.length;
  // 一部を入れるときは、合計がいまより下がるかを見ない（いまの並びと違う枠があれば、入れられる）
  const adoptable = all
    ? proposal.adoptable
    : proposal.placed && picked.some((row) => row.members.some((id, i) => id !== row.current[i]));
  const vacancies = all ? [] : vacanciesOf(view, picked);
  const leaving = all ? [] : leavingOf(picked);
  return (
    <>
      <ProposalRows view={view} nameOf={nameOf} picked={proposal.placed ? { off, toggle } : undefined} />
      {vacancies.length > 0 && (
        <p className="optimal-party-note" role="status">
          入れると、{vacancies.map((v) => `${partyLabel(v.party)}に空きが ${v.count} つ`).join('・')}できます。
        </p>
      )}
      {leaving.length > 0 && (
        <p className="optimal-party-note" role="status">
          入れると、どの編成からも外れるニケ: {leaving.map(nameOf).join('・')}
        </p>
      )}
      {!all && picked.length > 0 && (
        <p className="optimal-party-note">一部の編成だけを入れた後の合計は、計算していません。</p>
      )}
      {adoptable ? (
        <div className="optimal-party-controls">
          <button
            type="button"
            className="optimal-party-adopt"
            onClick={() => {
              onAdoptParties(new Map(picked.map((row) => [row.party, row.members])));
              clearPartyBuild();
            }}
          >
            {all ? '全部を入れる' : '選んだ編成を入れる'}
          </button>
        </div>
      ) : (
        <p className="optimal-party-base">
          {!all
            ? picked.length === 0
              ? '入れる編成を、1 つ以上選んでください。'
              : '選んだ編成は、いまの編成と同じです。'
            : 'いまの編成より良い組は見つかりませんでした。'}
        </p>
      )}
      {proposal.placed &&
        (proposal.extended < EXTEND_LIMIT ? (
          <div className="optimal-party-controls">
            <InertButton className="party-build-extend" enabled={extendBlocked === null} onPress={onExtend}>
              さらに探す
            </InertButton>
            <span className="optimal-party-note">
              {extendBlocked ?? '同じ段のニケの並び順も試して、探索を続けます。数分かかります。'}
            </span>
          </div>
        ) : (
          <p className="optimal-party-note">これ以上の探索はありません。</p>
        ))}
      {proposal.extendError !== undefined && (
        <p className="error">「さらに探す」が止まりました（提案は、その前のままです）: {proposal.extendError}</p>
      )}
      <SearchNotes evaluated={proposal.evaluated} texts={noteTexts(proposal)} />
    </>
  );
}

/** 行のチェック（入れる編成を選ぶ）。off: チェックを外した編成 */
type Picked = { off: ReadonlySet<number>; toggle: (party: number, on: boolean) => void };

/** 提案の一覧（編成ごとのニケ・ダメージ・いまとの差）と、合計。picked: 行のチェックを出すとき */
function ProposalRows({
  view,
  nameOf,
  picked,
}: {
  view: BuildView;
  nameOf: (id: number | null) => string;
  picked?: Picked | undefined;
}) {
  return (
    <>
      <ol className="party-build-list">
        {view.rows.map((row) => (
          <ProposalRow key={row.party} row={row} nameOf={nameOf} picked={picked} />
        ))}
      </ol>
      <p className="optimal-party-base">
        合計 <strong>{formatCompact(view.total)}</strong>（いまの合計 {formatDamage(view.currentTotal)}・差{' '}
        {percentDiff(view.total, view.currentTotal)}）
      </p>
      {view.moved && <p className="optimal-party-note">下線の名前は、いまと違う枠です。</p>}
    </>
  );
}

function ProposalRow({
  row,
  nameOf,
  picked,
}: {
  row: BuildRow;
  nameOf: (id: number | null) => string;
  picked?: Picked | undefined;
}) {
  return (
    <li className="party-build-row">
      <span className="party-build-label">
        {picked !== undefined && !row.fixed ? (
          <label className="party-build-pick">
            <input
              type="checkbox"
              aria-label={`${partyLabel(row.party)}を入れる`}
              checked={!picked.off.has(row.party)}
              onChange={(e) => picked.toggle(row.party, e.currentTarget.checked)}
            />
            {partyLabel(row.party)}
          </label>
        ) : (
          partyLabel(row.party)
        )}
        {row.fixed && <span className="party-search-changed">固定</span>}
        {row.unsupported && <span className="party-search-changed">未対応あり</span>}
        {row.indirect && <span className="party-search-changed">間接あり</span>}
      </span>
      <span className="party-build-members">
        {row.members.map((id, i) => (
          <span
            key={i}
            className={id !== row.current[i] ? 'party-build-member party-build-moved' : 'party-build-member'}
          >
            {nameOf(id) || '空'}
          </span>
        ))}
      </span>
      <span className="optimal-party-total">{row.total === null ? '—' : formatCompact(row.total)}</span>
      <span className="optimal-party-diff">
        {row.fixed || row.total === null ? '—' : percentDiff(row.total, row.currentTotal)}
      </span>
    </li>
  );
}
