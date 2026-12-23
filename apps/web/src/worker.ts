// 画面の計算を回す Web Worker（plan/design-unify-sim-calc.md 6.2 節）。computeWorker.ts の superviseWorker が作る
import { respond, type ComputeRequest } from './compute.ts';

self.addEventListener('message', (e: MessageEvent<ComputeRequest>) =>
  respond(e.data, (response) => self.postMessage(response)),
);
