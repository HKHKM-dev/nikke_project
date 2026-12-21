// Worker の組（batchWorkers.ts）を借りて、件を 1 件ずつ手の空いた Worker に配る部品（React を知らない）。まとめての計算（useBatchComputation.ts）と
// 探索の評価器（partySearch/evaluator.ts）が使う（plan/design-optimal-party-build-stage1.md 3.2 節）。Worker の失敗の扱いはここに置く:
// - Worker が止まったときに送っていた件は、ほかの Worker（か作り直した Worker）でやり直す。同じ件で BATCH_MAX_RETRIES 回より多く止まったら、
//   その件を失敗にする（Worker を落とす件を、Worker を替えて送り続けない）。
// - Worker を作り直すのを待っている間（post が送らなかったとき）は、その件をほかの Worker に回す（作り直したら stopped から配り直す）。
// - 構造化複製できない入力（DataCloneError など）は、その件の失敗にする。
// - 全部の Worker があきらめたら、残りの件を失敗にして終える（allDead を渡した使い手は、そちらで扱う）。
// 配る回（start に渡す DispatchRun）は 1 つずつ。新しい回を始めると、前の回の件は配らず、止まった件もやり直さない（答えは前の回に渡す）。
import type { BatchLease, BatchWorkers } from './batchWorkers.ts';
import { errorMessage, type ComputeRequest, type Computed } from './compute.ts';

/** 1 つの件で Worker が止まったときに、やり直す回数の上限 */
export const BATCH_MAX_RETRIES = 1;

/** 1 回の配り。J: 件（同じ件は同じ値。やり直しの数を数える鍵） */
export type DispatchRun<J> = {
  /** 次に渡す件。もう無ければ undefined */
  next(): J | undefined;
  /** slot の Worker に送る中身 */
  request(job: J, slot: number): Omit<ComputeRequest, 'seq'>;
  /** slot の Worker に送れた */
  sent?(job: J, slot: number): void;
  /** 答え（batchWorkers.ts の BatchClient の answer）。この後に配り直す */
  answer(job: J, computed: Computed, ms: number | null, slot: number): void;
  /** 件を計算できなかった（やり直しの上限を超えた・構造化複製できない・全部の Worker があきらめた） */
  fail(job: J, error: string): void;
  /** 渡す件が無くなり、答えを待つ件も無い */
  done?(): void;
  /** 全部の Worker があきらめた。渡すと、残りの件を fail にせず、これを呼んで回を終える */
  allDead?(reason: string): void;
};

type Payload<J> = { run: DispatchRun<J>; job: J };

export class BatchDispatcher<J> {
  readonly lease: BatchLease<Payload<J>>;
  readonly #slots: number[];
  #run: DispatchRun<J> | null = null;
  /** いまの回の、止まった Worker から取り戻した件と、送れなかった件（先に渡す） */
  #retry: J[] = [];
  /** いまの回の、件ごとの Worker が止まった回数 */
  #stops = new Map<J, number>();
  #giveUpReason = '計算の Worker が止まりました';

  /** workers を借りる。revoked: 組を取られた（batchWorkers.ts の BatchClient の revoked） */
  constructor(workers: BatchWorkers, revoked?: () => void) {
    this.#slots = Array.from({ length: workers.size }, (_, i) => i);
    this.lease = workers.borrow<Payload<J>>({
      answer: (slot, { run, job }, computed, ms) => {
        try {
          run.answer(job, computed, ms, slot);
        } finally {
          this.pump();
        }
      },
      stopped: (_slot, payload, reason, gaveUp) => {
        if (gaveUp) this.#giveUpReason = reason;
        if (payload !== null && payload.run === this.#run) this.#reclaim(payload.job, reason);
        this.pump();
      },
      ...(revoked && { revoked }),
    });
  }

  /** 回を始める（前の回は捨てる） */
  start(run: DispatchRun<J>): void {
    this.#run = run;
    this.#retry = [];
    this.#stops = new Map();
    this.pump();
  }

  /** 止まった Worker から取り戻した件を、やり直しの列に積む。同じ件で止まるのが上限を超えたら、その件を失敗にする */
  #reclaim(job: J, reason: string) {
    const stops = (this.#stops.get(job) ?? 0) + 1;
    this.#stops.set(job, stops);
    if (stops > BATCH_MAX_RETRIES)
      this.#run!.fail(job, `この編成の計算で Worker が ${stops} 回止まりました: ${reason}`);
    else this.#retry.push(job);
  }

  #take(run: DispatchRun<J>): J | undefined {
    return this.#retry.length > 0 ? this.#retry.shift() : run.next();
  }

  /** 手の空いた Worker に件を渡す。終わったら done（か allDead）を呼ぶ */
  pump(): void {
    const run = this.#run;
    if (run === null || !this.lease.active) return;
    const lease = this.lease;
    if (this.#slots.every((slot) => lease.dead(slot))) {
      // 動く Worker がもう無い
      this.#run = null;
      if (run.allDead) return run.allDead(this.#giveUpReason);
      for (let job = this.#take(run); job !== undefined; job = this.#take(run)) run.fail(job, this.#giveUpReason);
      run.done?.();
      return;
    }
    let exhausted = false;
    for (const slot of this.#slots) {
      if (lease.dead(slot)) continue;
      while (this.#run === run && !lease.busy(slot)) {
        const job = this.#take(run);
        if (job === undefined) {
          exhausted = true;
          break;
        }
        let sent: boolean;
        try {
          sent = lease.post(slot, run.request(job, slot), { run, job });
        } catch (e) {
          run.fail(job, errorMessage(e));
          continue;
        }
        if (!sent) {
          // この Worker は作り直しを待っている（作り直したら stopped から配り直す）。その件はほかの Worker に回す
          this.#retry.unshift(job);
          break;
        }
        run.sent?.(job, slot);
      }
    }
    if (this.#run === run && exhausted && !lease.waiting((p) => p.run === run)) {
      this.#run = null;
      run.done?.();
    }
  }
}
