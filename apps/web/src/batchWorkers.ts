// まとめての計算（useBatchComputation.ts）の Worker の組。Worker（computeWorker.ts の superviseWorker）を size 本持ち、使い手に貸す。
// 使い手はいつも 1 人で、後から借りた方が使い手になる。前の使い手の札は効かなくなり、その後に返しても送っても何も起きない（最適編成計算の
// ポップアップを開いた描画では、ポップアップが借りた後に裏の計算が返す。開発中の StrictMode の「借りる → 返す → 借りる」も同じ形で受ける）。
// 使い手が替わる・返すときは、答えを待っていた Worker に取り消しを送る（Worker の中で休んでいる件を捨てる。計算を始めた件は回し切り、
// 答えは捨てる）。次の使い手は、その Worker にすぐ送ってよい（Worker は、計算中の件を回し切ってから次の件を受ける）。
// 別の使い手が借りて使い手でなくなったときと、組を捨てたとき（dispose）は、前の使い手に知らせる（revoked。自分で返したときは知らせない）。
// 答えと、Worker が止まって答えが来なくなった件は、いまの使い手に知らせる。借り手がいない間に答え・止まり・あきらめが来ても、
// Worker の状態だけを直す。作り直してもだめだった Worker（dead）は、使い手が remakeDead を呼んだときに作り直す。
// 1 件の時間は、Worker の 1 件目（立ち上げを含む。Worker を作るたびに数え直す）と、取り消した件をまだ計算しているかもしれない Worker に
// 送った件（それを待った分を含む）では知らせない。
// 最後に返してから idleMs の間借り手がいなければ Worker を全部捨て（0 なら返したときに捨てる。null なら dispose まで持つ）、次に借りるときに
// 作る（最適編成計算の組は 10 分、全編成の合計の組は 0。plan/design-optimal-party-workers.md 3.1 節・6 節）
import type { ComputeRequest, Computed } from './compute.ts';
import { superviseWorker, type SupervisedWorker } from './computeWorker.ts';

/** 使い手が受ける知らせ。slot は Worker の位置、payload は使い手が post に添えたもの */
export type BatchClient<T> = {
  /**
   * 送った件の答え（結果を受け取れなかったとき（messageerror。Worker は生きている）は失敗の結果）。ms: 送ってから受け取るまで（Worker の
   * 中で待った時間を除く）。Worker の 1 件目と、取り消した件を待ったかもしれない件と、受け取れなかった件は null
   */
  answer(slot: number, payload: T, computed: Computed, ms: number | null): void;
  /**
   * Worker が止まり、作り直した（gaveUp: false）か、あきらめた（true。その Worker はもう使えない）。payload: 送っていた件（無ければ null）。
   * その件の答えはもう来ない
   */
  stopped(slot: number, payload: T | null, reason: string, gaveUp: boolean): void;
  /**
   * 使い手でなくなった（別の使い手が借りたか、組を捨てた）。待っていた答えはもう来ない。札はもう効かない。
   * 答えを待って進む使い手（partySearch/evaluator.ts）が、待つのをやめるのに使う
   */
  revoked?(): void;
};

/** 借りた札。後から別の使い手が借りた後は、どれも何もしない（busy・waiting・post は false を返す） */
export type BatchLease<T> = {
  /** この札がいまの使い手か */
  readonly active: boolean;
  /** slot の Worker に送って、答えを待っているか */
  busy(slot: number): boolean;
  /** slot の Worker を、作り直してもだめであきらめたか */
  dead(slot: number): boolean;
  /** slot の Worker に送り、送ったかを返す（Worker を作り直すのを待っている間は false）。構造化複製できない入力は、そのまま throw する */
  post(slot: number, request: Omit<ComputeRequest, 'seq'>, payload: T): boolean;
  /** 答えを待っている件に、match に合うものがあるか */
  waiting(match: (payload: T) => boolean): boolean;
  /** あきらめた Worker を作り直す */
  remakeDead(): void;
  /** 返す */
  release(): void;
};

/** 使い手。借りるたびに作り、札の印を兼ねる */
type Holder = { client: BatchClient<unknown> };

type Slot = {
  worker: SupervisedWorker;
  dead: boolean;
  /** Worker が答えを 1 つでも返したか（1 件目の時間は、Worker の立ち上げを含む） */
  warm: boolean;
  /** 取り消した件を、Worker がまだ計算しているかもしれない（次に送る件の時間は、それを待った分を含みうる） */
  stale: boolean;
  /** 答えを待っている件（いまの使い手のもの。使い手が替わる・返すときに消す）。sentAt: Worker が待ち終える時刻（時間を知らせない件は null） */
  sent: { seq: number; payload: unknown; sentAt: number | null } | null;
};

/** 論理プロセッサーの数（navigator.hardwareConcurrency。分からなければ 2） */
function logicalProcessors(): number {
  return typeof navigator === 'undefined' ? 2 : (navigator.hardwareConcurrency ?? 2);
}

/**
 * 最適編成計算のように数百件を回すときの Worker の数。画面の分に 1 コア残して最大 8 か、論理プロセッサーの半分（物理コアの数を
 * 超えない）の大きい方で、最大 16。論理プロセッサーが 17 以下なら前者（plan/design-optimal-party-workers.md 3.2 節）
 */
export function batchWorkerCount(): number {
  const cores = logicalProcessors();
  return Math.min(16, Math.max(Math.min(8, Math.max(1, cores - 1)), Math.floor(cores / 2)));
}

