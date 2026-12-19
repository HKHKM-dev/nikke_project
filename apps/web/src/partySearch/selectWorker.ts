// 選び直し（select.ts）の Web Worker の入口。入力を 1 つ受けて、答えを 1 つ返す（buildStore.ts が、選び直しのたびに作って捨てる）。
// top のある入力は、上位の組を集める走り
import { selectBest, selectTop, type SelectRequest, type SelectTopRequest } from './select.ts';

self.addEventListener('message', (e: MessageEvent<SelectRequest | SelectTopRequest>) =>
  self.postMessage('top' in e.data ? selectTop(e.data) : selectBest(e.data)),
);
