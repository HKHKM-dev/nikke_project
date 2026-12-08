// 編成ごとの敵（ユニオンレイド。team.ts の enemyLabelOf）を、編成のダメージの下に小さく出す。敵の名前と属性。
// 幅が足りない所では属性だけを出す（名前は styles.css が隠し、読み上げとツールチップには残す）
import { ELEMENT_LABEL } from '@nikke/core';
import type { EnemyLabel } from '../team.ts';
import { BadgeIcon } from './modern/BadgeIcon.tsx';
import { enemyElementBadge } from './modern/badges.ts';

type Props = {
  enemy: EnemyLabel;
  /** 属性を文字でなくバッジ（画像）で出す（モダン UI。クラシックは画像を出さない） */
  elementBadge?: boolean;
};

export function PartyEnemyTag({ enemy, elementBadge = false }: Props) {
  const { name, element } = enemy;
  const elementText = element ? ELEMENT_LABEL[element].ja : '属性なし';
  const label = `敵: ${name}（${elementText}）`;
  return (
    <span className="party-enemy-tag" role="img" aria-label={label} title={label}>
      <span className="party-enemy-name">{name}</span>
      {elementBadge ? (
        <BadgeIcon name={enemyElementBadge(element)} className="party-enemy-badge" />
      ) : (
        <span>{elementText}</span>
      )}
    </span>
  );
}
