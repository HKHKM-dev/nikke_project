import { describe, expect, it } from 'vitest';
import { previewRowsOf, type ProposalPreview } from './proposalPreview.ts';

const preview = (over: Partial<ProposalPreview>): ProposalPreview => ({
  source: 'build',
  adopt: () => {},
  built: new Map(),
  rows: new Map(),
  total: null,
  notes: [],
  ...over,
});

describe('previewRowsOf（plan/design-optimal-party-build-preview.md 3.2 節）', () => {
  const currents = [
    [1, 2, 3, null, null],
    [4, 5, null, null, null],
    [6, null, null, null, null],
  ];
  const live = [100, 50, 10];

  it('shows the placed parties with the value of the proposal, and the difference only where the members change', () => {
    const rows = previewRowsOf(
      preview({
        built: new Map([
          [0, [1, 2, 3, null, null]],
          [1, [4, 5, 7, null, null]],
        ]),
        rows: new Map([
          [0, { total: 100, currentTotal: 100 }],
          [1, { total: 75, currentTotal: 50 }],
        ]),
      }),
      currents,
      live,
    );
    expect(rows[0]).toMatchObject({ members: [1, 2, 3, null, null], diff: null });
    expect(rows[1]!.members).toEqual([4, 5, 7, null, null]);
    expect(rows[1]!.diff).toBe('+50.0%');
    // 置かない編成は、いまの並びと、いまの値
    expect(rows[2]).toMatchObject({ members: currents[2], diff: null });
    expect(rows[2]!.total).not.toBe('—');
  });

  it('empties the slots of the parties that are not placed, when their members move into a placed party', () => {
    const rows = previewRowsOf(
      preview({ built: new Map([[0, [1, 2, 3, 6, 5]]]), rows: new Map([[0, { total: 200, currentTotal: 100 }]]) }),
      currents,
      live,
    );
    expect(rows[1]).toMatchObject({ members: [4, null, null, null, null], total: '—', diff: null });
    expect(rows[2]).toMatchObject({ members: [null, null, null, null, null], total: '—', diff: null });
  });

  it('shows no difference when the values cannot be compared, and — when the proposal has no value', () => {
    const rows = previewRowsOf(
      preview({
        built: new Map([
          [0, [3, 2, 1, null, null]],
          [1, [5, 4, null, null, null]],
        ]),
        rows: new Map([
          [0, { total: 120, currentTotal: null }],
          [1, { total: null, currentTotal: 50 }],
        ]),
      }),
      currents,
      live,
    );
    expect(rows[0]!.diff).toBeNull();
    expect(rows[1]).toMatchObject({ total: '—', diff: null });
  });
});
