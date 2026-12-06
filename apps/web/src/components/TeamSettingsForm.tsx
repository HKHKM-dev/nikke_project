import { ELEMENTS, ELEMENT_LABEL, FIXED_SPEC_LEVEL, type Element, type EnemyInput } from '@nikke/core';
import type { Dispatch } from 'react';
import type { RosterCommonGrowth } from '../roster.ts';
import { emptyConsole, sameConsole, type ConsoleInput, type EnemyKind, type TeamAction } from '../team.ts';
import { ConsoleFields } from './ConsoleFields.tsx';
import { InertButton } from './InertButton.tsx';
import { IntInput } from './IntInput.tsx';
import { Popover } from './Popover.tsx';
import { ROSTER_REVERT_LABEL } from './RosterRevertButton.tsx';
import { BadgeIcon } from './modern/BadgeIcon.tsx';
import { ELEMENT_BADGE_KIND, EMPTY_ELEMENT_BADGE, RETURN_BADGE } from './modern/badges.ts';

/** スペック固定の間にリサイクルルームの欄に出す値（計算は研究なし） */
const NO_CONSOLE = emptyConsole();

/** 敵の選択欄の並びと名前 */
const ENEMY_KIND_OPTIONS: readonly { kind: EnemyKind; label: string }[] = [
  { kind: 'range', label: '射撃場BigArms' },
  { kind: 'custom', label: 'カスタム' },
];

type Props = {
  enemyKind: EnemyKind;
  /** 敵の欄の値（team.ts の TeamState.enemy）。射撃場の敵では属性だけを出す */
  enemy: EnemyInput;
  fixedSpec: boolean;
  /** コンソール（リサイクルルームの研究 Lv）。スペック固定の間は使わない */
  consoleInput: ConsoleInput;
  /** シンクロレベル（編成共通）。スペック固定の間は使わない */
  synchroLevel: number;
  /** 詳細設定（ポップアップ）の欄 */
  durationSeconds: number;
  rangeJump: boolean;
  /**
   * 育成状況のシンクロ LV・リサイクルルーム（育成状況が無ければ null）。あれば「育成状況の値に戻す」を出す
   * （plan/design-roster-edit.md 7 節）
   */
  rosterCommon: RosterCommonGrowth | null;
  /** 「育成状況の値に戻す」を文字でなく戻る矢印のアイコン（バッジ ui_return）で出す（モダン UI） */
  revertIcon?: boolean;
  /** 属性の文字の横に属性のバッジ（画像）を出す（モダン UI。クラシックは画像を出さない） */
  elementBadge?: boolean;
  dispatch: Dispatch<TeamAction>;
};

/**
 * 編成共通の設定: 「敵情報」の枠（敵・属性）と、「共通育成」の枠（スペック固定（ユニオン射撃場の固定値）・シンクロレベルと、折りたたみのリサイクルルーム（コンソール））。
 * 敵は射撃場の敵（選べるのは属性。防御力 100・コアあり。team.ts の SHOOTING_RANGE_ENEMY）か、カスタム（防御力・属性・コアの有無を
 * 入れる。射撃条件はスロットの詳細設定。plan/design-union-raid.md 10.2 節）。
 * 「詳細設定」のポップアップで、戦闘時間と、射撃場の敵のジャンプ移動（3 分モードの敵のジャンプ）を設定する（バーストを使うかはスロットの詳細設定）
 */
