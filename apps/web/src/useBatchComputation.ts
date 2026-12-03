// 複数の編成の計算（全編成の合計 = usePartyTotals、最適編成計算 = OptimalPartyPanel）: Web Worker（worker.ts）を workers 個持ち、1 件ずつ手の空いた Worker に渡す。
// 入力が変わったら、計算中の件の答えは待って捨て、新しい入力の分を始めからやり直す（Worker に待ちの列を積まない）。
// 全部の答えが揃うまでは前の結果を出したまま computing を立てる。null の入力（空の編成・読み込み中）は計算せず、結果も null。
// 覚えている結果（ComputeCache）がある入力は計算しない（編成を切り替えた・今の編成だけ変えたときに、ほかの編成を計算し直さない）
// 覚えている結果は、入力が変わった最初の描画から出す。
// Worker が止まったときに送っていた件は、ほかの Worker（か作り直した Worker）でやり直す。同じ件で BATCH_MAX_RETRIES 回より多く止まったら、
// その件を失敗にする（Worker を落とす件を、Worker を替えて送り続けない）。作り直してもだめだった Worker（dead）は、次の計算を始めるときに作り直す。
// 渡す順（schedule.order）を受け取ると、その順に Worker へ渡す（重い件を先に回し、終わりに重い件が残って待つのを避ける。最適編成計算）。
// 順を変えても、結果は入力の位置に入れるので並びは変わらない。1 件の答えが来るまでの時間（送ってから受け取るまで。画面の側で測る）は
// schedule.onTimed で、その件の入力と組で知らせる（捨てた古い入力の件の答えも、その入力の時間として知らせる）。
// Worker の 1 件目（作り直した後も）は立ち上げの時間を含むので知らせず、失敗した件も知らせない。
// 結果を渡すのは全部が揃ったときの 1 回だが、まだ結果の無い件の数（remaining）は 1 件終わるたびに知らせる（計算中の表示）
import type { TeamInput } from '@nikke/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { superviseWorker, type SupervisedWorker } from './computeWorker.ts';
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
type Slot = {
  worker: SupervisedWorker | null;
  inFlight: { seq: number; job: Job; index: number; sentAt: number } | null;
  dead: boolean;
  /** この Worker が 1 件目を返し終えたか（1 件目の時間は Worker の立ち上げを含むので、onTimed に渡さない） */
  warm: boolean;
  /** この時刻（performance.now()）まで次の件を渡さない（schedule.duty で休ませる） */
  restUntil: number;
};

/** 1 つの件で Worker が止まったときに、やり直す回数の上限 */
export const BATCH_MAX_RETRIES = 1;

/** 最適編成計算のように数百件を回すときの Worker の数。画面の分に 1 コア残し、最大 8 */
export function batchWorkerCount(): number {
  const cores = typeof navigator === 'undefined' ? 2 : (navigator.hardwareConcurrency ?? 2);
  return Math.min(8, Math.max(1, cores - 1));
}

/** 渡す順と、1 件の時間の知らせ先（useBatchComputation の schedule） */
export type BatchSchedule = {
  /** 入力の位置を渡す順に並べたもの（入力の位置の並べ替え。入力と同じ描画で組む）。入力と数が違えば使わず、入力の順に渡す */
  order?: readonly number[];
  /** 1 件の答えが来るまでの時間（ms）を、その件の入力と組で知らせる */
  onTimed?: (input: TeamInput, ms: number) => void;
  /**
   * Worker ごとの働く割合（0 より大きく 1 以下。既定 1）。1 未満なら、1 件を返すたびに、その件にかかった時間 × (1 / duty − 1) だけ
   * 次の件を渡さずに休ませる（1 つのコアに負荷を寄せず、どの Worker も同じ割合で動かす）。始めるときも、Worker ごとに少しずつずらす
   */
  duty?: number;
};

/** duty が 1 未満のとき、計算を始めるときに Worker ごとにずらす間（ms。i 本目は i × これ） */
const DUTY_STAGGER_MS = 40;

/** 渡す順。order が無いか入力と数が違えば（入力と別の描画で組んだもの）、入力の順 */
function orderOf(order: readonly number[] | undefined, length: number): readonly number[] {
  return order?.length === length ? order : Array.from({ length }, (_, i) => i);
}

/**
 * totalOnly: 総ダメージだけを計算する（compute の同じ名前の引数。最適編成計算）。スロットと注記が空の結果になる。
 * cache には内訳のある結果と鍵を分けて入れるので（ComputeCache）、内訳を読む画面と cache を共有してもよい
 */
