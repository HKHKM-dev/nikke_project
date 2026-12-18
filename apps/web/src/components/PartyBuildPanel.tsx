// 最適編成計算のポップアップ（OptimalPartyPanel.tsx）の「全部の編成を組む」の欄（plan/design-optimal-party-build-stage2.md 5 節）。
// 「組む」で、いまのモードの編成のうち「組み直す」にチェックのある編成を、候補のニケでまとめて組む探索（partySearch/buildStore.ts）を
// 始める。編成が敵を持つモード（ユニオンレイド）では、編成ごとに設定した敵に対して組み、行に敵を添える
// （plan/design-optimal-party-build-stage4.md 6 節）。探索はページに 1 つで、ポップアップを閉じても続き、開き直すと進み具合か提案が見える。途中でも、その時点のいちばん良い組を出す。
// 提案は、「全部を入れる」（行のチェックを外すと「選んだ編成を入れる」）を押したときだけ、チェックのある編成にまとめて置く
// （いまの編成は上書きしない。plan/design-optimal-party-build-stage2b.md 3.1 節）。終わった提案には「さらに探す」を置く（同 3.3 節）。
// 別解（PartyBuildAlternatives.tsx）の行を選ぶと、提案の表示・入れるボタン・「この提案を残す」・添える文が、その組のものに替わる。
// 候補は、1 スロットの欄と同じ絞りから、固定する編成のニケと、設定の「候補から除くニケ」を引いたもの（useOptimalParty.ts の usePartyBuildData）。
// 指定（partySearch/directives.ts。plan/design-optimal-party-build-stage2b.md 2 節）: 編成ごとの「組み直す」のチェック・枠のニケのボタン
// （押すと、その編成に固定する）・「必ず入れるニケ」の一覧・「いまの編成のニケだけで組む」のチェック（plan/design-optimal-party-build-stage3.md 3 節）。探索の間は変えられない（固定するニケは、どちらの探索の間も）。
// 「この編成を組み直す」（PartySearchPanel.tsx）が走っている間は始められない
import type { BuildMasters, BuildSnapshot, CharacterIndexEntry, EnemyPresetMaster } from '@nikke/core';
import { useMemo, useState, type ReactNode } from 'react';
import { InertButton } from './InertButton.tsx';
import { inertControlProps } from './inertControl.ts';
import { AlternativeList } from './PartyBuildAlternatives.tsx';
import { NikkePickList } from './NikkePickList.tsx';
import { PartyEnemyTag } from './PartyEnemyTag.tsx';
import { ProposalPreviewButton, ProposalRows, VacancyNote } from './PartyBuildRows.tsx';
import { SavedProposals, useProposalStamp } from './SavedProposals.tsx';
import { FixedNikkeButtons, SearchControls, SearchNotes } from './PartySearchParts.tsx';
import { nikkeName, requirableEntries } from '../optimalParty.ts';
import {
  allPartyTeams,
  membersMovingIn,
  partyEnemyLabels,
  partyLabel,
  RAID_MODE_DEFS,
  RAID_MODES,
  vacanciesOf,
  type PartiesState,
  type RaidMode,
} from '../parties.ts';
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
  type ShownBuild,
} from '../partySearch/buildStore.ts';
import {
  buildDirectivesOf,
  setNikkeRequired,
  setOwnOnly,
  setPartyFixed,
  useDirectives,
} from '../partySearch/directives.ts';
import { candidateNoteTexts, endNoteTexts } from '../partySearch/notes.ts';
import { useRunningSearch } from '../partySearch/running.ts';
import { isProposalSaved, saveProposal, useSavedProposals } from '../partySearch/savedProposals.ts';
import { isEmptyTeam, type Members } from '../partySearch/search.ts';
import { DEFAULT_CONTROLLED_SLOT, DEFAULT_SLOT_CONDITION, enemyKeyOf, type TeamState } from '../team.ts';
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
    case 'single': {
      const order = phase.order === undefined ? '' : `敵の順 ${phase.order.at + 1} / ${phase.order.total} 通り目の `;
      return `1 編成ずつ組んでいます（${order}${phase.index + 1} 編成目）`;
    }
    case 'select':
      return '計算した編成から選び直しています';
    case 'seats':
      return '並べ方を試しています';
    case 'alternatives':
      return phase.total === 0 ? '別解を調べています' : `別解を調べています（${phase.done} / ${phase.total} 編成）`;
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
function noteTexts(proposal: ShownBuild): string[] {
  const { notes, end, view } = proposal;
  const built = view.rows.filter((row) => !row.fixed);
  const fullBurst = built.filter((row) => row.fullBurst).length;
  return [
    ...endNoteTexts(end, BUILD_LIMIT, '組'),
    ...(fullBurst < built.length ? [`フルバーストが起きる編成: ${fullBurst} / ${built.length} 編成`] : []),
    ...(proposal.adoptable && !proposal.better ? ['指定を守った組なので、いまの合計よりダメージが下がります。'] : []),
    ...(notes.skillFilter.kind === 'ownOnly'
      ? ['指定: いまの編成のニケだけで組む（必ず入れるニケは、候補に入ります）']
      : []),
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
    ...(RAID_MODE_DEFS[notes.mode].partyOwnsEnemy
      ? [
          '編成ごとに設定した敵に対して組んでいます。どのボスに当てるかは、探していません。',
          'ボスの残り HP を超える分は、考えていません。',
        ]
      : []),
    ...(notes.manualCondition
      ? [
          'ボスとカスタムの敵では、射撃条件を既定（コア命中率 100%・距離ボーナスあり・弾丸命中率 100%）で計算します。コアや距離に頼る編成は、実際より大きく出ることがあります。',
        ]
      : []),
    ...(notes.bossEnemy
      ? [
          'ボスの行動・パーツ・バリア・気絶・撃てない間は、計算に入っていません。入れた後に、未対応の一覧で確かめられます。',
        ]
      : []),
    '生存・ギミックへの対応・操作の難しさは測っていません。',
  ];
}

