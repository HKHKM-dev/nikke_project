// 右上の「編成」のメニュー。いまの部隊一式に名前を付けて残し、読み込み・名前の変更・削除をする（savedFormations.ts）。部隊を空にもする
import type { BuildSnapshot, CharacterIndexEntry } from '@nikke/core';
import { useState } from 'react';
import {
  clearedParties,
  partyHasCharacters,
  partyLabel,
  partyOf,
  type PartiesChange,
  type PartiesState,
} from '../parties.ts';
import {
  FORMATION_KEYS,
  applyFormation,
  defaultName,
  formationOf,
  formationParties,
  readFormations,
  withSaved,
  type StoredFormation,
} from '../savedFormations.ts';
import { readStorage, writeStorage } from '../storage.ts';
import type { TeamState } from '../team.ts';
import { formatDamage } from '../format.ts';
import { useFormationTotals, type FormationDamageSource } from '../useFormationTotals.ts';
import { InlineConfirm } from './InlineConfirm.tsx';
import { Popover } from './Popover.tsx';

type Props = {
  team: TeamState;
  parties: PartiesState;
  index: readonly CharacterIndexEntry[];
  roster: BuildSnapshot | null;
  onApply: (next: PartiesChange) => void;
  /** 保存した編成のダメージを計算する材料。計算はメニューを開いている間だけ */
  damage?: FormationDamageSource;
};

export function FormationMenu(props: Props) {
  return (
    <Popover
      button="編成"
      buttonClassName="header-menu-button"
      label="編成の保存"
      align="right"
      panelClassName="formation-panel"
    >
      {/* モードを変えたら、前のモードの一覧と確かめを捨てる */}
      {(close) => (
        <div key={props.parties.mode}>
          <FormationList {...props} onDone={close} />
          <ClearButtons {...props} onDone={close} />
        </div>
      )}
    </Popover>
  );
}

/** 保存の一覧が読めなくても使えるように、一覧とは分ける */
function ClearButtons({ team, parties, onApply, onDone }: Props & { onDone: () => void }) {
  const [pending, setPending] = useState<'active' | 'all' | null>(null);
  const activeFilled = partyHasCharacters(partyOf(team, parties.mode));
  const anyFilled =
    activeFilled || parties.parties.some((p, i) => i !== parties.active && p !== null && partyHasCharacters(p));
  return (
    <>
      <div className="button-row">
        <button
          type="button"
          className="advanced-settings-button"
          disabled={!activeFilled}
          onClick={() => setPending('active')}
        >
          {partyLabel(parties.active)}を空にする
        </button>
        <button
          type="button"
          className="advanced-settings-button"
          disabled={!anyFilled}
          onClick={() => setPending('all')}
        >
          全部隊を空にする
        </button>
      </div>
      {pending && (
        <InlineConfirm
          prompt={`${pending === 'active' ? partyLabel(parties.active) : '全部隊'}のニケをすべて外します。`}
          confirmLabel="空にする"
          onConfirm={() => {
            onApply(clearedParties(parties, team, pending === 'active' ? 'active' : undefined));
            onDone();
          }}
          onCancel={() => setPending(null)}
        />
      )}
    </>
  );
}

type Pending = { type: 'load' | 'delete' | 'overwrite'; name: string };

