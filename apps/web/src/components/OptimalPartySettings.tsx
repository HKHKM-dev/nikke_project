// 右上の設定の「最適編成計算」の欄（SettingsMenu.tsx。最適編成計算のあるクラシックのときだけ出す）: 候補にするニケの
// スキルレベルの合計（育成状況があるとき。plan/design-optimal-party-trained-candidates.md 6 節）と、候補から除くニケ
// （plan/design-optimal-party-build-stage2.md 2.2 節）と、バックグラウンドで計算するか。
// 入れているときは、裏の計算（OptimalPartyBackground.tsx）の進み具合を出す。設定と進み具合は optimalBackground.ts が持つ
import type { CharacterIndexEntry } from '@nikke/core';
import {
  setOptimalBackgroundEnabled,
  setOptimalExcluded,
  setOptimalSkillTotal,
  useOptimalBackground,
  type OptimalBackgroundProgress,
} from '../optimalBackground.ts';
import { MIN_SKILL_TOTAL_RANGE } from '../optimalParty.ts';

/** 進み具合の文 */
function progressText(progress: OptimalBackgroundProgress): string | null {
  switch (progress.kind) {
    case 'empty':
      return '編成にニケがいません';
    case 'loading':
      return 'ニケのデータを読み込み中…';
    case 'paused':
      return '最適編成計算を開いている間は止めています';
    case 'searching':
      return '編成を組み直している間は止めています';
    case 'waiting':
      return '編成などの変更を待っています…';
    case 'computing':
      return `計算中… 残り ${progress.remaining} / ${progress.total} 通り`;
    case 'done':
      return `計算済み（${progress.total} 通り）`;
    case 'idle':
      return null;
  }
}

/** 候補のスキルレベルの合計の選択肢（範囲の全部） */
const SKILL_TOTAL_CHOICES = Array.from(
  { length: MIN_SKILL_TOTAL_RANGE.max - MIN_SKILL_TOTAL_RANGE.min + 1 },
  (_, i) => MIN_SKILL_TOTAL_RANGE.min + i,
);

type Props = {
  /** ニケの一覧（候補から除くニケの名前と、足す選択欄。読み込みの前は null） */
  index: readonly CharacterIndexEntry[] | null;
};

export function OptimalPartySettings({ index }: Props) {
  const { enabled, progress, minSkillTotal, excluded } = useOptimalBackground();
  const text = enabled ? progressText(progress) : null;
  const nameOf = (id: number) => index?.find((c) => c.resourceId === id)?.name.ja ?? `ID ${id}`;
  return (
    <fieldset className="popover-group">
      <legend>最適編成計算</legend>
      <label className="popover-option">
        <span>候補のスキルレベルの合計</span>
        <select value={minSkillTotal} onChange={(e) => setOptimalSkillTotal(Number(e.currentTarget.value))}>
          {SKILL_TOTAL_CHOICES.map((v) => (
            <option key={v} value={v}>
              {v} 以上
            </option>
          ))}
        </select>
      </label>
      <div className="optimal-excluded">
        <label className="popover-option">
          <span>候補から除くニケ</span>
          <select
            value=""
            onChange={(e) => {
              const id = Number(e.currentTarget.value);
              if (e.currentTarget.value !== '') setOptimalExcluded([...excluded, id]);
            }}
          >
            <option value="">ニケを足す…</option>
            {(index ?? [])
              .filter((c) => !excluded.has(c.resourceId))
              .map((c) => (
                <option key={c.resourceId} value={c.resourceId}>
                  {c.name.ja}
                </option>
              ))}
          </select>
        </label>
        {excluded.size > 0 && (
          <ul className="optimal-excluded-list" aria-label="候補から除くニケ">
            {[...excluded].map((id) => (
              <li key={id} className="optimal-excluded-item">
                <span>{nameOf(id)}</span>
                <button
                  type="button"
                  className="optimal-excluded-remove"
                  aria-label={`${nameOf(id)}を、候補から除くニケから外す`}
                  onClick={() => setOptimalExcluded([...excluded].filter((other) => other !== id))}
                >
                  外す
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <label className="popover-option">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setOptimalBackgroundEnabled(e.currentTarget.checked)}
        />
        <span>バックグラウンドで計算</span>
      </label>
      {text !== null && (
        <p className="optimal-background-status" role="status">
          {text}
        </p>
      )}
    </fieldset>
  );
}
