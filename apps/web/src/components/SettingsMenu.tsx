// 右上の設定のメニュー（ボタンは、クラシックでは文字「設定」、ほかの表示ではバッジ ui_window の絵。ほかの表示では表示モードと
// テーマの選択肢の前にもバッジ ui_classic・ui_modern・ui_stats と ui_light・ui_dark・ui_system を出す）。サイト全体の設定をここに置く: テーマ・表示モードの切り替え。
// 最適編成計算の「候補のスキルレベルの合計」・「候補から除くニケ」（OptimalPartySettings.tsx）も置く。最後の「デバッグ」の欄は、不具合を調べるための道具（DebugSettings.tsx）
// 一覧の並びは、クラシックはスロットの上の「並べ替え」（ClassicView）、ほかの表示はニケ一覧の「並べ替え」で選ぶ。
// 育成状況は左隣の「育成」のメニュー（AccountMenu.tsx）
import type { CharacterIndexEntry } from '@nikke/core';
import { THEME_LABEL, useTheme, type Theme } from '../theme.ts';
import { UI_MODE_LABEL, type UiMode } from '../uiMode.ts';
import { BadgeIcon } from './modern/BadgeIcon.tsx';
import { SETTING_BADGE, THEME_BADGES, UI_MODE_BADGES } from './modern/badges.ts';
import { DebugSettings } from './DebugSettings.tsx';
import { OptimalPartySettings } from './OptimalPartySettings.tsx';
import { Popover } from './Popover.tsx';

const THEMES: readonly Theme[] = ['light', 'dark', 'system'];
const UI_MODES: readonly UiMode[] = ['classic', 'modern', 'cockpit'];

type Props = {
  uiMode: UiMode;
  onSelectUiMode: (mode: UiMode) => void;
  /** ニケの一覧（最適編成計算の「候補から除くニケ」が使う。読み込みの前は null） */
  index: readonly CharacterIndexEntry[] | null;
};

export function SettingsMenu({ uiMode, onSelectUiMode, index }: Props) {
  const [theme, setTheme] = useTheme();
  return (
    <Popover
      button={uiMode !== 'classic' ? <BadgeIcon className="settings-menu-icon" name={SETTING_BADGE} /> : '設定'}
      buttonClassName={uiMode !== 'classic' ? 'settings-menu-button' : 'header-menu-button'}
      label="設定"
      align="right"
    >
      <fieldset className="popover-group">
        <legend>表示モード</legend>
        {UI_MODES.map((m) => (
          <label key={m} className="popover-option">
            <input type="radio" name="uiMode" value={m} checked={uiMode === m} onChange={() => onSelectUiMode(m)} />
            {uiMode !== 'classic' && <BadgeIcon className="settings-option-icon" name={UI_MODE_BADGES[m]} />}
            <span>{UI_MODE_LABEL[m]}</span>
          </label>
        ))}
      </fieldset>
      <fieldset className="popover-group">
        <legend>テーマ</legend>
        {THEMES.map((t) => (
          <label key={t} className="popover-option">
            <input type="radio" name="theme" value={t} checked={theme === t} onChange={() => setTheme(t)} />
            {uiMode !== 'classic' && <BadgeIcon className="settings-option-icon" name={THEME_BADGES[t]} />}
            <span>{THEME_LABEL[t]}</span>
          </label>
        ))}
      </fieldset>
      <OptimalPartySettings index={index} />
      <DebugSettings />
    </Popover>
  );
}
