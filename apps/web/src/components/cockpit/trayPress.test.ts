import { describe, expect, it } from 'vitest';
import { trayPress } from './trayPress.ts';

const slots = (...ids: (number | null)[]) => ids.map((resourceId) => ({ resourceId }));

describe('trayPress', () => {
  const parties = [slots(1, null, 3, null), slots(4, 5, 6, 7), slots(null, 8, null, null), []];

  it.each([
    ['選んでいる部隊にいるニケは、そのスロットを選ぶ', 0, 1, 3, { kind: 'select', party: 0, slotIndex: 2 }],
    ['ほかの部隊にいるニケは、その部隊のスロットを選ぶ', 0, 1, 8, { kind: 'select', party: 2, slotIndex: 1 }],
    ['選んでいるスロットが空なら、左に空きがあってもそこへ置く', 0, 3, 9, { kind: 'place', slotIndex: 3 }],
    ['選んでいるスロットが埋まっていれば、最も左の空きへ置く', 0, 2, 9, { kind: 'place', slotIndex: 1 }],
    ['空きが無ければ、置き先を待つ', 1, 0, 9, { kind: 'wait' }],
  ])('%s', (_name, active, selected, resourceId, expected) => {
    expect(trayPress(parties, active, selected, resourceId)).toEqual(expected);
  });

  it('同じニケを置けるモードでは、部隊にいるニケも、いないニケと同じに置く', () => {
    expect(trayPress([slots(1, null, 3)], 0, 0, 1, true)).toEqual({ kind: 'place', slotIndex: 1 });
    expect(trayPress([slots(1, 2, 3)], 0, 0, 1, true)).toEqual({ kind: 'wait' });
  });
});
