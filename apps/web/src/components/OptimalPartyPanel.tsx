// 最適編成計算（クラシック）。入れ替えるスロットを 1 つ選んで「計算」を押すと、そのスロットを、いまの編成にもほかの編成にもいない
// ニケに 1 人ずつ入れ替えて編成のダメージを計算し、いちばん大きい上位 10 人を出す（optimalParty.ts）。
// 全ニケのキャラとスキル定義を、ポップアップを開いたときに読み始める（約 200 人。候補はスロットに依らない）。計算は専用の Worker（useBatchComputation）で回し、画面の計算とは別。
// 「最適編成計算」のボタンで開くポップアップ（OptimalPartyPopover。クラシックの ClassicView が置く）の中身。
// ポップアップを閉じるとパネルが外れ、計算の途中でも Worker と表示中の結果を捨てる。計算の結果の覚えと 1 件の時間は App が持ち（memory）、
// 開き直した後やスロットを行き来したときに、同じ編成なら計算し直さない。「採用」を押しても閉じない（ほかの候補も続けて試せる）
import type { BuildMasters, BuildSnapshot, CharacterIndexEntry, EnemyPresetMaster, TeamInput } from '@nikke/core';
import { useMemo, useState } from 'react';
import { InertButton } from './InertButton.tsx';
import { Popover } from './Popover.tsx';
import { buildCalcView, type CalcDeps } from '../calcView.ts';
import { formatCompact, formatDamage } from '../format.ts';
import {
  OPTIMAL_TOP_COUNT,
  candidateEntries,
  fullBurstCandidates,
  swappedTeam,
  optimalOrder,
  topRows,
  type BurstMember,
  type OptimalPartyMemory,
} from '../optimalParty.ts';
import type { TeamState } from '../team.ts';
import { batchWorkerCount, useBatchComputation } from '../useBatchComputation.ts';
import { useCharacterCache } from '../useCharacterCache.ts';
import { slotSkillsStatus, useSkillDefinitions } from '../useSkillDefinitions.ts';

type Props = {
  team: TeamState;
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
};

/** 現在との差（％。「+12.3%」「-4.5%」） */
function percentDiff(value: number, base: number): string {
  if (base === 0) return '—';
  const p = ((value - base) / base) * 100;
  return `${p >= 0 ? '+' : ''}${p.toFixed(1)}%`;
}

