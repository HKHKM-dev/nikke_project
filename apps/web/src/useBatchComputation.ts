// 複数の編成の計算（全編成の合計 = usePartyTotals、最適編成計算 = OptimalPartyPanel・OptimalPartyBackground）: Worker の組（batchWorkers.ts）を
// 借り、1 件ずつ手の空いた Worker に渡す。Worker の数を渡すと、この部品だけの組を作って外れたら捨てる。組を渡すと、それを借りて外れたら返す
// （最適編成計算は、ポップアップと裏の計算が 1 つの組を使い回す）。後から別の使い手が組を借りると、この部品の計算は止まる。
// 入力が変わったら、計算中の件の答えは待って捨て、新しい入力の分を始めからやり直す（Worker に待ちの列を積まない）。
// 全部の答えが揃うまでは前の結果を出したまま computing を立てる。null の入力（空の編成・読み込み中）は計算せず、結果も null。
// 覚えている結果（ComputeCache）がある入力は計算しない（編成を切り替えた・今の編成だけ変えたときに、ほかの編成を計算し直さない）
// 覚えている結果は、入力が変わった最初の描画から出す。
// Worker が止まったときに送っていた件は、ほかの Worker（か作り直した Worker）でやり直す。同じ件で BATCH_MAX_RETRIES 回より多く止まったら、
// その件を失敗にする（Worker を落とす件を、Worker を替えて送り続けない）。作り直してもだめだった Worker（dead）は、次の計算を始めるときに作り直す。
// 渡す順（schedule.order）を受け取ると、その順に Worker へ渡す（重い件を先に回し、終わりに重い件が残って待つのを避ける。最適編成計算）。
// 順を変えても、結果は入力の位置に入れるので並びは変わらない。1 件の答えが来るまでの時間（送ってから受け取るまで。画面の側で測る）は
// schedule.onTimed で、その件の入力と組で知らせる（捨てた古い入力の件の答えも、その入力の時間として知らせる）。
// Worker の 1 件目（作り直した後も）は立ち上げの時間を含むので知らせず、前の使い手の件を計算していたかもしれない Worker の 1 件目も
// 知らせない（batchWorkers.ts）。失敗した件も知らせない。
// 結果を渡すのは全部が揃ったときの 1 回だが、まだ結果の無い件の数（remaining）は 1 件終わるたびに知らせる（計算中の表示）
import type { TeamInput } from '@nikke/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BatchWorkers } from './batchWorkers.ts';
import { errorMessage, type ComputeCache, type Computed } from './compute.ts';

type Inputs = readonly (TeamInput | null)[];
/**
 * order: 入力の位置を渡す順に並べたもの。next: order の次に見る所。retry: 止まった Worker から取り戻した件（入力の位置。先にやり直す）。
 * stops: 件ごとの、Worker が止まった回数。done: 結果を埋めた件の数（覚えていた結果・失敗も数える）
 */
type Job = {
  inputs: Inputs;
  order: readonly number[];
  results: (Computed | null)[];
  next: number;
  retry: number[];
  stops: Map<number, number>;
  done: number;
};
/** Worker に送った件（組の post に添え、答えと一緒に返ってくる） */
type Sent = { job: Job; index: number };

/** 1 つの件で Worker が止まったときに、やり直す回数の上限 */
export const BATCH_MAX_RETRIES = 1;

/** 渡す順と、1 件の時間の知らせ先（useBatchComputation の schedule） */
export type BatchSchedule = {
  /** 入力の位置を渡す順に並べたもの（入力の位置の並べ替え。入力と同じ描画で組む）。入力と数が違えば使わず、入力の順に渡す */
  order?: readonly number[];
  /** 1 件の答えが来るまでの時間（ms）を、その件の入力と組で知らせる */
  onTimed?: (input: TeamInput, ms: number) => void;
  /**
   * Worker ごとの働く割合（DUTY_MIN 以上 1 以下に収める。既定 1）。1 未満なら、1 件を返すたびに、その件にかかった時間 × (1 / duty − 1) だけ
   * 休ませる（1 つのコアに負荷を寄せず、どの Worker も同じ割合で動かす）。始めるときも、Worker ごとに少しずつずらす。
   * 休むのは Worker の中（次の件を待ち時間つきですぐ渡す。ComputeRequest の delayMs）。画面のタイマーで起こすと、ページが隠れている間に
   * 間引かれて（1 秒・1 分に 1 回）計算がほとんど進まなくなる。Worker の 1 件目は立ち上げを含むので、その後は休ませない
   */
  duty?: number;
};

