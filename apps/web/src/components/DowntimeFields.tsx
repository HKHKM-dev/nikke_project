// ボスにダメージが入らない・減る時間の欄（敵情報の詳細設定。ボスとカスタムの敵。plan/design-boss-downtime-input.md 7.1 節）。
// 1 行に、種類・開始からの秒・長さ（コードバリアは通る属性、受けるダメージが減る時間は防御率の増加も）を入れる。戦闘の画面と見比べられるように、始まりの残り時間を横に出す
import { ELEMENTS, ELEMENT_LABEL, type Element } from '@nikke/core';
import type { Dispatch } from 'react';
import {
  DOWNTIME_KINDS,
  DOWNTIME_KIND_LABEL,
  MAX_DOWNTIMES,
  MAX_DURATION_SECONDS,
  MAX_REDUCTION_PERCENT,
  withDowntimeKind,
  type Downtime,
  type DowntimeKind,
  type TeamAction,
} from '../team.ts';
import { IntInput } from './IntInput.tsx';

/** 足した行の初めの値 */
const NEW_DOWNTIME: Downtime = { start: 60, seconds: 10, kind: 'untargetable' };

/** 残り時間（分:秒） */
function remainingText(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

type Props = {
  downtimes: readonly Downtime[];
  /** 敵の属性（コードバリアの通る属性の初めの値に使う） */
  enemyElement: Element | null;
  durationSeconds: number;
  dispatch: Dispatch<TeamAction>;
};

export function DowntimeFields({ downtimes, enemyElement, durationSeconds, dispatch }: Props) {
  const set = (next: Downtime[]) => dispatch({ type: 'setDowntimes', downtimes: next });
  // 上限は戦闘時間にしない（戦闘時間を短くした後に欄を通るだけで、残してある行の値が丸められる）
  const max = MAX_DURATION_SECONDS;
  const replace = (index: number, row: Downtime) => set(downtimes.map((d, i) => (i === index ? row : d)));
  return (
    <fieldset className="popover-group">
      <legend>ダメージが入らない・減る時間</legend>
      {downtimes.map((d, i) => (
        <div key={i} className="downtime-row">
          <select
            aria-label={`${i + 1} 行目の種類`}
            value={d.kind}
            onChange={(e) => replace(i, withDowntimeKind(d, e.target.value as DowntimeKind, enemyElement))}
          >
            {DOWNTIME_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {DOWNTIME_KIND_LABEL[kind].name}
              </option>
            ))}
          </select>
          {d.kind === 'barrier' && (
            <label>
              通る属性{' '}
              <select
                aria-label={`${i + 1} 行目のバリアを通る属性`}
                value={d.passes}
                onChange={(e) => replace(i, { ...d, passes: e.target.value as Element })}
              >
                {ELEMENTS.map((el) => (
                  <option key={el} value={el}>
                    {ELEMENT_LABEL[el].ja}
                  </option>
                ))}
              </select>
            </label>
          )}
          {d.kind === 'damageReduction' && (
            <span>
              <label>
                防御率 <span className="visually-hidden">（{i + 1} 行目）</span>
                <IntInput
                  value={d.percent}
                  min={1}
                  max={MAX_REDUCTION_PERCENT}
                  onCommit={(percent) => replace(i, { ...d, percent })}
                />
              </label>{' '}
              % 増加（{(100 - d.percent) / 100} 倍）
            </span>
          )}
          <span className="downtime-break" />
          <label>
            <span className="visually-hidden">{i + 1} 行目の始まり</span>
            <IntInput value={d.start} min={0} max={max} onCommit={(start) => replace(i, { ...d, start })} />
          </label>
          秒から
          <label>
            <span className="visually-hidden">{i + 1} 行目の長さ</span>
            <IntInput value={d.seconds} min={1} max={max} onCommit={(seconds) => replace(i, { ...d, seconds })} />
          </label>
          秒間
          <span className="downtime-remaining">
            {d.start < durationSeconds ? `残り ${remainingText(durationSeconds - d.start)}` : '戦闘時間の後'}
          </span>
          <button
            type="button"
            className="advanced-settings-button"
            aria-label={`${i + 1} 行目を消す`}
            onClick={() => set(downtimes.filter((_, k) => k !== i))}
          >
            ×
          </button>
        </div>
      ))}
      {downtimes.length < MAX_DOWNTIMES && (
        <button
          type="button"
          className="advanced-settings-button"
          onClick={() =>
            set([...downtimes, { ...NEW_DOWNTIME, start: Math.min(NEW_DOWNTIME.start, durationSeconds - 1) }])
          }
        >
          ＋ 追加
        </button>
      )}
    </fieldset>
  );
}
