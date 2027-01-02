// 保存した編成ごとの、いまの敵に対する合計ダメージ（「編成」のメニュー）。読み込んだときと同じ中身（applyFormation）を計算する
import type { BuildMasters, BuildSnapshot, CharacterIndexEntry, EnemyPresetMaster } from '@nikke/core';
import { useMemo, useState } from 'react';
import { BatchWorkers } from './batchWorkers.ts';
import { ComputeCache, type Computed } from './compute.ts';
import { partyOf, sharedSettingsOf, type PartiesState } from './parties.ts';
import { partyInputs, type PartyInput, type PartyInputDeps } from './partyTotals.ts';
import { applyFormation, formationParties, type StoredFormation } from './savedFormations.ts';
import type { TeamState } from './team.ts';
import { useBatchComputation } from './useBatchComputation.ts';
import { useCharacterCache } from './useCharacterCache.ts';
import { useSkillDefinitions } from './useSkillDefinitions.ts';

export type FormationDamageSource = {
  masters: BuildMasters | null;
  enemyMaster: EnemyPresetMaster | null;
  baseUrl: string;
};

/** 全部隊の合計。揃っていなければ 'computing'、1 部隊でも計算できなければ 'error'。読めない編成は null */
export type FormationTotal = number | 'computing' | 'error' | null;

export function formationTotal(
  inputs: readonly PartyInput[] | null,
  results: readonly (Computed | null)[],
  pending: readonly boolean[],
): FormationTotal {
  if (inputs === null) return null;
  let total = 0;
  for (const [i, p] of inputs.entries()) {
    if (p.kind === 'empty') continue;
    const computed = results[i];
    if (p.kind !== 'ready' || pending[i] || !computed) return 'computing';
    if (!computed.ok) return 'error';
    total += computed.result.totalDamage;
  }
  return total;
}

const NONE: readonly StoredFormation[] = [];
// メニューを開き直しても計算し直さないように、画面全体で持つ。画面の計算の覚え（16 件）は押し出さない
const computeCache = new ComputeCache(200);

/** source が無ければ何も計算しない */
export function useFormationTotals(
  formations: readonly StoredFormation[] | null,
  team: TeamState,
  parties: PartiesState,
  index: readonly CharacterIndexEntry[],
  roster: BuildSnapshot | null,
  source: FormationDamageSource | undefined,
): FormationTotal[] {
  const list = (source && formations) || NONE;
  const { masters = null, enemyMaster = null, baseUrl = '' } = source ?? {};
  const applied = useMemo(
    () =>
      list.map((f) => {
        const formation = formationParties(f, index, parties.mode);
        return formation && applyFormation(parties, team, formation, roster);
      }),
    [list, team, parties, index, roster],
  );
  const resourceIds = useMemo(
    () =>
      list
        .flatMap((_, i) => applied[i]?.parties.parties.concat(applied[i].team) ?? [])
        .flatMap((p) => p?.slots.map((s) => s.resourceId) ?? []),
    [list, applied],
  );
  const cache = useCharacterCache(resourceIds, baseUrl);
  const skills = useSkillDefinitions(resourceIds, baseUrl);
  const inputs = useMemo(() => {
    const deps: PartyInputDeps = {
      characters: cache.characters,
      characterErrors: cache.errors,
      skills,
      masters,
      enemyMaster,
    };
    return applied.map((next) => {
      if (!next) return null;
      // 選んでいる部隊も、ほかと同じように一覧に置いて作る
      const all = next.parties.parties.map((p, i) =>
        i === next.parties.active ? partyOf(next.team, next.parties.mode) : p,
      );
      const state = { ...next.parties, active: -1, parties: all };
      return partyInputs(state, sharedSettingsOf(next.team, next.parties.mode), deps);
    });
  }, [applied, cache.characters, cache.errors, skills, masters, enemyMaster]);
  const flat = useMemo(
    () => inputs.flatMap((ps) => ps?.map((p) => (p.kind === 'ready' ? p.input : null)) ?? []),
    [inputs],
  );
  const [workers] = useState(() => new BatchWorkers(1, 0));
  const batch = useBatchComputation(flat, computeCache, workers);
  // 読めなかったものがある編成は、その分が抜けた低い値になるので出さない
  const failed = (i: number) =>
    skills.indexError !== null ||
    applied[i]!.parties.parties.concat(applied[i]!.team).some((p) =>
      p?.slots.some(
        (s) => s.resourceId !== null && (cache.errors.has(s.resourceId) || skills.errors.has(s.resourceId)),
      ),
    );
  return inputs.map((ps, i) => {
    const from = inputs.slice(0, i).reduce((n, q) => n + (q?.length ?? 0), 0);
    const to = from + (ps?.length ?? 0);
    if (ps && failed(i)) return 'error';
    // 装備と敵のデータが読める前の値は、いまの敵への値ではない
    if (ps && (masters === null || enemyMaster === null)) return 'computing';
    return formationTotal(ps, batch.results?.slice(from, to) ?? [], batch.pending.slice(from, to));
  });
}