/** duty が 1 未満のとき、計算を始めるときに Worker ごとにずらす間（ms。i 本目は i × これ） */
const DUTY_STAGGER_MS = 40;
/** duty の下限（0 以下だと休みが無限になる） */
const DUTY_MIN = 0.05;

function dutyOf(schedule: BatchSchedule): number {
  const duty = schedule.duty ?? 1;
  return Number.isFinite(duty) ? Math.min(1, Math.max(DUTY_MIN, duty)) : 1;
}

/** 渡す順。order が無いか入力と数が違えば（入力と別の描画で組んだもの）、入力の順 */
function orderOf(order: readonly number[] | undefined, length: number): readonly number[] {
  return order?.length === length ? order : Array.from({ length }, (_, i) => i);
}

/**
 * workers: Worker の数（この部品だけの組を作る）か、借りる組。
 * totalOnly: 総ダメージだけを計算する（compute の同じ名前の引数。最適編成計算）。スロットと注記が空の結果になる。
 * cache には内訳のある結果と鍵を分けて入れるので（ComputeCache）、内訳を読む画面と cache を共有してもよい
 */
export function useBatchComputation(
  inputs: Inputs,
  cache: ComputeCache,
  workers: number | BatchWorkers = 1,
  totalOnly = false,
  schedule: BatchSchedule = {},
): {
  results: readonly (Computed | null)[] | null;
  /** 入力ごとに、いまの入力の結果がまだ無いか（出しているのは前の結果か、何も無い） */
  pending: readonly boolean[];
  computing: boolean;
  /** いまの入力のうち、まだ結果の無い件の数（null の入力は数えない） */
  remaining: number;
} {
  const [shown, setShown] = useState<{ inputs: Inputs; results: readonly (Computed | null)[] } | null>(null);
  // 計算中の入力の、結果を埋めた件の数（1 件終わるたびに変わる。結果そのものは shown で全部揃ってから渡す）
  const [progress, setProgress] = useState<{ inputs: Inputs; done: number } | null>(null);
  const startRef = useRef<((job: Job) => void) | null>(null);
  // 渡す順と知らせ先は、Worker を作る effect の依存にしない（変わるたびに Worker を作り直さない）。最新のものを読む
  const scheduleRef = useRef(schedule);
  scheduleRef.current = schedule;

  useEffect(() => {
    let current: Job | null = null;
    let giveUpMessage = '';
    const pool = typeof workers === 'number' ? new BatchWorkers(workers) : workers;
    const slots = Array.from({ length: pool.size }, (_, i) => i);
    /** Worker ごとの、次に渡す件を Worker の中で待たせる時間（ms。schedule.duty で休ませる。渡したら 0 に戻す。前の使い手の分は持ち越さない） */
    const rest = slots.map(() => 0);

    /** 件の結果を埋めて、いまの入力の件なら終わった数を知らせる */
    const fill = (job: Job, index: number, computed: Computed) => {
      job.results[index] = computed;
      job.done++;
      if (job === current) setProgress({ inputs: job.inputs, done: job.done });
    };

    /** 次にやる件の位置（覚えている結果がある件は、その場で埋めて飛ばす）。もう無ければ undefined */
    const take = (job: Job): number | undefined => {
      const retried = job.retry.shift();
      if (retried !== undefined) return retried;
      for (; job.next < job.order.length; job.next++) {
        const index = job.order[job.next]!;
        const input = job.inputs[index];
        // 始めるときに埋めた件（覚えていた結果）は飛ばす
        if (input === null || input === undefined || job.results[index] !== null) continue;
        const hit = cache.get(input, totalOnly);
        if (hit === undefined) {
          job.next++;
          return index;
        }
        fill(job, index, hit);
      }
      return undefined;
    };

    // 止まった Worker から取り戻した 1 件を、やり直しの列に積む。同じ件で止まるのが上限を超えたら、その件を失敗にする
    const reclaim = ({ job, index }: Sent, reason: string) => {
      if (job !== current) return;
      const stops = (job.stops.get(index) ?? 0) + 1;
      job.stops.set(index, stops);
      if (stops > BATCH_MAX_RETRIES)
        fill(job, index, { ok: false, error: `この編成の計算で Worker が ${stops} 回止まりました: ${reason}` });
      else job.retry.push(index);
    };

    // 組の知らせと pump は互いを呼ぶが、知らせが来るのは借りた後
    const lease = pool.borrow<Sent>({
      answer: (slot, { job, index }, computed, ms) => {
        // 時間の分からない件（Worker の 1 件目など）の後は休ませない
        const duty = dutyOf(scheduleRef.current);
        rest[slot] = ms !== null && duty < 1 ? ms * (1 / duty - 1) : 0;
        fill(job, index, computed);
        if (computed.ok) cache.set(job.inputs[index]!, computed, totalOnly);
        pump();
        // 呼び手の記録は、次の件を送った後に呼ぶ（記録で投げても、まとめての計算は止まらない）
        if (ms !== null && computed.ok) scheduleRef.current.onTimed?.(job.inputs[index]!, ms);
      },
      unreadable: (_slot, { job, index }) => {
        fill(job, index, { ok: false, error: '計算の結果を受け取れませんでした' });
        pump();
      },
      // 止まった Worker に送った 1 件は答えが来ないので、作り直した Worker（かほかの Worker）でやり直す。あきらめた Worker の件は
      // ほかの Worker に回す（全部使えなければ pump が失敗にして終える）
      stopped: (_slot, sent, reason, gaveUp) => {
        if (gaveUp) giveUpMessage = reason;
        if (sent !== null) reclaim(sent, reason);
        pump();
      },
    });

    const pump = () => {
      if (current === null || !lease.active) return;
      const job = current;
      const allDead = slots.every((slot) => lease.dead(slot));
      let exhausted = false;
      for (const slot of slots) {
        if (lease.dead(slot)) continue;
        while (!lease.busy(slot)) {
          const index = take(job);
          if (index === undefined) {
            exhausted = true;
            break;
          }
          const delayMs = rest[slot]!;
          const request = { input: job.inputs[index]!, totalOnly, ...(delayMs > 0 ? { delayMs } : {}) };
          let sent: boolean;
          try {
            sent = lease.post(slot, request, { job, index });
          } catch (e) {
            // 構造化複製できない入力（DataCloneError）など
            fill(job, index, { ok: false, error: errorMessage(e) });
            continue;
          }
          if (!sent) {
            // この Worker は作り直しを待っている（作り直したら stopped から pump が呼ばれる）。その件はほかの Worker に回す
            job.retry.unshift(index);
            break;
          }
          rest[slot] = 0;
        }
      }
      if (allDead) {
        // 動く Worker がもう無い。残りの件は失敗にして終える
        for (let index = take(job); index !== undefined; index = take(job)) {
          fill(job, index, { ok: false, error: giveUpMessage });
        }
        exhausted = true;
      }
      if (exhausted && !lease.waiting((sent) => sent.job === job)) {
        current = null;
        setShown({ inputs: job.inputs, results: job.results });
      }
    };

    startRef.current = (job) => {
      current = job;
      // 覚えている結果は先に全部埋める（残りの数を、描画で数えた覚えていない件の数と合わせる）
      job.inputs.forEach((input, index) => {
        const hit = input === null ? undefined : cache.get(input, totalOnly);
        if (hit === undefined) return;
        job.results[index] = hit;
        job.done++;
      });
      setProgress({ inputs: job.inputs, done: job.done });
      const duty = dutyOf(scheduleRef.current);
      for (const slot of slots) if (!lease.busy(slot)) rest[slot] = duty < 1 ? slot * DUTY_STAGGER_MS : 0;
      lease.remakeDead();
      pump();
    };
    return () => {
      startRef.current = null;
      lease.release();
      if (pool !== workers) pool.dispose();
    };
  }, [cache, workers, totalOnly]);

  useEffect(() => {
    startRef.current?.({
      inputs,
      order: orderOf(scheduleRef.current.order, inputs.length),
      results: inputs.map(() => null),
      next: 0,
      retry: [],
      stops: new Map(),
      done: 0,
    });
  }, [inputs]);

  // 入力が変わった直後の描画では、覚えている結果をその場で出す（effect を待つと、前の入力の結果を別の並びに当てて描く）。
  // 覚えていない入力は、前の結果のその位置を出したまま computing を立てる
  const view = useMemo(() => {
    if (shown?.inputs === inputs) return { results: shown.results, pending: inputs.map(() => false), computing: false };
    const pending = inputs.map(() => false);
    const results = inputs.map((input, i) => {
      if (input === null) return null;
      const hit = cache.get(input, totalOnly);
      if (hit !== undefined) return hit;
      pending[i] = true;
      return shown?.results[i] ?? null;
    });
    const computing = pending.includes(true);
    return { results: shown === null && computing ? null : results, pending, computing };
  }, [shown, inputs, cache, totalOnly]);
  // 残りの数は、計算を始めた後は Worker の側で埋めた数から、始める前（入力が変わった最初の描画）は覚えていない件の数から
  const remaining = useMemo(() => {
    if (!view.computing) return 0;
    if (progress?.inputs === inputs) return inputs.filter((input) => input !== null).length - progress.done;
    return view.pending.filter(Boolean).length;
  }, [view, progress, inputs]);
  return useMemo(() => ({ ...view, remaining }), [view, remaining]);
}