export class BatchWorkers {
  readonly size: number;
  readonly #idleMs: number | null;
  /** 空: Worker を作っていない（初めて借りる前か、借り手のいない間に捨てた後） */
  #slots: Slot[] = [];
  /** いまの使い手（札の印を兼ねる。null: 借り手がいない） */
  #holder: Holder | null = null;
  #seq = 0;
  #idleTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(size: number, idleMs: number | null = null) {
    this.size = Math.max(1, size);
    this.#idleMs = idleMs;
  }

  borrow<T>(client: BatchClient<T>): BatchLease<T> {
    const holder: Holder = { client };
    const previous = this.#holder;
    this.#handOver(holder);
    previous?.client.revoked?.();
    if (this.#slots.length === 0) this.#slots = Array.from({ length: this.size }, (_, i) => this.#spawn(i));
    const mine = () => this.#holder === holder;
    return {
      get active() {
        return mine();
      },
      busy: (slot) => mine() && this.#slots[slot]!.sent !== null,
      dead: (slot) => this.#slots[slot]?.dead === true,
      post: (slot, request, payload) => mine() && this.#post(slot, request, payload),
      waiting: (match) => mine() && this.#slots.some((s) => s.sent !== null && match(s.sent.payload as T)),
      remakeDead: () => {
        if (mine()) this.#remakeDead();
      },
      release: () => {
        if (!mine()) return;
        this.#handOver(null);
        if (this.#idleMs === 0) this.#disposeWorkers();
        else if (this.#idleMs !== null) this.#idleTimer = setTimeout(() => this.#disposeWorkers(), this.#idleMs);
      },
    };
  }

  /** Worker を全部捨てる（この組を使い終えたとき。札はどれも効かなくなる） */
  dispose(): void {
    const previous = this.#holder;
    this.#holder = null;
    this.#disposeWorkers();
    previous?.client.revoked?.();
  }

  /** 使い手を替える（答えを待っている件を取り消し、捨てるのを待つタイマーを止める） */
  #handOver(holder: Holder | null) {
    clearTimeout(this.#idleTimer);
    this.#idleTimer = undefined;
    this.#cancelSent();
    this.#holder = holder;
  }

  #post(index: number, request: Omit<ComputeRequest, 'seq'>, payload: unknown): boolean {
    const slot = this.#slots[index]!;
    const seq = ++this.#seq;
    if (!slot.worker.post({ ...request, seq })) return false;
    const timed = slot.warm && !slot.stale;
    slot.sent = { seq, payload, sentAt: timed ? performance.now() + (request.delayMs ?? 0) : null };
    slot.stale = false;
    return true;
  }

  /** 答えを待っている件を取り消す（使い手が替わる・返すとき） */
  #cancelSent() {
    for (const slot of this.#slots) {
      if (slot.sent === null) continue;
      slot.sent = null;
      slot.stale = true;
      slot.worker.cancel();
    }
  }

  #remakeDead() {
    this.#slots.forEach((slot, i) => {
      if (!slot.dead) return;
      slot.worker.dispose();
      this.#slots[i] = this.#spawn(i);
    });
  }

  #disposeWorkers() {
    clearTimeout(this.#idleTimer);
    this.#idleTimer = undefined;
    for (const slot of this.#slots) slot.worker.dispose();
    this.#slots = [];
  }

  /** index の位置の Worker を作る。答えを待っている件（sent）は、いまの使い手のものだけなので、知らせはいまの使い手に渡す */
  #spawn(index: number): Slot {
    const take = () => {
      const sent = slot.sent;
      slot.sent = null;
      return sent;
    };
    const slot: Slot = {
      worker: superviseWorker({
        onMessage: (response) => {
          slot.warm = true;
          // 取り消した件の答えは捨てる
          if (slot.sent?.seq !== response.seq) return;
          const sent = take()!;
          const ms = sent.sentAt === null ? null : performance.now() - sent.sentAt;
          this.#holder?.client.answer(index, sent.payload, response.computed, ms);
        },
        onMessageError: () => {
          const sent = take();
          if (sent !== null) {
            this.#holder?.client.answer(
              index,
              sent.payload,
              { ok: false, error: '計算の結果を受け取れませんでした' },
              null,
            );
          }
        },
        onRestart: (reason) => {
          slot.warm = false;
          slot.stale = false;
          this.#holder?.client.stopped(index, take()?.payload ?? null, reason, false);
        },
        onGiveUp: (message) => {
          slot.dead = true;
          this.#holder?.client.stopped(index, take()?.payload ?? null, message, true);
        },
      }),
      dead: false,
      warm: false,
      stale: false,
      sent: null,
    };
    return slot;
  }
}

/** 最適編成計算の組を、最後に返してから捨てるまでの時間（ms。plan/design-optimal-party-workers.md 6 節） */
const OPTIMAL_WORKERS_IDLE_MS = 10 * 60 * 1000;

let optimalWorkers: BatchWorkers | null = null;

/** 最適編成計算（ポップアップと裏の計算）が借りる組。ページに 1 つで、初めて呼んだときに作る（Worker は借りたときに作る） */
export function optimalPartyWorkers(): BatchWorkers {
  optimalWorkers ??= new BatchWorkers(batchWorkerCount(), OPTIMAL_WORKERS_IDLE_MS);
  return optimalWorkers;
}

/** 最適編成計算の組を捨てる（テストの間と、開発中にこのモジュールを差し替えるとき、前の Worker を残さない） */
export function resetOptimalPartyWorkers(): void {
  optimalWorkers?.dispose();
  optimalWorkers = null;
}

import.meta.hot?.dispose(() => resetOptimalPartyWorkers());
