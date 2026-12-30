// 編成を空にするボタンとポップアップ（3 つの表示モードで共通）。選んでいる編成だけか、全部の編成のニケを外す。
// モダンとコックピットには「元に戻す」が無いので、全部の編成は確かめてから外す
import { useState } from 'react';
import { allPartyTeams, clearParties, partyHasCharacters, partyLabel, type PartiesChange } from '../parties.ts';
import { InertButton } from './InertButton.tsx';
import { InlineConfirm } from './InlineConfirm.tsx';
import { Popover } from './Popover.tsx';

type Props = PartiesChange & { onClear: (next: PartiesChange) => void };

export function ClearPartiesButton(props: Props) {
  return (
    <div className="clear-parties">
      <Popover button="空にする" buttonClassName="advanced-settings-button" label="編成を空にする" align="left">
        {(close) => <ClearPanel {...props} close={close} />}
      </Popover>
    </div>
  );
}

function ClearPanel({ parties, team, onClear, close }: Props & { close: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const filled = allPartyTeams(parties, team).map(partyHasCharacters);
  const clear = (targets: readonly number[]) => {
    onClear(clearParties(parties, team, targets));
    close();
  };
  if (confirming)
    return (
      <InlineConfirm
        prompt={`${filled.length} つの編成のニケを全部外します。`}
        confirmLabel="全部外す"
        onConfirm={() => clear([...filled.keys()])}
        onCancel={() => setConfirming(false)}
      />
    );
  return (
    <div className="button-row">
      <InertButton enabled={filled[parties.active]!} onPress={() => clear([parties.active])}>
        {partyLabel(parties.active)}を空にする
      </InertButton>
      <InertButton enabled={filled.includes(true)} onPress={() => setConfirming(true)}>
        全編成を空にする
      </InertButton>
    </div>
  );
}
