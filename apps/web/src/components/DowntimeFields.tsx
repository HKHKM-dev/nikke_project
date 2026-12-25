// ボスに撃てない時間の欄（敵情報の詳細設定。ボスとカスタムの敵。plan/design-boss-downtime-input.md 7.1 節）。
// 1 行に、開始からの秒と長さを入れる。戦闘の画面と見比べられるように、始まりの残り時間を横に出す
import type { Dispatch } from 'react';
import { MAX_DOWNTIMES, MAX_DURATION_SECONDS, type Downtime, type TeamAction } from '../team.ts';
import { IntInput } from './IntInput.tsx';

/** 足した行の初めの値 */
const NEW_DOWNTIME: Downtime = { start: 60, seconds: 10 };

/** 残り時間（分:秒） */
function remainingText(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

type Props = {
  downtimes: readonly Downtime[];
  durationSeconds: number;
  dispatch: Dispatch<TeamAction>;
};

export function DowntimeFields({ downtimes, durationSeconds, dispatch }: Props) {
  const set = (next: Downtime[]) => dispatch({ type: 'setDowntimes', downtimes: next });
  // 上限は戦闘時間にしない（戦闘時間を短くした後に欄を通るだけで、残してある行の値が丸められる）
  const max = MAX_DURATION_SECONDS;
  const patch = (index: number, fields: Partial<Downtime>) =>
    set(downtimes.map((d, i) => (i === index ? { ...d, ...fields } : d)));
  return (
    <fieldset className="popover-group">
      <legend>撃てない時間</legend>
      {downtimes.map((d, i) => (
        <div key={i} className="downtime-row">
          <label>
            <span className="visually-hidden">撃てない時間 {i + 1} の始まり</span>
            <IntInput value={d.start} min={0} max={max} onCommit={(start) => patch(i, { start })} />
          </label>
          秒から
          <label>
            <span className="visually-hidden">撃てない時間 {i + 1} の長さ</span>
            <IntInput value={d.seconds} min={1} max={max} onCommit={(seconds) => patch(i, { seconds })} />
          </label>
          秒間
          <span className="downtime-remaining">
            {d.start < durationSeconds ? `残り ${remainingText(durationSeconds - d.start)}` : '戦闘時間の後'}
          </span>
          <button
            type="button"
            className="advanced-settings-button"
            aria-label={`撃てない時間 ${i + 1} を消す`}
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
