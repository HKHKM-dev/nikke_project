// 探索（search.ts）の評価器: ニケの並びの一覧を受けて、編成の総ダメージの一覧を返す（plan/design-optimal-party-build-stage1.md 3.2・3.3 節）。
// Worker の組（batchWorkers.ts）を借り、手の空いた Worker に 1 件ずつ渡す（総ダメージだけの計算）。覚え（PartyMemo）にある並びは計算しない。
// Worker の失敗の扱いは batchDispatch.ts。やり直しても止まった編成と構造化複製できない入力は、計算できない（UNCOMPUTABLE）にする。
// 計算がエラーになった編成・入力を作れない編成も、計算できない編成にする（覚えには入れない）。
// 全部の Worker があきらめたら、待っている evaluate を失敗（PartySearchFailure）で終える。
// 止める（stop）か、組を取られる（別の使い手が借りた・組を捨てた）と、待っている evaluate は null で終わり、以後の evaluate も null を返す
// 件の列は 3 つ: 本来の列（evaluate）、先回りの列（ahead。後で本来の順で頼まれる件を、先に求めておく）、見込みの列（hint。
// 次の枠の件を、いまの並びのまま先に求めておく）。配る順は、本来・先回り・見込み（plan/design-optimal-party-build-idle.md 6.1 節・
// plan/design-optimal-party-build-next-slot.md 6.1 節）。
// 値は、本来のまとまりが終わったときに、まとまりの並び順で覚えに入れる（選び直しは、値の同じ並びのうち先に覚えに入ったものを採るので、
// 答えの届いた順に入れると、走るたびに結果が変わる）。先回りの値と見込みの値は、本来の順で頼まれるまで覚えに入れない
import type { TeamInput } from '@nikke/core';
import { BatchDispatcher, type DispatchRun } from '../batchDispatch.ts';
import type { BatchWorkers } from '../batchWorkers.ts';
import { membersKey, membersOfKey, UNCOMPUTABLE, type Evaluate, type Members } from './search.ts';

/** 覚えの件数の上限（1 件は短い鍵と数 1 つ） */
export const PARTY_MEMO_LIMIT = 20_000;

/** ニケの並び → 総ダメージの覚え。編成の値を変える条件（buildStore.ts の値の鍵）が同じ間だけ使う。上限を超えたら、古いものから捨てる */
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
  /** target: 相手の番号（createPartyEvaluator の targets の順） */
  evaluate: Evaluate;
  ahead: {
    /** 先回りで求める。evaluate と別に、1 つずつ待てる。全部の Worker があきらめたときも null で終わる（失敗は evaluate が知らせる） */
    evaluate: Evaluate;
    /** 先回りをやめる。配っていない件は配らず、頼まれなかった値は覚えに入れない。待っている ahead.evaluate は null で終わる */
    drop(): void;
  };
  /** 止めて、組を返す。待っている evaluate は null で終わる。決まった値は、本来のまとまり・先回りの順に覚えに入れる。頼まれなかった見込みの値は入れない */
  stop(): void;
  /** 次の枠の並びを、いまの並びのまま見込みで求める。件数にも覚えにも、本来の順で頼まれるまで入れない */
  hint(batch: readonly Members[], target: number): void;
  /** 配っていない見込みの件を捨てる。計算中の件は止めない */
  dropHint(): void;
};

/** total: 決まった値（まだなら null）。specOnly: 見込みだけで、本来にも先回りにも頼まれていない */
type Job = { key: string; members: Members; target: EvaluateTarget; total: number | null; specOnly: boolean };
/** 待っている 1 回の evaluate。jobs: まとまりの順。pending: まだ値の決まっていない件 */
type Run = {
  jobs: readonly Job[];
  pending: Set<Job>;
  settled: () => void;
  resolve: (totals: readonly number[] | null) => void;
  reject: (error: Error) => void;
};
/** 件の列。queue: まだ配っていない件。open: 受け付けているか */
type Lane = { queue: Set<Job>; run: Run | null; open: boolean };