/** 必ず入れるニケを足す・外す（モードごとに、同じ関数） */
const requiredHandlers = Object.fromEntries(
  RAID_MODES.map((mode) => [
    mode,
    {
      add: (id: number) => setNikkeRequired(mode, id, true),
      remove: (id: number) => setNikkeRequired(mode, id, false),
    },
  ]),
) as Record<RaidMode, { add: (id: number) => void; remove: (id: number) => void }>;

export function PartyBuildPanel({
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
  const { mode } = parties;
  const directives = useDirectives(mode);
  const { fixedParties: fixed, required, ownOnly } = directives;
  const other = useRunningSearch() === 'party';
  const teams = useMemo(() => allPartyTeams(parties, team), [parties, team]);
  const currents = useMemo(() => teams.map((t): Members => t.slots.map((s) => s.resourceId)), [teams]);
  const data = usePartyBuildData(teams, fixed, required, index, baseUrl, roster, minSkillTotal, excluded, ownOnly);
  const status = useMemo(() => candidateLoadStatus(data), [data]);
  const settled = optimalSlotSettled(status, masters);
  const nameOf = (id: number | null) => nikkeName(index, id);
  // いまの編成に当てた指定と、必ず入れるニケに選べるニケ
  const applied = useMemo(() => buildDirectivesOf(directives, currents), [directives, currents]);
  const rebuilt = applied.rebuild.map((i) => teams[i]!);
  const resets = rebuilt.some(hasResetValues);
  const requirable = useMemo(() => requirableEntries(index, teams, roster, excluded), [index, teams, roster, excluded]);
  const requiredIds = useMemo(() => [...required], [required]);
  // 編成ごとの、計算に使う敵の鍵と、行に添える敵（編成が敵を持つモードだけ）
  const enemyKeys = useMemo(() => teams.map((t) => enemyKeyOf(t, enemyMaster)), [teams, enemyMaster]);
  const enemies = useMemo(() => partyEnemyLabels(parties, team, enemyMaster), [parties, team, enemyMaster]);
  /** 必ず入れるニケのうち、スキル定義が無い・読めないもの（読み込みが済んでから見る） */
  const unreadable = applied.required.filter((id) => !status.ready.some((c) => c.resourceId === id));
  /** 始められない訳（始められるなら null） */
  const blockedReason = (): string | null => {
    if (other) return '「この編成を組み直す」の計算が終わるまで使えません。';
    if (masters === null) return '育成のデータを読み込み中…';
    if (!settled) return loadingText(status);
    if (rebuilt.length === 0) return '組み直す編成を、1 つ以上選んでください。';
    if (status.ready.length === 0) {
      const none = ownOnly && applied.required.length === 0 && applied.rebuild.every((i) => isEmptyTeam(currents[i]!));
      return none ? '組み直す編成に、ニケがいません。' : '組めるニケがいません。';
    }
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
      },
    });
  };

  const stampOf = useProposalStamp(teams, parties.mode, team, roster, masters !== null, enemyMaster);
  const running = build.kind === 'running';
  return (
    <fieldset className="popover-group optimal-party party-search party-build">
      <legend>全部の編成を組む</legend>
      <p className="optimal-party-note party-search-lead">
        候補のニケで、編成をまとめて組みます。数分かかります。途中で止めても、そこまでの結果を使えます。
        {enemies !== null && ' 編成ごとに設定した敵に対して組みます（どのボスに当てるかは、探しません）。'}
      </p>
      <div className="party-build-targets" role="group" aria-label="組み直す編成">
        <span>組み直す編成</span>
        {teams.map((_, i) => (
          <div key={i} className="party-build-target-row">
            <label className="party-build-target">
              <input
                type="checkbox"
                checked={!fixed.has(i)}
                {...inertControlProps(running)}
                onChange={(e) => !running && setPartyFixed(mode, i, !e.currentTarget.checked)}
              />
              {partyLabel(i)}
            </label>
            {enemies !== null && <PartyEnemyTag enemy={enemies[i]!} />}
            <FixedNikkeButtons
              mode={mode}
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
      <div className="optimal-party-controls">
        <label className="party-build-target">
          <input
            type="checkbox"
            checked={ownOnly}
            {...inertControlProps(running)}
            onChange={(e) => !running && setOwnOnly(mode, e.currentTarget.checked)}
          />
          いまの編成のニケだけで組む
        </label>
        <span className="optimal-party-note">必ず入れるニケも、候補に入ります。</span>
      </div>
      <NikkePickList
        label="必ず入れるニケ"
        ids={requiredIds}
        choices={requirable}
        index={index}
        onAdd={requiredHandlers[mode].add}
        onRemove={requiredHandlers[mode].remove}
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
          {build.view !== null && <ProposalRows view={build.view} index={index} />}
        </>
      )}
      {build.kind === 'failed' && <p className="error">{build.message}</p>}
      {build.kind === 'done' && (
        <DoneProposal
          proposal={build.proposal}
          index={index}
          extendBlocked={blocked}
          onExtend={() => launch(extendPartyBuild)}
          stamp={stampOf(build.proposal.view.rows)}
          onAdoptParties={onAdoptParties}
        />
      )}
      <SavedProposals
        teams={teams}
        currents={currents}
        index={index}
        totals={totals}
        totalsPending={totalsPending}
        stampOf={stampOf}
        mode={parties.mode}
        enemyKeys={enemyMaster === null ? null : enemyKeys}
        enemies={enemies}
        onAdoptParties={onAdoptParties}
      />
    </fieldset>
  );
}

