// 計算の Web Worker（worker.ts）を 1 つ持ち、止まったら作り直す。画面の計算（useTeamComputation）とまとめての計算（batchWorkers.ts）が使う。
// 止まるのは、読み込みの失敗・異常終了（error イベント）と、最後に送った要求に答えが来ないとき（WORKER_HANG_MS の間。前に送った要求の
// 答えが後から届いても、見張りは解かない）。Worker を作れなかったとき（new Worker が投げた）も、止まったのと同じに扱う。
// 止まったら Worker を捨てて、少し待ってから作り直し、onRestart を呼ぶ（呼び手が、答えの来なかった要求を送り直す）。
// 作り直しが WORKER_MAX_RESTARTS 回続けて失敗したら、あきらめて onGiveUp を呼ぶ。Worker から答えが 1 つでも届けば、失敗の数は 0 に戻す
import {
  WORKER_HANG_MS,
  WORKER_MAX_RESTARTS,
  WORKER_RESTART_DELAY_MS,
  errorMessage,
  type ComputeCancel,
  type ComputeRequest,
  type ComputeResponse,
} from './compute.ts';

export type SupervisedWorker = {
  /**
   * 要求を送り、送ったかを返す。Worker を作り直すのを待っている間は送らずに false を返す（作り直したら onRestart を呼ぶ）。
   * 構造化複製できない入力は、そのまま throw する
   */
  post(request: ComputeRequest): boolean;
  /**
   * 待っている要求（delayMs）を Worker に捨てさせ、最後に送った要求の答えの見張りをやめる。計算を始めた要求の答えは届く
   * （onMessage に渡す）が、見張らない
   */
  cancel(): void;
  dispose(): void;
};

export function superviseWorker(handlers: {
  onMessage(response: ComputeResponse): void;
  /** 結果を受け取れなかった（messageerror）。Worker は生きているので、作り直さない */
  onMessageError(): void;
  /** Worker を作り直した。答えの来なかった要求を送り直す。reason: 止まった訳 */
  onRestart(reason: string): void;
  /** 作り直してもだめだった。止まったままにする */
  onGiveUp(message: string): void;
}): SupervisedWorker {
  let worker: Worker | null = null;
  let failures = 0;
  let disposed = false;
  let restartTimer: ReturnType<typeof setTimeout> | undefined;
  let hangTimer: ReturnType<typeof setTimeout> | undefined;
  /** 答えを見張っている要求の通し番号（最後に送った要求。見張っていなければ null） */
  let watched: number | null = null;

  const disarm = () => {
    clearTimeout(hangTimer);
    hangTimer = undefined;
    watched = null;
  };

  const fail = (reason: string) => {
    if (disposed) return;
    worker?.terminate();
    worker = null;
    disarm();
    failures += 1;
    if (failures > WORKER_MAX_RESTARTS) {
      handlers.onGiveUp(`計算の Worker が止まりました（画面を読み込み直してください）: ${reason}`);
      return;
    }
    restartTimer = setTimeout(() => {
      restartTimer = undefined;
      if (spawn()) handlers.onRestart(reason);
    }, WORKER_RESTART_DELAY_MS * failures);
  };

  /** Worker を作る。作れなかったら、止まったのと同じに扱って false を返す */
  const spawn = (): boolean => {
    let w: Worker;
    try {
      w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    } catch (e) {
      fail(`Worker を作れません: ${errorMessage(e)}`);
      return false;
    }
    w.addEventListener('message', (e: MessageEvent<ComputeResponse>) => {
      if (w !== worker) return;
      failures = 0;
      if (e.data.seq === watched) disarm();
      handlers.onMessage(e.data);
    });
    w.addEventListener('error', (e) => {
      if (w === worker) fail(e.message || '不明なエラー');
    });
    w.addEventListener('messageerror', () => {
      if (w === worker) handlers.onMessageError();
    });
    worker = w;
    return true;
  };
  spawn();

  return {
    post(request) {
      if (worker === null) return false;
      worker.postMessage(request);
      // 答えが来るまでの時間を測り直す（来ないまま WORKER_HANG_MS たったら止まったと見なす）
      disarm();
      // 待ってから計算する要求（delayMs）は、待つ間も足す
      const limit = WORKER_HANG_MS + (request.delayMs ?? 0);
      watched = request.seq;
      hangTimer = setTimeout(() => fail(`${limit / 1000} 秒たっても答えがありません`), limit);
      return true;
    },
    cancel() {
      if (worker === null) return;
      worker.postMessage({ cancel: true } satisfies ComputeCancel);
      disarm();
    },
    dispose() {
      disposed = true;
      clearTimeout(restartTimer);
      disarm();
      worker?.terminate();
      worker = null;
    },
  };
}