export function createPartyEvaluator(
  workers: BatchWorkers,
  memo: PartyMemo,
  targets: readonly EvaluateTarget[],
): PartyEvaluator {
  const main: Lane = { queue: new Set(), run: null, open: true };
  const ahead: Lane = { queue: new Set(), run: null, open: true };
  const spec: Lane = { queue: new Set(), run: null, open: true };
  /** 覚えに入れていない件（頼まれた順。計算できなかった件は残して、もう一方の列から頼まれても計算し直さない） */
  const jobs = new Map<string, Job>();
  /** 本来の evaluate が待っていない間に、全部の Worker があきらめたわけ（次の evaluate が知らせる） */
  let failure: PartySearchFailure | null = null;
  /** dispatcher が回の途中か */
  let dispatching = false;

  /** 値の決まった件を覚えに入れる（覚えから答えた件と、計算できなかった件は入れない） */
  const remember = (job: Job) => {
    if (job.total === null || job.total === UNCOMPUTABLE || jobs.get(job.key) !== job) return;
    memo.set(job.members, job.total, job.target.scope);
    jobs.delete(job.key);
  };

  /** 全部の値が決まっていれば、待っている evaluate を終える */
  const finish = (lane: Lane) => {
    const { run } = lane;
    if (run === null || run.pending.size > 0) return;
    lane.run = null;
    if (lane === main) run.jobs.forEach(remember);
    run.resolve(run.jobs.map((job) => job.total!));
  };

  const settle = (job: Job, total: number) => {
    job.total = total;
    for (const lane of [main, ahead]) {
      if (!lane.run?.pending.delete(job)) continue;
      lane.run.settled();
      finish(lane);
    }
  };

  /** 閉じて組を返す。待っていた本来の evaluate を返す */
  const close = (): Run | null => {
    const { run } = main;
    run?.jobs.forEach(remember);
    if (ahead.open) {
      for (const job of jobs.values()) if (!job.specOnly) remember(job);
    }
    jobs.clear();
    ahead.run?.resolve(null);
    for (const lane of [main, ahead, spec]) {
      lane.queue.clear();
      lane.run = null;
      lane.open = false;
    }
    lease.release();
    return run;
  };

  const dispatcher = new BatchDispatcher<Job>(workers, () => close()?.resolve(null));
  const { lease } = dispatcher;
  lease.remakeDead();

  const dispatch: DispatchRun<Job> = {
    next: () => {
      for (const { queue } of [main, ahead, spec]) {
        for (const job of queue) {
          queue.delete(job);
          return job;
        }
      }
      return undefined;
    },
    // 投げると fail になる
    request: ({ members, target }) => {
      const input = target.inputOf(members);
      if (input === null) throw new Error('計算しない編成です');
      return { input, totalOnly: true };
    },
    answer: (job, computed) =>
      settle(
        job,
        computed.ok && Number.isFinite(computed.result.totalDamage) ? computed.result.totalDamage : UNCOMPUTABLE,
      ),
    fail: (job) => settle(job, UNCOMPUTABLE),
    done: () => {
      dispatching = false;
    },
    allDead: (reason) => {
      const error = new PartySearchFailure(reason);
      const run = close();
      if (run === null) failure = error;
      else run.reject(error);
    },
  };

  /** 列 lane に batch を頼んで、値を待つ */
  const ask = (
    lane: Lane,
    batch: readonly Members[],
    settled: () => void,
    at: number,
  ): Promise<readonly number[] | null> => {
    if (lane === main && failure !== null) {
      const error = failure;
      failure = null;
      return Promise.reject(error);
    }
    if (!lane.open) return Promise.resolve(null);
    const target = targets[at];
    if (target === undefined) return Promise.reject(new RangeError(`相手 ${at} がありません`));
    if (lane.run !== null) return Promise.reject(new Error('前の evaluate がまだ終わっていません'));
    if (lane === main) memo.touch(target.scope);
    const asked = batch.map((members): Job => {
      const key = `${at}|${membersKey(members)}`;
      const hit = memo.get(members, target.scope);
      if (hit !== undefined) return { key, members, target, total: hit, specOnly: false };
      let job = jobs.get(key);
      if (job === undefined) {
        job = { key, members, target, total: null, specOnly: false };
        jobs.set(key, job);
        lane.queue.add(job);
      } else {
        job.specOnly = false;
        if (lane === main && (ahead.queue.delete(job) || spec.queue.delete(job))) main.queue.add(job);
        else if (lane === ahead && spec.queue.delete(job)) ahead.queue.add(job);
      }
      return job;
    });
    return new Promise((resolve, reject) => {
      lane.run = { jobs: asked, pending: new Set(asked.filter((job) => job.total === null)), settled, resolve, reject };
      for (const job of asked) if (job.total !== null) settled();
      finish(lane);
      pump();
    });
  };

  const pump = () => {
    if (dispatching) dispatcher.pump();
    else if (main.queue.size + ahead.queue.size + spec.queue.size > 0) {
      dispatching = true;
      dispatcher.start(dispatch);
    }
  };

  const hint = (batch: readonly Members[], at: number) => {
    if (!spec.open) return;
    const target = targets[at];
    if (target === undefined) return;
    for (const members of batch) {
      const key = `${at}|${membersKey(members)}`;
      if (memo.get(members, target.scope) !== undefined) continue;
      if (jobs.has(key)) continue;
      const job: Job = { key, members, target, total: null, specOnly: true };
      jobs.set(key, job);
      spec.queue.add(job);
    }
    pump();
  };

  const dropHint = () => {
    for (const job of spec.queue) if (job.specOnly && job.total === null) jobs.delete(job.key);
    spec.queue.clear();
  };

  return {
    evaluate: (batch, settled, target) => ask(main, batch, settled, target),
    hint,
    dropHint,
    ahead: {
      evaluate: (batch, settled, target) => ask(ahead, batch, settled, target),
      drop: () => {
        ahead.open = false;
        // 配らなくなる件を残すと、本来の列から頼まれたときに、値の決まらない件を待つ
        for (const job of ahead.queue) jobs.delete(job.key);
        ahead.queue.clear();
        ahead.run?.resolve(null);
        ahead.run = null;
      },
    },
    stop: () => {
      dropHint();
      spec.open = false;
      close()?.resolve(null);
    },
  };
}
