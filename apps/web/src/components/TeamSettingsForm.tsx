import { ELEMENTS, ELEMENT_LABEL, FIXED_SPEC_LEVEL, type Element, type EnemyInput } from '@nikke/core';
import type { Dispatch } from 'react';
import type { BossGroup } from '../parties.ts';
import type { RosterCommonGrowth } from '../roster.ts';
import {
  ENEMY_KIND_LABEL,
  MAX_DURATION_SECONDS,
  downtimeSummary,
  emptyConsole,
  enemyBossOf,
  sameConsole,
  type ConsoleInput,
  type ResolvedEnemy,
  type TeamAction,
} from '../team.ts';
import { DowntimeFields } from './DowntimeFields.tsx';
import { ConditionFields } from './ConditionFields.tsx';
import { ConsoleFields } from './ConsoleFields.tsx';
import { InertButton } from './InertButton.tsx';
import { IntInput } from './IntInput.tsx';
import { Popover } from './Popover.tsx';
import { ROSTER_REVERT_LABEL } from './RosterRevertButton.tsx';
import { BadgeIcon } from './modern/BadgeIcon.tsx';
import { RETURN_BADGE, enemyElementBadge } from './modern/badges.ts';

/** スペック固定の間にリサイクルルームの欄に出す値（計算は研究なし） */
const NO_CONSOLE = emptyConsole();

/** 敵の選択欄の、ボスの選択肢の値（敵の選び方の名前と重ならない形） */
const BOSS_OPTION_PREFIX = 'boss:';
const bossOption = (id: string) => `${BOSS_OPTION_PREFIX}${id}`;

