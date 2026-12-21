// 選び直し（select.ts）の Web Worker の入口。入力を 1 つ受けて、答えを 1 つ返す（buildStore.ts が、選び直しのたびに作って捨てる）
import { selectBest, type SelectRequest } from './select.ts';

self.addEventListener('message', (e: MessageEvent<SelectRequest>) => self.postMessage(selectBest(e.data)));
