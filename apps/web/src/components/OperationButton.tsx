// 手動の操作のボタンとポップアップ（選んでいる編成。バースト順のボタンの隣。plan/design-manual-operation.md 6.1・7.3 節）。
// いまの操作は「フルチャージを保つ」だけ。効果のあるニケが操作キャラのときと、使っていない指定が残っているときだけ出す
import type { Dispatch } from 'react';
import type { InputView } from '../inputView.ts';
import { partyLabel } from '../parties.ts';
import type { TeamAction } from '../team.ts';
import { Popover } from './Popover.tsx';

type Props = {
  /** 選んでいる編成の番号（0 から） */
  party: number;
  inputView: InputView;
  dispatch: Dispatch<TeamAction>;
};

export function OperationButton({ party, inputView, dispatch }: Props) {
  const { nikke, on, unused } = inputView.holdCharge;
  if (nikke === null && !unused) return null;
  const set = (resourceId: number | null) => dispatch({ type: 'setHoldCharge', resourceId });
  const label = `操作: ${on ? '指定あり' : 'オート'}`;
  return (
    <div className="burst-order">
      <Popover button={label} buttonClassName="advanced-settings-button" label={label} align="left">
        <div className="burst-order-panel">
          <p className="burst-order-title">{partyLabel(party)}の操作</p>
          {nikke !== null && (
            <>
              <p>
                <label>
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={(e) => set(e.currentTarget.checked ? nikke.resourceId : null)}
                  />{' '}
                  {nikke.name}のフルチャージを保つ
                </label>
              </p>
              <p className="hint">
                フルチャージを保つと起きるスキルの効果を、切れるたびに起こします。ほかの時間はオートと同じに撃ちます。最適編成計算では使いません。
              </p>
            </>
          )}
          {unused && (
            <>
              <p className="hint">前に指定したニケが操作キャラでないので、フルチャージを保つ指定は使っていません。</p>
              <button type="button" className="advanced-settings-button" onClick={() => set(null)}>
                指定を消す
              </button>
            </>
          )}
        </div>
      </Popover>
    </div>
  );
}