const NO_PARTIES: ReadonlySet<number> = new Set();

/** 選んだ編成だけを入れると、どの編成からもいなくなるニケ（選んだ編成のいまのニケのうち、選んだ編成の提案にいないもの） */
function leavingOf(picked: readonly BuildRow[]): number[] {
  const staying = membersMovingIn(picked.map((row) => row.members));
  return picked.flatMap((row) => row.current.filter((id): id is number => id !== null && !staying.has(id)));
}

type DoneProps = {
  proposal: BuildProposal;
  index: readonly CharacterIndexEntry[];
  /** 「さらに探す」を始められない訳（始められるなら null） */
  extendBlocked: string | null;
  onExtend: () => void;
  /** いまの値の条件の要約（「この提案を残す」で、一緒に残す） */
  stamp: string;
  onAdoptParties: Props['onAdoptParties'];
};

/** 終わった提案と、別解の一覧。別解を選ぶと、その組を提案の形で出す */
function DoneProposal(props: DoneProps) {
  const { proposal } = props;
  // 見ている組（0: 提案。1 から: 別解）。提案が替わったら、提案に戻す
  const [seen, setSeen] = useState<{ of: BuildProposal; at: number }>({ of: proposal, at: 0 });
  const at = seen.of === proposal ? seen.at : 0;
  const shown = useMemo(
    (): ShownBuild => (at === 0 ? proposal : { ...proposal, ...proposal.alternatives[at - 1]! }),
    [proposal, at],
  );
  return (
    <ShownProposal {...props} proposal={shown} alternative={at > 0}>
      <AlternativeList
        proposal={proposal}
        at={at}
        onPick={(next) => setSeen({ of: proposal, at: next })}
        nameOf={(id) => nikkeName(props.index, id)}
      />
    </ShownProposal>
  );
}

