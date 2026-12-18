// 探索（search.ts）の評価器: ニケの並びの一覧を受けて、編成の総ダメージの一覧を返す（plan/design-optimal-party-build-stage1.md 3.2・3.3 節）。
// Worker の組（batchWorkers.ts）を借り、手の空いた Worker に 1 件ずつ渡す（総ダメージだけの計算）。覚え（PartyMemo）にある並びは計算しない。
// Worker が止まったときに送っていた件は 1 回やり直し、それでも止まったら、その編成は計算できない（UNCOMPUTABLE）にする。
// 計算がエラーになった編成・入力を作れない編成・構造化複製できない入力も、計算できない編成にする（覚えには入れない）。
// 全部の Worker があきらめたら、待っている evaluate を失敗（PartySearchFailure）で終える。
// 止める（stop）か、組を取られる（別の使い手が借りた・組を捨てた）と、待っている evaluate は null で終わり、以後の evaluate も null を返す。
// 内訳のある計算（inspect）も、同じ組で回す（提案に出す編成の、未対応の注記を見る。覚えには入れない）
import type { TeamInput } from '@nikke/core';
import type { ScreenResult } from '../compute.ts';
import type { BatchWorkers } from '../batchWorkers.ts';
import { membersKey, membersOfKey, UNCOMPUTABLE, type Evaluate, type Members } from './search.ts';

/** 覚えの件数の上限（1 件は短い鍵と数 1 つ） */
export const PARTY_MEMO_LIMIT = 20_000;

/** 1 つの編成で Worker が止まったときに、やり直す回数の上限 */
export const EVALUATE_MAX_RETRIES = 1;

/** ニケの並び → 総ダメージの覚え。編成の値を変える条件（store.ts の値の鍵）が同じ間だけ使う。上限を超えたら、古いものから捨てる */
export class PartyMemo {
  readonly limit: number;
  /** 区分 → 並びの鍵 → 値。区分は、使った順に新しい（いちばん前が、いちばん長く値を入れず、評価器も読んでいない区分） */
  readonly #scopes = new Map<string, Map<string, number>>();
  #size = 0;

  constructor(limit = PARTY_MEMO_LIMIT) {
    this.limit = limit;
  }

  /** 全部の区分を合わせた件数 */
  get size(): number {
    return this.#size;
  }

  get(members: Members, scope = ''): number | undefined {
    return this.#scopes.get(scope)?.get(membersKey(members));
  }

