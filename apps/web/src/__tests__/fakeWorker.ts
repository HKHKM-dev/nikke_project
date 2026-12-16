// 計算の Worker（computeWorker.ts の new Worker）の代わり。テストが答え・異常終了・作れないことを起こす。
// installFakeWorker で Worker を差し替え、テストの後に vi.unstubAllGlobals で戻す（vitest はファイルごとに隔離しない）
import type { TeamInput } from '@nikke/core';
import { vi } from 'vitest';
import type { ComputeCancel, ComputeRequest, ComputeResponse, Computed } from '../compute.ts';

export class FakeWorker extends EventTarget {
  /** 作った順の Worker */
  static instances: FakeWorker[] = [];
  /** これが 0 より大きい間は、作ると投げる（1 回ごとに 1 減らす。Infinity ならずっと投げる） */
  static failCreates = 0;

  /** 受けた要求（取り消しは含めない） */
  readonly posted: ComputeRequest[] = [];
  /** 受けた取り消しの数 */
  cancels = 0;
  terminated = false;

  constructor() {
    super();
    if (FakeWorker.failCreates > 0) {
      FakeWorker.failCreates -= 1;
      throw new Error('Worker を作れない');
    }
    FakeWorker.instances.push(this);
  }

  postMessage(message: ComputeRequest | ComputeCancel): void {
    if ('cancel' in message) this.cancels += 1;
    else this.posted.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  /** 最後に受けた要求の入力の total（テストの入力は { total } の形） */
  get lastTotal(): number | undefined {
    return requestTotal(this.last);
  }

  /** 最後に受けた要求 */
  get last(): ComputeRequest | undefined {
    return this.posted.at(-1);
  }

  /** 要求（省くと最後に受けた要求）に答える（computed を省くと、入力の total を総ダメージにした結果） */
  reply(computed?: Computed, request: ComputeRequest = this.last!): void {
    const total = requestTotal(request) ?? 0;
    const data: ComputeResponse = {
      seq: request.seq,
      computed: computed ?? { ok: true, result: { totalDamage: total, slots: [], enemyNotes: [] } },
    };
    this.dispatchEvent(new MessageEvent('message', { data }));
  }

  /** 異常終了（error イベント） */
  crash(message = '落ちた'): void {
    this.dispatchEvent(Object.assign(new Event('error'), { message }));
  }
}

/** 入力の total（テストの入力は { total } の形） */
export function inputTotal(input: TeamInput | undefined): number | undefined {
  return (input as unknown as { total?: number } | undefined)?.total;
}

/** 要求の入力の total */
export function requestTotal(request: ComputeRequest | undefined): number | undefined {
  return inputTotal(request?.input);
}

export function installFakeWorker(): void {
  FakeWorker.instances = [];
  FakeWorker.failCreates = 0;
  vi.stubGlobal('Worker', FakeWorker);
}

/** Worker に送られた件の数（作った Worker の全部） */
export function sentCount(): number {
  return FakeWorker.instances.flatMap((w) => w.posted).length;
}

/** 動いている（止めていない）Worker */
export function liveWorkers(): FakeWorker[] {
  return FakeWorker.instances.filter((w) => !w.terminated);
}
