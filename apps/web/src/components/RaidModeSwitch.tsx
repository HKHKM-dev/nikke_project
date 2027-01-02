// モードの切り替え（ソロレイド / ユニオンレイド / 協同作戦。parties.ts）。敵情報の枠の上に置く
import { RAID_MODES, RAID_MODE_DEFS, type RaidMode } from '../parties.ts';

export function RaidModeSwitch({ mode, onSelect }: { mode: RaidMode; onSelect: (mode: RaidMode) => void }) {
  return (
    <div className="raid-mode-switch" role="group" aria-label="モード">
      {RAID_MODES.map((m) => (
        <button key={m} type="button" className="toggle-button" aria-pressed={m === mode} onClick={() => onSelect(m)}>
          {RAID_MODE_DEFS[m].label}
        </button>
      ))}
    </div>
  );
}