type Props = {
  /** 編成の敵（inputView.ts の InputView.enemy）。射撃場の敵では属性だけを出す */
  enemy: ResolvedEnemy;
  /** 敵の選択欄に出すボス */
  bossGroup: BossGroup;
  /** 敵が編成ごとのとき（ユニオンレイド）の、選んでいる編成の名前（見出しに添える。parties.ts の partyLabel） */
  enemyPartyLabel?: string | null;
  fixedSpec: boolean;
  /** コンソール（リサイクルルームの研究 Lv）。スペック固定の間は使わない */
  consoleInput: ConsoleInput;
  /** シンクロレベル（編成共通）。スペック固定の間と、ニケの Lv を固定するボスの間は使わない */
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
 * チームの設定: 「敵情報」の枠（敵・属性。ソロレイドは全編成で共通、ユニオンレイドは選んでいる編成の敵）と、「共通育成」の枠（スペック固定（ユニオン射撃場の固定値）・シンクロレベルと、折りたたみのリサイクルルーム（コンソール））。
 * 敵は射撃場の敵（選べるのは属性。防御力 100・コアあり。team.ts の SHOOTING_RANGE_ENEMY）か、ボス（敵のデータの値を出す。欄を
 * 書き換えるとカスタムに切り替わる。plan/design-union-raid-presets.md 3 節）か、カスタム（防御力・属性・コアの有無を入れる。
 * plan/design-union-raid.md 10.2 節）。ボスとカスタムの射撃条件は、詳細設定で直せる。
 * 「詳細設定」のポップアップで、戦闘時間と、ボスとカスタムの敵の防御力・コアの有無と、射撃場の敵のジャンプ移動（3 分モードの敵のジャンプ）か、ボスとカスタムの敵のダメージが入らない・減る時間を設定する（バーストを使うかはスロットの詳細設定）
 */
export function TeamSettingsForm({
  enemy,
  bossGroup,
  enemyPartyLabel = null,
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
  const { fields } = enemy;
  const { element } = fields;
  const range = enemy.kind === 'range';
  // 計算に使う、固定された LV（スペック固定が、ボスの固定より優先）。固定の間は、シンクロ LV の欄に出して押せなくする
  const fixedLevel = fixedSpec ? FIXED_SPEC_LEVEL : enemy.fixedLevel;
  // 閉じたままでも、ダメージが入らない・減る時間を入れてあることが分かるようにする
  const downtimeText = downtimeSummary(enemy.downtimes, durationSeconds);
  const advancedLabel = downtimeText === '' ? '詳細設定' : `詳細設定（${downtimeText}）`;
  const { bosses } = bossGroup;
  const setEnemy = (patch: Partial<EnemyInput>) => dispatch({ type: 'setEnemy', enemy: { ...fields, ...patch } });
  const selected = enemy.bossId === null ? enemy.kind : bossOption(enemy.bossId);
  const selectEnemy = (value: string) => {
    if (value === 'range' || value === 'custom') return dispatch({ type: 'setEnemyKind', enemyKind: value });
    const boss = bosses.find((p) => bossOption(p.id) === value);
    if (boss !== undefined) dispatch({ type: 'selectBoss', boss: enemyBossOf(boss), downtimes: boss.defaultDowntimes });
  };
  // 育成状況の値に戻せるか: スペック固定の間と、いまの値が育成状況と同じときは押せない
  const canRevert =
    rosterCommon !== null &&
    !fixedSpec &&
    !(synchroLevel === rosterCommon.synchroLevel && sameConsole(consoleInput, rosterCommon.console));
  return (
    // 敵情報と共通育成は横に並べる（狭い画面では縦）
    <div className="settings-row">
      <fieldset className="panel settings">
        <legend>敵情報{enemyPartyLabel !== null && `（${enemyPartyLabel}）`}</legend>
        <div className="settings-simple">
          {/* 見出し（敵情報）で分かるので、敵の欄の名前は出さない */}
          <label className="field">
            <select value={selected} aria-label="敵" onChange={(e) => selectEnemy(e.target.value)}>
              <option value="range">{ENEMY_KIND_LABEL.range}</option>
              {bosses.length > 0 && (
                <optgroup label={bossGroup.label}>
                  {bosses.map((p) => (
                    <option key={p.id} value={bossOption(p.id)}>
                      {p.name.ja}
                    </option>
                  ))}
                </optgroup>
              )}
              {/* 敵のデータの読み込み前に、選んであるボスだけを出す（名前は読み込みの後に出る） */}
              {enemy.bossId !== null && !bosses.some((p) => p.id === enemy.bossId) && (
                <option value={selected}>{enemy.name}</option>
              )}
              <option value="custom">{ENEMY_KIND_LABEL.custom}</option>
            </select>
          </label>
          {/* 属性の文字の横に、選んでいる属性のバッジを出す（属性なしは空の六角形。モダン UI だけ）。バッジは選択欄の外 */}
          <label className="field">
            <span className="settings-element-label">
              属性
              {elementBadge && <BadgeIcon name={enemyElementBadge(element)} className="settings-element-badge" />}
            </span>
            <select
              value={element ?? ''}
              onChange={(e) => setEnemy({ element: e.target.value === '' ? null : (e.target.value as Element) })}
            >
              <option value="">なし</option>
              {ELEMENTS.map((el) => (
                <option key={el} value={el}>
                  {ELEMENT_LABEL[el].ja}
                </option>
              ))}
            </select>
          </label>
          <Popover button={advancedLabel} buttonClassName="advanced-settings-button" label={advancedLabel} align="left">
            <div className="advanced-settings">
              {!range && (
                <>
                  <label className="field">
                    <span>防御力</span>
                    <IntInput value={fields.defence} min={0} onCommit={(defence) => setEnemy({ defence })} />
                  </label>
                  <label className="field">
                    <span>コア</span>
                    <select
                      value={fields.hasCore ? 'yes' : 'no'}
                      onChange={(e) => setEnemy({ hasCore: e.target.value === 'yes' })}
                    >
                      <option value="yes">あり</option>
                      <option value="no">なし</option>
                    </select>
                  </label>
                </>
              )}
              <label className="field">
                <span>戦闘時間（秒）</span>
                <IntInput
                  value={durationSeconds}
                  min={1}
                  max={MAX_DURATION_SECONDS}
                  onCommit={(seconds) => dispatch({ type: 'setDuration', durationSeconds: seconds })}
                />
              </label>
              {/* ジャンプ移動は射撃場の敵の出来事。ボスとカスタムの敵では欄を出さない（値は残す） */}
              {range && (
                <label className="field checkbox">
                  <input
                    type="checkbox"
                    checked={rangeJump}
                    onChange={(e) => dispatch({ type: 'setRangeJump', rangeJump: e.target.checked })}
                  />
                  <span>ジャンプ移動</span>
                </label>
              )}
              {!range && (
                <DowntimeFields
                  downtimes={enemy.downtimes}
                  enemyElement={element}
                  durationSeconds={durationSeconds}
                  dispatch={dispatch}
                />
              )}
              {!range && <ConditionFields conditions={enemy.conditions} hasCore={fields.hasCore} dispatch={dispatch} />}
            </div>
          </Popover>
        </div>
        {/* 表の無い敵（ボス・カスタム）は、射撃条件が決まらない。既定が高く出ることと、直せる場所を知らせる */}
        {!range && (
          <p className="hint settings-condition-hint">
            {Object.keys(enemy.conditions).length === 0
              ? '射撃条件は既定の値で計算するので、実戦より高く出ます。「詳細設定」で直せます。'
              : '射撃条件は、直した値（直していない武器種は既定の値）で計算します。'}
          </p>
        )}
      </fieldset>
      <fieldset className="panel common-growth">
        <legend>共通育成</legend>
        {/* シンクロ LV とスペック固定はいつも 1 行で出し、リサイクルルームは詳細設定のポップアップに置く */}
        <div className="common-growth-row">
          <label className="field">
            <span>シンクロ LV</span>
            <IntInput
              value={fixedLevel ?? synchroLevel}
              min={1}
              disabled={fixedLevel !== null}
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
        {!fixedSpec && enemy.fixedLevel !== null && (
          <p className="hint settings-condition-hint">
            このボスでは LV{enemy.fixedLevel} に固定して計算します。入れてあるシンクロ LV
            は変わりません。敵の欄を書き換えると、カスタムの敵になり、固定も外れます。
          </p>
        )}
      </fieldset>
    </div>
  );
}
