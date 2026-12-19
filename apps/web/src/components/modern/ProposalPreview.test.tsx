// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProposalPreview } from '../../proposalPreview.ts';
import { ProposalPreviewBar, ProposalPreviewLabel, ProposalPreviewRow } from './ProposalPreview.tsx';

afterEach(cleanup);

const preview = (over: Partial<ProposalPreview>): ProposalPreview => ({
  source: 'saved',
  adopt: () => {},
  built: new Map([[0, [1, 2, null, null, null]]]),
  rows: new Map(),
  total: { label: '残した提案の合計', value: 120, currentTotal: 100 },
  notes: [],
  ...over,
});
const currents = [
  [1, null, null, null, null],
  [2, 3, null, null, null],
];

describe('ProposalPreviewBar（plan/design-optimal-party-build-preview.md 3.2 節）', () => {
  it('shows the total with the difference, the parties that get vacancies, the notes, and the three buttons', () => {
    const on = { onAdopt: vi.fn(), onBack: vi.fn(), onExit: vi.fn() };
    render(
      <ProposalPreviewBar preview={preview({ notes: ['値は、残した時のものです。'] })} currents={currents} {...on} />,
    );
    const bar = screen.getByRole('region', { name: '提案のプレビュー' });
    expect(bar.textContent).toContain('残した提案の合計 120');
    expect(bar.textContent).toContain('いまとの差 +20.0%');
    expect(bar.textContent).toContain('編成02に空きが 1 つ');
    expect(bar.textContent).toContain('値は、残した時のものです。');
    fireEvent.click(screen.getByRole('button', { name: '入れる' }));
    fireEvent.click(screen.getByRole('button', { name: '提案に戻る' }));
    expect(on.onAdopt).toHaveBeenCalledTimes(1);
    expect(on.onBack).toHaveBeenCalledTimes(1);
    expect(on.onExit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    expect(on.onExit).toHaveBeenCalledTimes(1);
  });

  it('shows no total for a part of the parties, and no difference when the values cannot be compared', () => {
    const on = { onAdopt: vi.fn(), onBack: vi.fn(), onExit: vi.fn() };
    const view = render(<ProposalPreviewBar preview={preview({ total: null })} currents={currents} {...on} />);
    expect(view.container.textContent).toContain('一部の編成だけを表示中（入れた後の合計は、計算していません）');
    view.rerender(
      <ProposalPreviewBar
        preview={preview({ total: { label: '残した提案の合計', value: 120, currentTotal: null } })}
        currents={currents}
        {...on}
      />,
    );
    expect(view.container.textContent).toContain('残した提案の合計 120');
    expect(view.container.textContent).not.toContain('いまとの差');
  });

  it('leaves the preview when the proposal of the search it came from is gone', () => {
    const on = { onAdopt: vi.fn(), onBack: vi.fn(), onExit: vi.fn() };
    // 探索の store は、何も探していない（提案が無い）
    render(<ProposalPreviewBar preview={preview({ source: 'build' })} currents={currents} {...on} />);
    expect(on.onExit).toHaveBeenCalledTimes(1);
    cleanup();
    on.onExit.mockClear();
    render(<ProposalPreviewBar preview={preview({ source: 'saved' })} currents={currents} {...on} />);
    expect(on.onExit).not.toHaveBeenCalled();
  });
});

describe('ProposalPreviewRow・ProposalPreviewLabel', () => {
  it('shows the members after placing without buttons, marks the slots that differ, and the value with the difference', () => {
    const row = {
      members: [1, 2, null, null, null],
      current: [1, null, null, null, null],
      total: '1.20億',
      diff: '+20.0%',
    };
    const view = render(
      <>
        <ProposalPreviewLabel partyIndex={0} active row={row} enemy={undefined} />
        <ProposalPreviewRow partyIndex={0} row={row} indexMap={new Map()} roster={null} fixedSpec={false} />
      </>,
    );
    expect(view.container.querySelector('button')).toBeNull();
    const cards = [...view.container.querySelectorAll('[role=listitem]')];
    expect(cards.map((card) => card.classList.contains('proposal-preview-moved'))).toEqual([
      false,
      true,
      false,
      false,
      false,
    ]);
    expect(cards[1]!.textContent).toContain('（変更）');
    const label = view.container.querySelector('.modern-party-row-label')!;
    expect(label.textContent).toContain('1.20億');
    expect(label.textContent).toContain('いまとの差 +20.0%');
    expect(screen.getByRole('img', { name: '編成01' })).toBeDefined();
  });
});