export function OptimalPartyPanel({
  team,
  roster,
  index,
  otherPartyIds,
  masters,
  enemyMaster,
  baseUrl,
  memory,
  onAdopt,
}: Props) {
  // 入れ替えるスロット（選んだだけでは計算しない）と、計算を始めたスロット（null: まだ始めていない）
  const [chosen, setChosen] = useState(0);
  const [target, setTarget] = useState<number | null>(null);
  // 候補は数百通りなので、Worker を複数にして並列で回す
  const [workerCount] = useState(batchWorkerCount);

  const nameOf = (id: number | null) => index.find((c) => c.resourceId === id)?.name.ja ?? '';
  // 空のスロットにも、ニケを入れて計算できる（そのときの「現在」は、空のまま）
  const active = target !== null && target < team.slots.length ? target : null;
  const slotLabel = (i: number) => `スロット ${i + 1}（${nameOf(team.slots[i]!.resourceId) || '空'}）`;

  const candidates = useMemo(() => candidateEntries(index, team, otherPartyIds), [index, team, otherPartyIds]);
  const teamIds = useMemo(() => team.slots.map((s) => s.resourceId), [team.slots]);
  // 読むのは全ニケ（候補でない、ほかの編成のニケも）。「計算」を押す前（ポップアップを開いたとき）から読み始める。
  // 計算を待つのは候補と、いまの編成のニケだけ（status）
  const wantedIds = useMemo(
    () => [...new Set([...teamIds.filter((id) => id !== null), ...index.map((c) => c.resourceId)])],
    [teamIds, index],
  );
  // useCharacterCache の返す箱は描くたびに作り直される。表の Map（中身が変わるまで同じ）だけを以降の依存にする
  // （箱を依存にすると、描くたびに候補の入力（約 200 件）を作り直して、鍵（JSON）を作り直す）
  const loaded = useCharacterCache(wantedIds, baseUrl);
  const loadedSkills = useSkillDefinitions(wantedIds, baseUrl);
  // 計算に使う表は、いまの編成と候補のニケの読み込みの状況が変わったときだけ替える。候補でないニケ（ほかの編成のニケなど）の
  // 読み込みが計算の途中で済んでも、計算の入力を作り直さない（作り直すと、計算を始めからやり直す）。表は読んだものを足していくだけなので、
  // 状況が変わったときの表に、いまの編成と候補のニケのデータは全部入っている
  const dataKey = [...teamIds, ...candidates.map((c) => c.resourceId)]
    .map((id) =>
      id === null
        ? '-'
        : `${id}:${loaded.characters.has(id) ? 1 : 0}${loaded.errors.has(id) ? 1 : 0}:${slotSkillsStatus(loadedSkills, id).kind}`,
    )
    .join(',');
  const [data, setData] = useState({
    key: dataKey,
    characters: loaded.characters,
    errors: loaded.errors,
    skills: loadedSkills,
  });
  if (data.key !== dataKey) {
    setData({ key: dataKey, characters: loaded.characters, errors: loaded.errors, skills: loadedSkills });
  }
  const { characters: loadedCharacters, errors: characterErrors, skills } = data;

  // 読み込みの状況。キャラかスキル定義が読み込み中のものがあるうちは計算しない（スキル定義が無い・読めないニケは候補から除く）。
  // 読み込みが済んだら、入れるとフルバーストが起きなくなるニケも候補から省く（計算と同じ編成での段で見る。どの候補でも起きない編成では省かない。
  // optimalParty.ts の fullBurstCandidates）
  const status = useMemo(() => {
    const memberOf = (id: number): BurstMember | null => {
      const character = loadedCharacters.get(id);
      if (character === undefined) return null;
      const skill = slotSkillsStatus(skills, id);
      return { character, definition: skill.kind === 'ready' ? skill.definition : null };
    };
    const teamLoading = teamIds.some(
      (id) => id !== null && (!loadedCharacters.has(id) || slotSkillsStatus(skills, id).kind === 'loading'),
    );
    const teamMembers = teamIds.map((id) => (id === null ? null : memberOf(id)));
    const ready: CharacterIndexEntry[] = [];
    let loading = 0;
    let excluded = 0;
    for (const c of candidates) {
      const id = c.resourceId;
      const skill = slotSkillsStatus(skills, id);
      if (characterErrors.has(id) || skill.kind === 'undefined' || skill.kind === 'error') excluded++;
      else if (!loadedCharacters.has(id) || skill.kind === 'loading') loading++;
      else ready.push(c);
    }
    const { kept, dropped, noneFullBurst } =
      teamLoading || active === null
        ? { kept: ready, dropped: 0, noneFullBurst: false }
        : fullBurstCandidates(ready, (c) => teamMembers.map((m, i) => (i === active ? memberOf(c.resourceId) : m)));
    return { ready: kept, loading, excluded, teamLoading, dropped, noneFullBurst };
  }, [candidates, skills, loadedCharacters, characterErrors, teamIds, active]);

  const settled = active !== null && status.loading === 0 && !status.teamLoading && masters !== null;

  // 計算の入力: 先頭が「いまの編成」、続いて 1 人ずつ入れ替えた編成。渡す順（前に測った時間の長い候補から）と、
  // 入力から候補を引く表（1 件の時間を候補ごとに覚える）も、入力と一緒に組む
  const { inputs, order, candidateOf } = useMemo(() => {
    if (!settled || active === null) return { inputs: [], order: [], candidateOf: new Map<TeamInput, number>() };
    const deps = (t: TeamState): CalcDeps => ({
      characters: loadedCharacters,
      skillsStatuses: t.slots.map((s) => (s.resourceId === null ? null : slotSkillsStatus(skills, s.resourceId))),
      masters,
      enemyMaster,
    });
    const ids = status.ready.map((c) => c.resourceId);
    const built = [team, ...ids.map((id) => swappedTeam(team, roster, active, id))].map(
      (t) => buildCalcView(t, deps(t)).input,
    );
    return {
      inputs: built,
      order: optimalOrder(ids, memory.durations),
      candidateOf: new Map(ids.map((id, i) => [built[i + 1]!, id])),
    };
  }, [settled, active, team, roster, status.ready, loadedCharacters, skills, masters, enemyMaster, memory]);

  // 総ダメージしか読まないので、内訳のまとめ（simTeamResult）は作らない。1 件の時間は、その入力の候補の時間として覚える
  // （「現在」と、入力が変わって表に無い古い入力は覚えない）
  const batch = useBatchComputation(inputs, memory.results, workerCount, true, {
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
    <fieldset className="popover-group optimal-party">
      <legend>最適編成計算</legend>
      <div className="optimal-party-controls">
        <label className="field">
          入れ替えるスロット
          <select
            value={chosen}
            onChange={(e) => {
              setChosen(Number(e.target.value));
              setTarget(null);
            }}
          >
            {team.slots.map((_, i) => (
              <option key={i} value={i}>
                {slotLabel(i)}
              </option>
            ))}
          </select>
        </label>
        <InertButton className="party-optimize-run" enabled onPress={() => setTarget(chosen)}>
          計算
        </InertButton>
      </div>
      {active !== null && !done && (
        <p className="optimal-party-status" role="status">
          {masters === null
            ? '育成のデータを読み込み中…'
            : !settled
              ? `ニケのデータを読み込み中…（あと ${status.loading} 人）`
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
          {status.dropped > 0 && (
            <p className="optimal-party-note">入れるとフルバーストが起きなくなるため除いたニケ: {status.dropped} 人</p>
          )}
          {status.noneFullBurst && (
            <p className="optimal-party-note">
              どのニケを入れてもフルバーストが起きない編成なので、フルバーストが起きるかでは絞っていません。
            </p>
          )}
          <p className="optimal-party-note">
            上位 {OPTIMAL_TOP_COUNT} 人。いまの編成とほかの編成にいるニケは入れません。
          </p>
        </>
      )}
    </fieldset>
  );
}

/** 「最適編成計算」のボタンと、それで開くポップアップ（画面の上寄りの中央） */
export function OptimalPartyPopover(props: Props) {
  return (
    <Popover
      button="最適編成計算"
      buttonClassName="party-optimize-button"
      label="最適編成計算"
      align="center"
      panelClassName="optimal-party-popover"
    >
      <OptimalPartyPanel {...props} />
    </Popover>
  );
}