  set(members: Members, total: number, scope = ''): void {
    const key = membersKey(members);
    const totals = this.#scopes.get(scope) ?? new Map<string, number>();
    this.#scopes.delete(scope);
    this.#scopes.set(scope, totals);
    if (totals.delete(key)) this.#size--;
    totals.set(key, total);
    this.#size++;
    if (this.#size <= this.limit) return;
    // いちばん長く使っていない区分の、いちばん古いものを消す
    const [oldest, old] = this.#scopes.entries().next().value!;
    old.delete(old.keys().next().value!);
    this.#size--;
    if (old.size === 0) this.#scopes.delete(oldest);
  }

  /** 区分 scope を、いちばん新しい区分にする（読むだけの探索の区分を、先に消さない） */
  touch(scope: string): void {
    const totals = this.#scopes.get(scope);
    if (totals === undefined) return;
    this.#scopes.delete(scope);
    this.#scopes.set(scope, totals);
  }

  /** 区分 scope の、覚えている編成の一覧（入れた順） */
  entries(scope = ''): { members: Members; total: number }[] {
    return [...(this.#scopes.get(scope) ?? [])].map(([key, total]) => ({ members: membersOfKey(key), total }));
  }
}

/** 全部の Worker があきらめて、計算を続けられない */
export class PartySearchFailure extends Error {}

/** 値を求める相手（敵）。scope: 覚えの区分（値を読み書きする所）。inputOf: 並びから計算の入力を作る（空の編成など、計算しないものは null） */
export type EvaluateTarget = { scope: string; inputOf: (members: Members) => TeamInput | null };

export type PartyEvaluator = {
  /** target: 相手の番号（createPartyEvaluator の targets の順。無ければ 0） */
  evaluate: (...args: [...Parameters<Evaluate>, target?: number]) => ReturnType<Evaluate>;
  /** batch の編成の、内訳のある計算の結果（batch の順。計算できない編成は null）。止められたら null */
  inspect(batch: readonly Members[], target?: number): Promise<readonly (ScreenResult | null)[] | null>;
  /** 止めて、組を返す。待っている evaluate は null で終わる */
  stop(): void;
};

type Job = { members: Members; index: number; input: TeamInput; stops: number; scope: string };
type Run = {
  totals: number[];
  /** 内訳のある計算のときの、結果の置き場（総ダメージだけの計算では null） */
  details: (ScreenResult | null)[] | null;
  /** まだ値の決まっていない件の数 */
  left: number;
  /** Worker に渡すのを待っている件 */
  queue: Job[];
  settled: () => void;
  resolve: (totals: readonly number[] | null) => void;
  reject: (error: Error) => void;
};

export function createPartyEvaluator(
  workers: BatchWorkers,
  memo: PartyMemo,
  targets: readonly EvaluateTarget[],
): PartyEvaluator {
  let run: Run | null = null;
  let closed = false;
  let giveUpReason = '計算の Worker が止まりました';
  const slots = Array.from({ length: workers.size }, (_, i) => i);

  /** 並びの計算の入力。作れない（inputOf が投げた）ときも null */
  const inputOrNull = (members: Members, target: EvaluateTarget): TeamInput | null => {
    try {
      return target.inputOf(members);
    } catch {
      return null;
    }
  };

  /** 件の値を決める。全部決まったら evaluate を終える */
  const settle = (job: Job, total: number) => {
    const r = run;
    if (r === null) return;
    r.totals[job.index] = total;
    r.left--;
    r.settled();
    if (r.left > 0) return;
    run = null;
    r.resolve(r.totals);
  };

  /** 閉じて、待っていた evaluate を返す */
  const close = (): Run | null => {
    const r = run;
    run = null;
    closed = true;
    return r;
  };

  const lease = workers.borrow<Job>({
    answer: (_slot, job, computed) => {
      const total = computed.ok && Number.isFinite(computed.result.totalDamage) ? computed.result.totalDamage : null;
      if (run !== null && run.details !== null) run.details[job.index] = computed.ok ? computed.result : null;
      else if (total !== null) memo.set(job.members, total, job.scope);
      settle(job, total ?? UNCOMPUTABLE);
      pump();
    },
    stopped: (_slot, job, reason, gaveUp) => {
      if (gaveUp) giveUpReason = reason;
      if (job !== null && run !== null) {
        job.stops++;
        if (job.stops > EVALUATE_MAX_RETRIES) settle(job, UNCOMPUTABLE);
        else run.queue.unshift(job);
      }
      pump();
    },
    revoked: () => close()?.resolve(null),
  });
  lease.remakeDead();

  /** 手の空いた Worker に、待っている件を渡す */
  function pump() {
    if (run === null) return;
    if (slots.every((slot) => lease.dead(slot))) {
      lease.release();
      close()?.reject(new PartySearchFailure(giveUpReason));
      return;
    }
    for (const slot of slots) {
      if (lease.dead(slot)) continue;
      while (run !== null && !lease.busy(slot)) {
        const job = run.queue.shift();
        if (job === undefined) return;
        let sent: boolean;
        try {
          sent = lease.post(slot, { input: job.input, totalOnly: run.details === null }, job);
        } catch {
          // 構造化複製できない入力
          settle(job, UNCOMPUTABLE);
          continue;
        }
        if (!sent) {
          // この Worker は作り直しを待っている（作り直したら stopped が来る）。その件はほかの Worker に回す
          run.queue.unshift(job);
          break;
        }
      }
    }
  }

  /** batch を Worker に配って、値を待つ。details があれば、内訳のある計算にして、結果をそこに置く（覚えは使わない） */
  const start = (
    batch: readonly Members[],
    settled: () => void,
    details: (ScreenResult | null)[] | null,
    at: number,
  ): Promise<readonly number[] | null> => {
    if (closed) return Promise.resolve(null);
    const target = targets[at];
    if (target === undefined) return Promise.reject(new RangeError(`相手 ${at} がありません`));
    const { scope } = target;
    memo.touch(scope);
    if (run !== null) return Promise.reject(new Error('前の evaluate がまだ終わっていません'));
    const totals: number[] = new Array<number>(batch.length).fill(UNCOMPUTABLE);
    const queue: Job[] = [];
    batch.forEach((members, index) => {
      const hit = details === null ? memo.get(members, scope) : undefined;
      if (hit !== undefined) {
        totals[index] = hit;
        settled();
        return;
      }
      const input = inputOrNull(members, target);
      if (input === null) settled();
      else queue.push({ members, index, input, stops: 0, scope });
    });
    if (queue.length === 0) return Promise.resolve(totals);
    return new Promise((resolve, reject) => {
      run = { totals, details, left: queue.length, queue, settled, resolve, reject };
      pump();
    });
  };

  return {
    evaluate: (batch, settled, target = 0) => start(batch, settled, null, target),
    inspect: async (batch, target = 0) => {
      const details = new Array<ScreenResult | null>(batch.length).fill(null);
      return (await start(batch, () => {}, details, target)) === null ? null : details;
    },
    stop: () => {
      lease.release();
      close()?.resolve(null);
    },
  };
}
