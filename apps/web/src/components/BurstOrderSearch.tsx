// バーストの撃つ順を自動で探す欄（BurstOrderButton.tsx のポップアップの中。plan/design-burst-order-search.md 4 節）。
// 見つけた順は、利用者が「この順を入れる」を押したときだけ編成に入れる
import type { BurstOrder } from '@nikke/core';
import { useEffect, useMemo, type Dispatch } from 'react';
import { SHORT_CYCLE, type FoundOrder, type OrderSearchResult } from '../burstOrderSearch.ts';
import { clearOrderSearch, searchKey, startOrderSearch, stopOrderSearch, useOrderSearch } from '../burstOrderStore.ts';
import type { Shown } from '../compute.ts';
import type { BurstOrderView, InputView } from '../inputView.ts';
import { usePartyBuild } from '../partySearch/buildStore.ts';
import { BURST_STEP_LABEL } from '../skillLabels.ts';
import type { TeamAction } from '../team.ts';

type Props = { inputView: InputView; shown: Shown<InputView> | null; dispatch: Dispatch<TeamAction> };

/** 編成や設定が、探し始めた時から変わったら、探索と結果を消す（ポップアップを閉じていても見張るので、ボタンの側で呼ぶ）。
 * 返すのは、変わっていてまだ消していないか（その間に古い結果を描くと、枠から消えたニケを読んで落ちる）
 */
export function useOrderSearchWatch(inputView: InputView): boolean {
  const search = useOrderSearch();
  const key = search.kind === 'idle' ? null : search.key;
  const stale = useMemo(() => key !== null && key !== searchKey(inputView.input), [key, inputView]);
  useEffect(() => {
    if (stale) clearOrderSearch();
  }, [stale]);
  return stale;
}

/** オートとの差（「オートより +1.62%」） */
function gainText(found: FoundOrder, auto: number): string {
  const percent = (found.outcome.total / auto - 1) * 100;
  return `オートより ${percent < 0 ? '−' : '+'}${Math.abs(percent).toFixed(2)}%`;
}

/** 順の書き方。短い並びは並びのまま、長い並びは、いちばん多く撃つニケのほかの番号だけを書く（「イは 3・6 回目、ほかはア」） */
export function orderText(names: readonly string[]): string {
  if (new Set(names).size === 1) return `${names[0]}だけ`;
  if (names.length <= SHORT_CYCLE) return `くり返し: ${names.join(' → ')}`;
  const at = new Map<string, number[]>();
  names.forEach((name, i) => at.set(name, [...(at.get(name) ?? []), i + 1]));
  const [most, ...others] = [...at].sort((a, b) => b[1].length - a[1].length);
  return `${others.map(([name, xs]) => `${name}は ${xs.join('・')} 回目`).join('、')}、ほかは${most![0]}（${names.length} 回でひと回り）`;
}

export function BurstOrderSearch({ inputView, shown, dispatch }: Props) {
  const state = useOrderSearch();
  const building = usePartyBuild().kind === 'running';
  const views = inputView.burstOrder.filter((v) => v.candidates.length > 1);
  if (views.length === 0) return null;
  const slotOf = (id: number) => inputView.slots.findIndex((s) => s.character?.resourceId === id);
  const start = () =>
    void startOrderSearch(
      inputView.input,
      views.map((v) => ({ step: v.step, slots: v.candidates.map((c) => slotOf(c.resourceId)) })),
    );
  const ready = shown?.source === inputView && shown.computed.ok;

  if (state.kind === 'running') {
    const { result, evaluated } = state;
    return (
      <div className="burst-order-search">
        <button type="button" className="advanced-settings-button" onClick={stopOrderSearch}>
          探すのをやめる
        </button>
        <p>
          {evaluated} 通りを計算
          {result !== null &&
            result.best.outcome.total > result.auto.total &&
            `・いまのところ ${gainText(result.best, result.auto.total)}`}
        </p>
      </div>
    );
  }
  return (
    <div className="burst-order-search">
      <button type="button" className="advanced-settings-button" disabled={!ready || building} onClick={start}>
        {state.kind === 'done' ? 'もう一度探す' : 'いちばん高い順を探す'}
      </button>
      {building && <p className="hint">最適編成計算が終わると、探せます。</p>}
      {state.kind === 'failed' && (
        <p className="error" role="alert">
          順を探せませんでした: {state.message}
        </p>
      )}
      {state.kind === 'done' && (
        <Results
          result={state.result}
          stopped={state.stopped}
          evaluated={state.evaluated}
          inputView={inputView}
          views={views}
          dispatch={dispatch}
        />
      )}
    </div>
  );
}

function Results({
  result,
  stopped,
  evaluated,
  inputView,
  views,
  dispatch,
}: {
  result: OrderSearchResult;
  stopped: boolean;
  evaluated: number;
  inputView: InputView;
  views: readonly BurstOrderView[];
  dispatch: Dispatch<TeamAction>;
}) {
  const auto = result.auto.total;
  const { best, short, current } = result;
  const nikkes = (order: BurstOrder, view: BurstOrderView) =>
    (order[view.step] ?? []).map((slot) => inputView.slots[slot]!.character!);
  const used = (order: BurstOrder) =>
    views.every(
      (v) =>
        nikkes(order, v)
          .map((c) => c.resourceId)
          .join() === v.order.map((c) => c.resourceId).join(),
    );
  const rows = [
    { title: stopped ? 'ここまででいちばん高い順' : 'いちばん高い順', found: best },
    ...(short.outcome.total === best.outcome.total ? [] : [{ title: '短いくり返しでいちばん高い順', found: short }]),
  ].filter(({ found }) => found.outcome.total > auto);
  return (
    <>
      <p role="status">
        {evaluated} 通りを計算しました{stopped && '（途中でやめました）'}。
        {rows.length === 0 && 'オートより高い順は見つかりませんでした。'}
        {current !== null && `始めた時の指定は、${gainText(current, auto)}です。`}
      </p>
      {rows.map(({ title, found }) => (
        <section key={title} className="burst-order-found" aria-label={title}>
          <p>
            <strong>{title}</strong>
            <br />
            {gainText(found, auto)}・フルバースト {found.outcome.fullBursts} 回
          </p>
          <ul>
            {views.map((v) => {
              const names = nikkes(found.order, v).map((c) => c.name.ja);
              return (
                <li key={v.step}>
                  バースト {BURST_STEP_LABEL[v.step]}・{names.length === 0 ? 'オート' : orderText(names)}
                </li>
              );
            })}
          </ul>
          {used(found.order) ? (
            <p className="hint">いま、この順を使っています。</p>
          ) : (
            <button
              type="button"
              className="advanced-settings-button"
              aria-label={`${title}を入れる`}
              onClick={() => {
                for (const v of views)
                  dispatch({
                    type: 'setBurstOrder',
                    step: v.step,
                    order: nikkes(found.order, v).map((c) => c.resourceId),
                  });
              }}
            >
              この順を入れる
            </button>
          )}
        </section>
      ))}
      {rows.length > 0 && (
        <p className="hint">
          敵のジャンプの時刻を 1 通りに決めた計算なので、数 % までの差は、実機では逆になることがあります。
        </p>
      )}
    </>
  );
}
