// 複数の編成の計算（全編成の合計 = usePartyTotals、最適編成計算 = OptimalPartyButton）: Worker の組（batchWorkers.ts）を
// 借りて、1 件ずつ手の空いた Worker に渡し、外れたら返す。後から別の使い手が組を借りると、この部品の計算は止まる。
// 入力が変わったら、計算中の件の答えは待って捨て、新しい入力の分を始めからやり直す（Worker に待ちの列を積まない）。
// 全部の答えが揃うまでは前の結果を出したまま computing を立てる。null の入力（空の編成・読み込み中）は計算せず、結果も null。
// 覚えている結果（ComputeCache）がある入力は計算しない（編成を切り替えた・今の編成だけ変えたときに、ほかの編成を計算し直さない）
// 覚えている結果は、入力が変わった最初の描画から出す。
// 配る処理と Worker の失敗の扱い（やり直し・送れなかった件・構造化複製できない入力・全部があきらめたとき）は batchDispatch.ts。
// 作り直してもだめだった Worker（dead）は、次の計算を始めるときに作り直す。
import type { TeamInput } from '@nikke/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BatchDispatcher } from './batchDispatch.ts';
import type { BatchWorkers } from './batchWorkers.ts';
import type { ComputeCache, Computed } from './compute.ts';

type Inputs = readonly (TeamInput | null)[];
/** next: 次に見る入力の位置 */
type Job = { inputs: Inputs; results: (Computed | null)[]; next: number };

/** workers: 借りる組（batchWorkers.ts） */
export function useBatchComputation(
  inputs: Inputs,
  cache: ComputeCache,
  workers: BatchWorkers,
): {
  results: readonly (Computed | null)[] | null;
  /** 入力ごとに、いまの入力の結果がまだ無いか（出しているのは前の結果か、何も無い） */
  pending: readonly boolean[];
  computing: boolean;
} {
  const [shown, setShown] = useState<{ inputs: Inputs; results: readonly (Computed | null)[] } | null>(null);
  const startRef = useRef<((job: Job) => void) | null>(null);

  useEffect(() => {
    /** 次にやる件の位置（覚えている結果がある件は、その場で埋めて飛ばす）。もう無ければ undefined */
    const take = (job: Job): number | undefined => {
      while (job.next < job.inputs.length) {
        const index = job.next++;
        const input = job.inputs[index] ?? null;
        if (input === null) continue;
        const hit = cache.get(input);
        if (hit === undefined) return index;
        job.results[index] = hit;
      }
      return undefined;
    };

    const dispatcher = new BatchDispatcher<number>(workers);
    const { lease } = dispatcher;

    startRef.current = (job) => {
      lease.remakeDead();
      dispatcher.start({
        next: () => take(job),
        request: (index) => ({ input: job.inputs[index]! }),
        answer: (index, computed) => {
          job.results[index] = computed;
          if (computed.ok) cache.set(job.inputs[index]!, computed);
        },
        fail: (index, error) => {
          job.results[index] = { ok: false, error };
        },
        done: () => setShown({ inputs: job.inputs, results: job.results }),
      });
    };
    return () => {
      startRef.current = null;
      lease.release();
    };
  }, [cache, workers]);

  useEffect(() => {
    startRef.current?.({ inputs, results: inputs.map(() => null), next: 0 });
  }, [inputs]);

  // 入力が変わった直後の描画では、覚えている結果をその場で出す（effect を待つと、前の入力の結果を別の並びに当てて描く）。
  // 覚えていない入力は、前の結果のその位置を出したまま computing を立てる
  return useMemo(() => {
    if (shown?.inputs === inputs) return { results: shown.results, pending: inputs.map(() => false), computing: false };
    const pending = inputs.map(() => false);
    const results = inputs.map((input, i) => {
      if (input === null) return null;
      const hit = cache.get(input);
      if (hit !== undefined) return hit;
      pending[i] = true;
      return shown?.results[i] ?? null;
    });
    const computing = pending.includes(true);
    return { results: shown === null && computing ? null : results, pending, computing };
  }, [shown, inputs, cache]);
}