/** 1 つの組（提案か、選んだ別解）: 行のチェック・入れるボタン・「さらに探す」・添える文。children: 一覧と合計の下に置くもの */
function ShownProposal({
  proposal,
  index,
  extendBlocked,
  onExtend,
  stamp,
  onAdoptParties,
  alternative,
  children,
}: Omit<DoneProps, 'proposal'> & {
  proposal: ShownBuild;
  /** 別解を出しているか */
  alternative: boolean;
  children: ReactNode;
}) {
  // チェックを外した編成（提案が替わったら、全部にチェックのある形に戻す）
  const [choice, setChoice] = useState<{ of: ShownBuild; off: ReadonlySet<number> }>({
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
  const placing = new Map(picked.map((row) => [row.party, row.members]));
  const vacancies = all
    ? []
    : vacanciesOf(
        view.rows.map((row) => row.current),
        placing,
      );
  const savedList = useSavedProposals();
  const isSaved = useMemo(() => isProposalSaved(proposal, stamp, savedList), [proposal, stamp, savedList]);
  const leaving = all ? [] : leavingOf(picked);
  const adopt = () => {
    onAdoptParties(placing);
    clearPartyBuild();
  };
  const leavingNote =
    leaving.length === 0
      ? null
      : `入れると、どの編成からも外れるニケ: ${leaving.map((id) => nikkeName(index, id)).join('・')}`;
  return (
    <>
      <ProposalRows view={view} index={index} picked={proposal.placed ? { off, toggle } : undefined} />
      {children}
      <VacancyNote vacancies={vacancies} />
      {leavingNote !== null && (
        <p className="optimal-party-note" role="status">
          {leavingNote}
        </p>
      )}
      {!all && picked.length > 0 && (
        <p className="optimal-party-note">一部の編成だけを入れた後の合計は、計算していません。</p>
      )}
      {adoptable ? (
        <div className="optimal-party-controls">
          <button type="button" className="optimal-party-adopt" onClick={adopt}>
            {all ? '全部を入れる' : '選んだ編成を入れる'}
          </button>
          <ProposalPreviewButton
            preview={() => ({
              source: 'build',
              adopt,
              built: placing,
              rows: new Map(picked.map((row) => [row.party, row])),
              total: all ? { label: '提案の合計', value: view.total, currentTotal: view.currentTotal } : null,
              notes: leavingNote === null ? [] : [leavingNote],
            })}
          />
        </div>
      ) : (
        <p className="optimal-party-base">
          {!all
            ? picked.length === 0
              ? '入れる編成を、1 つ以上選んでください。'
              : '選んだ編成は、いまの編成と同じです。'
            : alternative
              ? 'この組の合計は、いまの合計より大きくないので、全部は入れられません（行のチェックを外すと、選んだ編成を入れられます）。'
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
      {proposal.placed && (
        <div className="optimal-party-controls">
          <InertButton className="party-build-save" enabled={!isSaved} onPress={() => saveProposal(proposal, stamp)}>
            この提案を残す
          </InertButton>
          <span className="optimal-party-note">
            {isSaved
              ? '下の「残した提案」に残しました。'
              : '指定や候補を変えて組み直しても消えない一覧に残します（見比べるため）。'}
          </span>
        </div>
      )}
      {proposal.extendError !== undefined && (
        <p className="error">「さらに探す」が止まりました（提案は、その前のままです）: {proposal.extendError}</p>
      )}
      <SearchNotes evaluated={proposal.evaluated} texts={noteTexts(proposal)} />
    </>
  );
}