export function TeamSettingsForm({
  enemyKind,
  enemy,
  fixedSpec,
  consoleInput,
  synchroLevel,
  durationSeconds,
  rangeJump,
  rosterCommon,
  revertIcon = false,
  elementBadge = false,
  dispatch,
}: Props) {
  const { element } = enemy;
  const custom = enemyKind === 'custom';
  // 育成状況の値に戻せるか: スペック固定の間と、いまの値が育成状況と同じときは押せない
  const canRevert =
    rosterCommon !== null &&
    !fixedSpec &&
    !(synchroLevel === rosterCommon.synchroLevel && sameConsole(consoleInput, rosterCommon.console));
  return (
    // 敵情報と共通育成は横に並べる（狭い画面では縦）
    <div className="settings-row">
      <fieldset className="panel settings">
        <legend>敵情報</legend>
        <div className="settings-simple">
          {/* 見出し（敵情報）で分かるので、敵の欄の名前は出さない */}
          <label className="field">
            <select
              value={enemyKind}
              aria-label="敵"
              onChange={(e) => dispatch({ type: 'setEnemyKind', enemyKind: e.target.value as EnemyKind })}
            >
              {ENEMY_KIND_OPTIONS.map((o) => (
                <option key={o.kind} value={o.kind}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          {/* 属性の文字の横に、選んでいる属性のバッジを出す（属性なしは空の六角形。モダン UI だけ）。バッジは選択欄の外 */}
          <label className="field">
            <span className="settings-element-label">
              属性
              {elementBadge && (
                <BadgeIcon
                  name={element ? ELEMENT_BADGE_KIND.badges[element]!.name : EMPTY_ELEMENT_BADGE}
                  className="settings-element-badge"
                />
              )}
            </span>
            <select
              value={element ?? ''}
              onChange={(e) =>
                dispatch({
                  type: 'setEnemy',
                  enemy: { ...enemy, element: e.target.value === '' ? null : (e.target.value as Element) },
                })
              }
            >
              <option value="">なし</option>
              {ELEMENTS.map((el) => (
                <option key={el} value={el}>
                  {ELEMENT_LABEL[el].ja}
                </option>
              ))}
            </select>
          </label>
          {custom && (
            <>
              <label className="field">
                <span>防御力</span>
                <IntInput
                  value={enemy.defence}
                  min={0}
                  onCommit={(defence) => dispatch({ type: 'setEnemy', enemy: { ...enemy, defence } })}
                />
              </label>
              <label className="field">
                <span>コア</span>
                <select
                  value={enemy.hasCore ? 'yes' : 'no'}
                  onChange={(e) =>
                    dispatch({ type: 'setEnemy', enemy: { ...enemy, hasCore: e.target.value === 'yes' } })
                  }
                >
                  <option value="yes">あり</option>
                  <option value="no">なし</option>
                </select>
              </label>
            </>
          )}
          <Popover button="詳細設定" buttonClassName="advanced-settings-button" label="詳細設定" align="left">
            <div className="advanced-settings">
              <label className="field">
                <span>戦闘時間（秒）</span>
                <IntInput
                  value={durationSeconds}
                  min={1}
                  onCommit={(seconds) => dispatch({ type: 'setDuration', durationSeconds: seconds })}
                />
              </label>
              {/* ジャンプ移動は射撃場の敵の出来事。カスタムの敵では欄を出さない（値は残す） */}
              {!custom && (
                <label className="field checkbox">
                  <input
                    type="checkbox"
                    checked={rangeJump}
                    onChange={(e) => dispatch({ type: 'setRangeJump', rangeJump: e.target.checked })}
                  />
                  <span>ジャンプ移動</span>
                </label>
              )}
            </div>
          </Popover>
        </div>
      </fieldset>
      <fieldset className="panel common-growth">
        <legend>共通育成</legend>
        {/* シンクロ LV とスペック固定はいつも 1 行で出し、リサイクルルームは詳細設定のポップアップに置く */}
        <div className="common-growth-row">
          <label className="field">
            <span>シンクロ LV</span>
            <IntInput
              value={fixedSpec ? FIXED_SPEC_LEVEL : synchroLevel}
              min={1}
              disabled={fixedSpec}
              onCommit={(lv) => dispatch({ type: 'setSynchroLevel', synchroLevel: lv })}
            />
          </label>
          <label className="field checkbox">
            <input
              type="checkbox"
              checked={fixedSpec}
              onChange={(e) => dispatch({ type: 'setFixedSpec', fixedSpec: e.target.checked })}
            />
            <span>スペック固定</span>
          </label>
          <Popover button="詳細設定" buttonClassName="advanced-settings-button" label="共通育成の詳細設定" align="left">
            <fieldset className="popover-group console-settings">
              <legend>リサイクルルーム</legend>
              {/* スペック固定の間は、計算に使う値（研究なし）を暗くして出す。保存している値は残す */}
              <ConsoleFields
                value={fixedSpec ? NO_CONSOLE : consoleInput}
                disabled={fixedSpec}
                onChange={(next: ConsoleInput) => dispatch({ type: 'setConsole', console: next })}
              />
            </fieldset>
          </Popover>
          {/* アイコンのボタン（モダン UI）は、育成状況が無くても薄く（押せない状態で）出しておく（オーナーのコメント）。
              文字のボタン（クラシック）は「戻す」とだけ出し、読み上げの名前は「育成状況の値に戻す」にする（オーナーのコメント） */}
          {(rosterCommon !== null || revertIcon) && (
            <InertButton
              className={revertIcon ? 'roster-revert-icon-button' : undefined}
              label={ROSTER_REVERT_LABEL}
              enabled={canRevert}
              onPress={() => {
                if (rosterCommon === null) return;
                dispatch({ type: 'setSynchroLevel', synchroLevel: rosterCommon.synchroLevel });
                dispatch({ type: 'setConsole', console: rosterCommon.console });
              }}
            >
              {revertIcon ? <BadgeIcon className="roster-revert-icon" name={RETURN_BADGE} /> : '戻す'}
            </InertButton>
          )}
        </div>
      </fieldset>
    </div>
  );
}
