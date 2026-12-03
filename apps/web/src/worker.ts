// 画面の計算を回す Web Worker（plan/design-unify-sim-calc.md 6.2 節）。useTeamComputation.ts が作る
import { respond, type ComputeRequest } from './compute.ts';

self.addEventListener('message', (e: MessageEvent<ComputeRequest>) => {
  const request = e.data;
  const run = () => respond(request, (response) => self.postMessage(response));
  // 休ませる要求は、待ってから計算する（Worker のタイマーは、ページが隠れていても画面のタイマーほど間引かれない）
  if ((request.delayMs ?? 0) > 0) setTimeout(run, request.delayMs);
  else run();
});
