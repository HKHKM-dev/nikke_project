// バーストの撃つ順のボタンとポップアップ（選んでいる編成。クラシックとモダンで共通。plan/design-burst-order.md 4 節）。
// 撃てるニケが 2 人以上いる段ごとに、撃つ順を並べる。最後まで行ったら初めに戻る
import type { Dispatch } from 'react';
import type { Shown } from '../compute.ts';
import type { BurstOrderView, InputView } from '../inputView.ts';
import { partyLabel } from '../parties.ts';
import { BURST_STEP_LABEL } from '../skillLabels.ts';
import { MAX_BURST_ORDER, type TeamAction } from '../team.ts';
import { BurstOrderSearch, useOrderSearchWatch } from './BurstOrderSearch.tsx';
import { Popover } from './Popover.tsx';

type Props = {
  /** 選んでいる編成の番号（0 から） */
  party: number;
  inputView: InputView;
  shown: Shown<InputView> | null;
  dispatch: Dispatch<TeamAction>;
};

export function BurstOrderButton({ party, inputView, shown, dispatch }: Props) {
  const views = inputView.burstOrder;
  const stale = useOrderSearchWatch(inputView);
  const ordered = views.some((v) => v.order.length > 0);
  const label = `バースト順: ${ordered ? '指定あり' : 'オート'}`;
  return (
    <div className="burst-order">
      <Popover button={label} buttonClassName="advanced-settings-button" label={label} align="left">
        <div className="burst-order-panel">
          <p className="burst-order-title">{partyLabel(party)}のバースト順</p>
          {views.length === 0 && <p className="hint">同じ段階で撃てるニケが 2 人以上いると、撃つ順を指定できます。</p>}
          {views.map((view) => (
            <StepOrder key={view.step} view={view} dispatch={dispatch} />
          ))}
          {views.length > 0 && (
            <>
              <BurstSummary inputView={inputView} shown={shown} ordered={ordered} />
              <p className="hint">
                最後まで撃ったら、初めに戻ってくり返します。次のニケがクールタイムか気絶で撃てない間は、撃てるまで待ちます。
              </p>
              {!stale && <BurstOrderSearch inputView={inputView} shown={shown} dispatch={dispatch} />}
            </>
          )}
        </div>
      </Popover>
    </div>
  );
}

function StepOrder({ view, dispatch }: { view: BurstOrderView; dispatch: Dispatch<TeamAction> }) {
  const { step, candidates, order, unused } = view;
  const ids = order.map((c) => c.resourceId);
  const set = (next: number[]) => dispatch({ type: 'setBurstOrder', step, order: next });
  const stepLabel = `バースト ${BURST_STEP_LABEL[step]}`;
  return (
    <fieldset className="popover-group burst-order-step">
      <legend>{stepLabel}</legend>
      {order.length === 0 ? (
        <p className="burst-order-auto">オート（撃てるニケのうち、左のスロットから）</p>
      ) : (
        <ol className="burst-order-list" aria-label={`${stepLabel}の撃つ順`}>
          {order.map((c, i) => (
            <li key={i}>
              <button
                type="button"
                className="burst-order-entry"
                aria-label={`${i + 1} 番目の${c.name.ja}を消す`}
                onClick={() => set(ids.filter((_, k) => k !== i))}
              >
                {i + 1}. {c.name.ja} <span aria-hidden="true">✕</span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {unused && <p className="hint">前に指定した順は、撃てないニケが入っているので使っていません。</p>}
      <div className="button-row">
        {candidates.length > 1 &&
          candidates.map((c) => (
            <button
              key={c.resourceId}
              type="button"
              className="advanced-settings-button"
              disabled={order.length >= MAX_BURST_ORDER}
              aria-label={`${stepLabel}の順に${c.name.ja}を足す`}
              onClick={() => set([...ids, c.resourceId])}
            >
              ＋ {c.name.ja}
            </button>
          ))}
        {(order.length > 0 || unused) && (
          <button
            type="button"
            className="advanced-settings-button"
            aria-label={`${stepLabel}をオートに戻す`}
            onClick={() => set([])}
          >
            オートに戻す
          </button>
        )}
      </div>
    </fieldset>
  );
}

/** フルバーストの回数と、待った時間（待ちすぎてフルバーストが減ったことに気づけるように） */
function BurstSummary({ inputView, shown, ordered }: Pick<Props, 'inputView' | 'shown'> & { ordered: boolean }) {
  const computed = shown?.source === inputView ? shown.computed : null;
  // エラーの文は画面の本体が出す
  if (computed?.ok === false) return null;
  const burst = computed?.result.burst;
  if (burst === undefined) return <p className="burst-order-summary">計算中…</p>;
  const { fullBursts, chainTimeouts, orderWaitSeconds } = burst;
  return (
    <p className="burst-order-summary" role="status">
      フルバースト <strong>{fullBursts} 回</strong>
      {ordered && `・順番待ち 合計 ${orderWaitSeconds.toFixed(1)} 秒`}
      {chainTimeouts > 0 && <span className="error">・時間切れ {chainTimeouts} 回</span>}
    </p>
  );
}