export function useBatchComputation(
  inputs: Inputs,
  cache: ComputeCache,
  workers = 1,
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
    let seq = 0;
    let current: Job | null = null;
    let giveUpMessage = '';
    const slots: Slot[] = Array.from({ length: Math.max(1, workers) }, () => ({
      worker: null,
      inFlight: null,
      dead: false,
      warm: false,
      restUntil: 0,
    }));
    /** 休んでいる Worker を起こすタイマー */
    let wakeTimer: ReturnType<typeof setTimeout> | null = null;
    const wakeAt = (time: number) => {
      if (wakeTimer !== null) clearTimeout(wakeTimer);
      wakeTimer = setTimeout(
        () => {
          wakeTimer = null;
          pump();
        },
        Math.max(0, time - performance.now()),
      );
    };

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

    /** まだ渡していない件があるか（覚えている結果のある件も数える。take が埋める） */
    const hasWork = (job: Job) =>
      job.retry.length > 0 ||
      job.order.slice(job.next).some((index) => job.inputs[index] != null && job.results[index] === null);

    const pump = () => {
      if (current === null) return;
      const job = current;
      const allDead = slots.every((s) => s.dead);
      let exhausted = false;
      const now = performance.now();
      let nextWake = Infinity;
      for (const slot of slots) {
        if (slot.dead) continue;
        if (slot.inFlight === null && slot.restUntil > now) {
          nextWake = Math.min(nextWake, slot.restUntil);
          continue;
        }
        while (slot.inFlight === null) {
          const index = take(job);
          if (index === undefined) {
            exhausted = true;
            break;
          }
          const request = { seq: ++seq, input: job.inputs[index]!, totalOnly };
          let sent: boolean;
          try {
            sent = slot.worker!.post(request);
          } catch (e) {
            // 構造化複製できない入力（DataCloneError）など
            fill(job, index, { ok: false, error: errorMessage(e) });
            continue;
          }
          if (!sent) {
            // この Worker は作り直しを待っている（作り直したら onRestart から pump が呼ばれる）。その件はほかの Worker に回す
            job.retry.unshift(index);
            break;
          }
          slot.inFlight = { seq: request.seq, job, index, sentAt: performance.now() };
        }
      }
      // 休んでいる Worker があれば、起きる時刻に渡し直す。まだ渡していない件が無ければ、休みを待たずに終える
      if (nextWake !== Infinity && !exhausted) {
        if (hasWork(job)) wakeAt(nextWake);
        else exhausted = true;
      }
      if (allDead) {
        // 動く Worker がもう無い。残りの件は失敗にして終える
        for (let index = take(job); index !== undefined; index = take(job)) {
          fill(job, index, { ok: false, error: giveUpMessage });
        }
        exhausted = true;
      }
      if (exhausted && !slots.some((s) => s.inFlight?.job === job)) {
        current = null;
        setShown({ inputs: job.inputs, results: job.results });
      }
    };

    const supervise = (slot: Slot): SupervisedWorker => {
      // 動いていた 1 件を取り戻して、やり直しの列に積む。同じ件で止まるのが上限を超えたら、その件を失敗にする
      const reclaim = (reason: string) => {
        if (slot.inFlight === null) return;
        const { job, index } = slot.inFlight;
        slot.inFlight = null;
        if (job !== current) return;
        const stops = (job.stops.get(index) ?? 0) + 1;
        job.stops.set(index, stops);
        if (stops > BATCH_MAX_RETRIES)
          fill(job, index, { ok: false, error: `この編成の計算で Worker が ${stops} 回止まりました: ${reason}` });
        else job.retry.push(index);
      };
      return superviseWorker({
        onMessage: (data) => {
          if (slot.inFlight === null || data.seq !== slot.inFlight.seq) return;
          const { job, index, sentAt } = slot.inFlight;
          slot.inFlight = null;
          const ms = performance.now() - sentAt;
          const timed = slot.warm && data.computed.ok;
          slot.warm = true;
          const duty = scheduleRef.current.duty ?? 1;
          if (duty < 1) slot.restUntil = performance.now() + ms * (1 / duty - 1);
          fill(job, index, data.computed);
          if (data.computed.ok) cache.set(job.inputs[index]!, data.computed, totalOnly);
          pump();
          // 呼び手の記録は、次の件を送った後に呼ぶ（記録で投げても、まとめての計算は止まらない）
          if (timed) scheduleRef.current.onTimed?.(job.inputs[index]!, ms);
        },
        onMessageError: () => {
          if (slot.inFlight !== null)
            fill(slot.inFlight.job, slot.inFlight.index, { ok: false, error: '計算の結果を受け取れませんでした' });
          slot.inFlight = null;
          pump();
        },
        // 止まった Worker に送った 1 件は答えが来ないので、その件を取り戻して、作り直した Worker（かほかの Worker）でやり直す
        onRestart: (reason) => {
          slot.warm = false;
          reclaim(reason);
          pump();
        },
        // この Worker はもう使えない。その件はほかの Worker に回す（全部使えなければ pump が失敗にして終える）
        onGiveUp: (message) => {
          giveUpMessage = message;
          slot.dead = true;
          reclaim(message);
          pump();
        },
      });
    };
    for (const slot of slots) slot.worker = supervise(slot);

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
      const duty = scheduleRef.current.duty ?? 1;
      const startedAt = performance.now();
      slots.forEach((slot, i) => {
        slot.restUntil = duty < 1 ? startedAt + i * DUTY_STAGGER_MS : 0;
      });
      for (const slot of slots) {
        if (!slot.dead) continue;
        slot.worker?.dispose();
        slot.dead = false;
        slot.warm = false;
        slot.worker = supervise(slot);
      }
      pump();
    };
    return () => {
      startRef.current = null;
      if (wakeTimer !== null) clearTimeout(wakeTimer);
      for (const slot of slots) slot.worker?.dispose();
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
