// 編成ごとの敵（ユニオンレイド。parties.ts の partyEnemies）を、編成のダメージの下に小さく出す。敵の名前と属性。
// 幅が足りない所では属性だけを出す（名前は styles.css が隠し、読み上げとツールチップには残す）
import { ELEMENT_LABEL } from '@nikke/core';
import { ENEMY_KIND_LABEL, type TeamEnemyPart } from '../team.ts';
import { BadgeIcon } from './modern/BadgeIcon.tsx';
import { ELEMENT_BADGE_KIND, EMPTY_ELEMENT_BADGE } from './modern/badges.ts';

type Props = {
  enemy: TeamEnemyPart;
  /** 属性を文字でなくバッジ（画像）で出す（モダン UI。クラシックは画像を出さない） */
  elementBadge?: boolean;
};

export function PartyEnemyTag({ enemy, elementBadge = false }: Props) {
  const name = ENEMY_KIND_LABEL[enemy.enemyKind];
  const { element } = enemy.enemy;
  const elementText = element ? ELEMENT_LABEL[element].ja : '属性なし';
  const label = `敵: ${name}（${elementText}）`;
  return (
    <span className="party-enemy-tag" role="img" aria-label={label} title={label}>
      <span className="party-enemy-name">{name}</span>
      {elementBadge ? (
        <BadgeIcon
          name={element ? ELEMENT_BADGE_KIND.badges[element]!.name : EMPTY_ELEMENT_BADGE}
          className="party-enemy-badge"
        />
      ) : (
        <span className="party-enemy-element">{elementText}</span>
      )}
    </span>
  );
}
