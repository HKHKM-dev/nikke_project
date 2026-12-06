// 画面の計算を回す Web Worker（plan/design-unify-sim-calc.md 6.2 節）。computeWorker.ts の superviseWorker が作る
import { requestReceiver, respond, type ComputeCancel, type ComputeRequest } from './compute.ts';

// 休ませる要求は、待ってから計算する（Worker のタイマーは、ページが隠れていても画面のタイマーほど間引かれない）。
// 取り消しを受けると、待っている要求を捨てる
const receive = requestReceiver((request) => respond(request, (response) => self.postMessage(response)));
self.addEventListener('message', (e: MessageEvent<ComputeRequest | ComputeCancel>) => receive(e.data));
