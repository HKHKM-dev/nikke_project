import type { CharacterData } from '@nikke/core';
import { growthFieldsActions, type SlotGrowthFields } from '../../team.ts';
import { Modal } from '../Modal.tsx';
import { RosterRevertButton } from '../RosterRevertButton.tsx';
import { SlotBuildFields, type SlotBuildFieldsProps } from '../SlotBuildFields.tsx';
import type { FavoriteMark } from '../../favorites.ts';
import { FavoriteButtons } from './FavoriteBadge.tsx';

type Props = Omit<SlotBuildFieldsProps, 'character'> & {
  character: CharacterData | undefined;
  /** このニケの押したお気に入りのバッジ */
  favoriteMarks: readonly FavoriteMark[];
  onToggleFavorite: (mark: FavoriteMark) => void;
  /** 育成状況のこのニケの育成（育成状況にいなければ null）。あれば「育成状況の値に戻す」を出す */
  rosterGrowth: SlotGrowthFields | null;
  onClose: () => void;
};

export function SlotBuildModal({
  character,
  favoriteMarks,
  onToggleFavorite,
  rosterGrowth,
  onClose,
  ...fields
}: Props) {
  const { slotIndex, slot, fixedSpec, dispatch } = fields;
  if (!character) return null;

  const revert = (growth: SlotGrowthFields) => growthFieldsActions(slotIndex, growth).forEach(dispatch);

  return (
    <Modal
      title={
        <span className="slot-build-title">
          {character.name.ja}
          {/* お気に入り。押したバッジは色が付く（立ち絵には出さない。オーナーのコメント）。ニケ一覧の絞り込みに使う */}
          <span className="slot-build-favorites" role="group" aria-label="お気に入り">
            <FavoriteButtons
              marks={favoriteMarks}
              onToggle={onToggleFavorite}
              buttonClassName="slot-build-favorite-button"
            />
          </span>
        </span>
      }
      label={`スロット ${slotIndex + 1}（${character.name.ja}）の育成・設定`}
      onClose={onClose}
    >
      <div className="modal-body">
        <SlotBuildFields character={character} {...fields} />
      </div>

      <div className="modal-footer">
        <RosterRevertButton fields={slot} rosterGrowth={rosterGrowth} fixedSpec={fixedSpec} onRevert={revert} />
        <button type="button" onClick={onClose}>
          完了
        </button>
      </div>
    </Modal>
  );
}