function FormationList({ team, parties, index, roster, onApply, onDone, damage }: Props & { onDone: () => void }) {
  const key = FORMATION_KEYS[parties.mode];
  const [list, setList] = useState(() => readFormations(readStorage(key)));
  const [name, setName] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** 名前を変えている編成（from）と、入力中の名前（to） */
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(null);

  const totals = useFormationTotals(list ?? [], team, parties, index, roster, damage);

  if (list === null) return <p className="error">保存した編成を読めません（壊れています）。上書きはしません。</p>;

  /** ほかのタブの保存を消さないように、書く直前に読み直す */
  const update = (change: (now: StoredFormation[]) => StoredFormation[]) => {
    const now = readFormations(readStorage(key));
    const next = now === null ? null : change(now);
    const ok = next !== null && writeStorage(key, JSON.stringify(next));
    if (ok) setList(next);
    setError(ok ? null : '保存できませんでした（ブラウザの保存が使えないか、いっぱいです）。');
    setPending(null);
    return ok;
  };
  const save = (as: string) => {
    if (update((now) => withSaved(now, formationOf(as || defaultName(now), parties, team)))) setName('');
  };
  const confirm = ({ type, name: target }: Pending) => {
    if (type === 'overwrite') return save(target);
    if (type === 'delete') return update((now) => now.filter((f) => f.name !== target));
    const item = list.find((f) => f.name === target);
    const formation = item && formationParties(item, index, parties.mode);
    if (!formation) return;
    onApply(applyFormation(parties, team, formation, roster));
    onDone();
  };
  const rename = ({ from, to }: { from: string; to: string }) => {
    const as = to.trim();
    if (!as) return;
    // 同じ名前にすると 2 つになるので、止める（ほかのタブが足した名前も確かめる）
    if (as !== from && (readFormations(readStorage(key)) ?? list).some((f) => f.name === as))
      return setError('同じ名前の編成があります。');
    if (update((now) => now.map((f) => (f.name === from ? { ...f, name: as } : f)))) setRenaming(null);
  };
  const PROMPTS = {
    load: ['いまの部隊を、この編成に置き換えます。', '読込'],
    delete: ['この編成を消します。', '消す'],
    overwrite: ['同じ名前の編成を上書きします。', '上書き'],
  } as const;

  return (
    <div>
      <form
        className="button-row"
        onSubmit={(e) => {
          e.preventDefault();
          // ほかのタブが足した名前も確かめる
          const now = readFormations(readStorage(key)) ?? list;
          if (now.some((f) => f.name === name.trim())) setPending({ type: 'overwrite', name: name.trim() });
          else save(name.trim());
        }}
      >
        <input
          aria-label="編成の名前"
          placeholder="編成の名前（空でも可）"
          maxLength={40}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="advanced-settings-button">
          保存
        </button>
      </form>
      {list.length === 0 && <p className="note">保存した編成はありません。</p>}
      <ul className="formation-list">
        {list.map((f, i) => {
          const total = totals[i] ?? null;
          const readable = formationParties(f, index, parties.mode) !== null;
          return (
            <li key={f.name} className="button-row">
              {renaming?.from === f.name ? (
                <form
                  className="button-row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    rename(renaming);
                  }}
                >
                  <input
                    aria-label={`${f.name} の新しい名前`}
                    maxLength={40}
                    autoFocus
                    value={renaming.to}
                    onChange={(e) => setRenaming({ from: f.name, to: e.target.value })}
                  />
                  <button type="submit" className="advanced-settings-button">
                    決定
                  </button>
                  <button
                    type="button"
                    className="advanced-settings-button"
                    onClick={() => {
                      setRenaming(null);
                      setError(null);
                    }}
                  >
                    やめる
                  </button>
                </form>
              ) : (
                <>
                  <span className="formation-name">
                    {f.name}
                    {!readable && '（読めません）'}
                    {total !== null && (
                      <span className="note formation-total">
                        {total === 'computing' ? '計算中…' : total === 'error' ? '計算できません' : formatDamage(total)}
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="advanced-settings-button"
                    aria-label={`${f.name} の名前変更`}
                    onClick={() => {
                      setPending(null);
                      setError(null);
                      setRenaming({ from: f.name, to: f.name });
                    }}
                  >
                    名前変更
                  </button>
                </>
              )}
              <button
                type="button"
                className="advanced-settings-button"
                aria-label={`${f.name} を読込`}
                disabled={!readable}
                onClick={() => setPending({ type: 'load', name: f.name })}
              >
                読込
              </button>
              <button
                type="button"
                className="advanced-settings-button"
                aria-label={`${f.name} を削除`}
                onClick={() => setPending({ type: 'delete', name: f.name })}
              >
                削除
              </button>
            </li>
          );
        })}
      </ul>
      {pending && (
        <InlineConfirm
          prompt={`${PROMPTS[pending.type][0]}（${pending.name}）`}
          confirmLabel={PROMPTS[pending.type][1]}
          onConfirm={() => confirm(pending)}
          onCancel={() => setPending(null)}
        />
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
