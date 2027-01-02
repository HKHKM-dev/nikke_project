// この計算の前提と、実戦と違いうる点を 1 画面にまとめる（plan/design-stage12.md 4.2 節。「未対応は明示」の原則）。
// スキル・育成・計算の注記を出すのはここだけ。敵の選び方ごとの注意と、画面に欄の無い入力の既定もここに出す（plan/design-ui-rebuild.md 5.2 節）。
import type { EnemyContent, ModelNote } from '@nikke/core';
import { useContext, useMemo } from 'react';
import { ListOrderContext } from '../useListOrder.ts';
import type { NotesSummarySlot } from '../inputView.ts';
import { RAID_MODE_DEFS, type RaidMode } from '../parties.ts';
import { slotNoteItems, teamReadsOf, type NoteItem } from '../slotNotes.ts';
import type { Downtime, DowntimeKind, EnemyKind, ResolvedEnemy } from '../team.ts';

type Item = NoteItem;

const LEVEL_LABEL: Record<Item['level'], string> = {
  unsupported: '未対応',
  indirect: '間接',
  outOfScope: '前提の外',
  approx: '近似',
  assumed: '仮定',
  noDamage: '計算に無関係',
  modeling: '補足',
  default: '既定',
};
const LEVEL_CLASS: Record<Item['level'], string> = {
  unsupported: 'unsupported',
  indirect: 'approx',
  outOfScope: 'out-of-scope',
  approx: 'approx',
  assumed: 'approx',
  noDamage: 'out-of-scope',
  modeling: 'out-of-scope',
  default: 'out-of-scope',
};

/** 一覧の戦闘力順で、戦闘力が同じキャラの順（C-0989。plan/design-combat-power-sort.md 7 節） */
const COMBAT_POWER_TIES: Item = {
  level: 'assumed',
  text: '一覧の戦闘力順で、戦闘力が同じキャラは名前順に並べる。実機の一覧での順は、育成データに出ない値で決まるので再現できず、実機と違うことがある',
};

/** 的の条件の表の無い敵（ボス・カスタム）に共通の行。手入力の値には実測の根拠が無い（plan/design-union-raid.md 10.4 節） */
const wholeBattleTarget = (downtimes: readonly Downtime[]): Item => ({
  level: 'outOfScope',
  text: `敵は、${downtimes.length > 0 ? '入れた時間のほかは、' : ''}戦闘時間の最後まで撃てる的として計算する。敵の HP（倒した時刻で止めること）・阻止部位・${downtimes.some((d) => d.kind === 'barrier') ? '' : 'バリア・'}雑魚・ニケが受ける効果（気絶など）と、オートの射撃が撃たない区間は入れない`,
});
/** ダメージが入らない・減る時間を入れたときの行（plan/design-boss-downtime-input.md 6・11 節） */
function downtimeItems(downtimes: readonly Downtime[]): Item[] {
  if (downtimes.length === 0) return [];
  const has = (...kinds: DowntimeKind[]) => downtimes.some((d) => kinds.includes(d.kind));
  const items: Item[] = [
    {
      level: 'assumed',
      text: 'ダメージが入らない・減る時間は、ボスの既定の値（録画から読んだ目安）と手入力の値。ボスの出来事の進み方でずれ、始まりが数秒違うと、結果が数 % 変わる',
    },
  ];
  if (has('untargetable'))
    items.push({
      level: 'assumed',
      text: '撃てない時間は、隠れている間のスキルのダメージも入らないとして計算する（ボスが画面から消える場面に合わせた）。特殊攻撃阻止の間のように、隠れていてもダメージが入ることがある場面では、実戦より小さく出ることがある',
    });
  if (has('barrier'))
    items.push({
      level: 'assumed',
      text: 'コードバリアは、選んだ属性の攻撃と、スキルでそのボスに有利コードとして扱われる攻撃だけが通るとして計算する（仮説。C-1742）',
    });
  if (has('damageReduction'))
    items.push({
      level: 'assumed',
      text: '受けるダメージが減る時間は、防御率 N% 増加でダメージが (1 − N/100) 倍になるとして計算する（仮説。C-1810）。行が重なる間は大きいほうの防御率だけを使い、溜めて爆発するダメージは、溜める分にも爆発にも倍率を掛ける（どちらも確かめていない）',
    });
  if (has('invulnerable', 'barrier', 'damageReduction'))
    items.push({
      level: 'assumed',
      text: '撃っても入らない時間・コードバリア・受けるダメージが減る時間の間も、バーストゲージと、与えたダメージで回復する効果は、ふだんどおり動くとして計算する（確かめていない）',
    });
  return items;
}
const MANUAL_CONDITION: Item = {
  level: 'assumed',
  text: '射撃条件（コア命中率・弾丸命中率・距離ボーナス）は、分かっているボスと武器種だけ、オート射撃の目安の値を入れる。ほかは既定のコア命中率 100%・弾丸命中率 100%・距離ボーナスありで、実戦より高く出る。命中率が変わるニケ、武器や弾の種類が変わるニケ、手動で狙うときは違う。敵の詳細設定で武器種ごとに直せる。前から選んであるボスには、いったん別の敵にしてから選び直すと入る',
};
/** 敵の扱い（team.ts の ResolvedEnemy.kind）ごとの行。ボスは、この後にプリセットの注記（その敵にあると分かっている仕掛け）を足す */
const enemyKindItems = (downtimes: readonly Downtime[]): Record<EnemyKind, readonly Item[]> => ({
  range: [
    {
      level: 'default',
      text: '射撃条件（コア命中率・弾丸命中率・距離ボーナス）は、射撃場の敵の表から自動で決める',
    },
  ],
  boss: [
    wholeBattleTarget(downtimes),
    {
      level: 'outOfScope',
      text: '出す値は、戦闘の画面の TOTAL DAMAGE（ソロレイドではリザルトの STAGE DAMAGE。ボスの HP の減り）に合わせる。パーツへのダメージは入れない。コアのあるボスは、戦闘の間ずっとコアがある前提で計算する',
    },
    MANUAL_CONDITION,
  ],
  custom: [
    { level: 'assumed', text: '敵の値（防御力・属性・コアの有無）は手入力（測っていない値）' },
    wholeBattleTarget(downtimes),
    MANUAL_CONDITION,
  ],
});
/** プリセットの値の出どころ（コンテンツごと。ボスの行の先頭に出す。敵のデータの読み込みの前は出ない） */
const PRESET_VALUES: Partial<Record<EnemyContent, Item>> = {
  unionRaid: {
    level: 'modeling',
    text: '敵の値（防御力・属性・コアの有無）は、ユニオンレイドのハードで測った値。ノーマルやほかの回では違いうる',
  },
  soloRaid: {
    level: 'modeling',
    text: '敵の値（防御力・属性・コアの有無）とニケの LV の固定は、ソロレイドのチャレンジモードで確かめた値。ほかの難易度やほかの催しでは違いうる',
  },
};
function enemyItems(enemy: ResolvedEnemy): Item[] {
  const { downtimes } = enemy;
  const measured = enemy.preset === undefined ? undefined : PRESET_VALUES[enemy.preset.content];
  return [
    ...(measured === undefined ? [] : [measured]),
    ...enemyKindItems(downtimes)[enemy.kind],
    ...downtimeItems(downtimes),
    ...(enemy.preset?.notes ?? []).map((n) => ({ level: n.level, text: n.ja })),
  ];
}

/** モードごとの行（plan/design-coop-mode.md 8 節） */
const MODE_ITEMS: Record<RaidMode, readonly Item[]> = {
  solo: [],
  union: [],
  coop: [
    {
      level: 'assumed',
      text: '協同作戦の、ニケの LV40 固定と、初めに入れてある戦闘時間 120 秒は、攻略サイトの情報による値（実機で確かめていない）。戦闘時間は敵の詳細設定で直せる。スペック固定が ON の間は、LV もスペック固定の値を使う',
    },
    {
      level: 'outOfScope',
      text: '協同作戦の値は、出すニケを比べる目安。オートの射撃で計算するので、手動で戦う「挑戦」のスコアとは合わない。バーストの押し遅れや、途中で倒れることも入れない',
    },
    {
      level: 'outOfScope',
      text: '協同作戦で 5 人が 1 体ずつ操作することは、計算に入れない（操作キャラは 1 体）。チャージ武器の多い部隊では、バーストの回る速さが違いうる',
    },
    {
      level: 'outOfScope',
      text: '協同作戦の日替わりの決まり（企業ごとの攻撃力の上昇など）は、計算に入れない',
    },
    {
      level: 'assumed',
      text: '協同作戦で同じニケを 2 体以上入れたときは、それぞれのスキルの効果が重なるとして計算する（実機で重なるかと、端数の丸め方は確かめていない）。最適編成計算も、この仮定で同じニケを重ねた部隊を選ぶことがある',
    },
    {
      level: 'assumed',
      text: '協同作戦のほかの参加者のニケも、スロットに入っている育成と、共通育成のリサイクルルームで計算する',
    },
  ],
};

/** 画面に欄の無い入力の既定（inputView.ts の冒頭）。欄が無いので変えられないことを知らせる */
const INPUT_DEFAULTS: Item[] = [
  {
    level: 'default',
    text: '操作キャラは既定でスロット 3。クラシックでは表の下の「操作キャラ」、モダン UI ではカードの操作の印のドラッグで変えられる（チャージ武器のフルチャージ倍率がバーストゲージに乗るのは操作キャラだけ）',
  },
  { level: 'default', text: '想定 HP は、欄の無いスロットでは満タン（被弾は計算に入れない）' },
  {
    level: 'default',
    text: 'バーストはオートで回し、同じ段階では撃てるニケのうち左のスロットから撃つ（順番は「バースト順」、使わないスロットはスロットの詳細設定の「バーストしない」で変えられる）',
  },
  {
    level: 'default',
    text: '通常攻撃はオートの射撃で撃つ。チャージ武器はフルチャージに届いたら撃つ（早く離す撃ち方は扱わない。保つと効果が起きる一部のニケを操作キャラにすると、「操作」でフルチャージを保てる）',
  },
  { level: 'default', text: 'その他攻撃加算（企業タワー・アウトポストなどの固定加算）は 0' },
];

/** 編成によらずモデル全体で扱わないもの・確かめていないもの（README の「精度と未対応」はここを指す） */
const MODEL_WIDE: Item[] = [
  {
    level: 'assumed',
    text: '実際の戦闘と照合したのは、ほとんどが射撃場の敵（スペック固定と育成あり）。レイドのボスは一部を比べただけで、敵の詳細設定が既定のままだと、合計は実戦より大きく出ることが多い',
  },
  {
    level: 'unsupported',
    text: '射撃場の敵のコア命中率・弾丸命中率・距離ボーナスは、射撃場の的の表（単騎 AUTO の実測と、3 分モードの着地点）から取る。敵の移動・攻撃・カバーによる中断は、射撃場 3 分モードの的のジャンプ（敵の詳細設定の「ジャンプ移動」）だけ扱う。命中を数えるトリガーは全弾命中で数える',
  },
  {
    level: 'assumed',
    text: 'フルバースト中などに配られる持続の命中率▲は、効いている間だけ常時の命中率▲と足してコア命中率に効かせる（仮説。確かめたのは 1 つの部隊だけ）。MG で命中率▼の表の値を使う区間は、常時・持続の命中率▲を効かせない。命中率▲はコア命中率を 1/(1 − N)² 倍にするが、銃口 1 つの SMG の近（近 A・近 B）だけは外れの割合を (1 − p) ^ (1 ÷ (1 − N)²) にする（仮説）。MG は、表の外れを撃ち始めの外れとみて、撃ち始めのヒット順の胴体の割合に 1 ヒットずつ 1/(1 − N)² を当てて縮める（割合はアリアで測った形）。命中率▲は AR・SMG・MG の弾丸命中率も上げる（外れの割合を (1 − p) ^ (1 ÷ (1 − N)²) にする。確かめたのは SMG の遠と中遠 B・C だけで、ほかの帯と AR・MG には同じ式を当てる。SG は近（近 A・近 B）だけ同じ式で上げ、中近・中遠・遠には効かせていない（未実装）。持続の▲による上がりもバーストゲージと命中の回数に入れる（仮説））',
  },
  {
    level: 'approx',
    text: '射撃場の敵が遠にいるフルバーストの間、操作していない枠の MG はコアを外しやすいので、コア命中率を 0.64 に下げる（仮説。平均の値で、戦闘ごとに 0.46〜0.89 と揺れる）。中遠の下がり（平均で約 0.87）・操作していない枠の SR の遠の下がり・使用武器を変更している間の下がりは未実装で、コアに当たった回数で発動するスキル（ルドミラ：ウィンターオーナーなど）の回数も下げていない',
  },
  { level: 'unsupported', text: 'ボスの行動パターン・パーツ破壊・貫通・範囲攻撃の複数ヒット' },
  {
    level: 'approx',
    text: '射撃場 3 分モードの的のジャンプの時刻は 1 組の代表値（1 回目 32.35 秒・間隔 36.34・39.66・36.34・33.17 秒）。実際は 1 回目と 2→3・3→4 回目のジャンプが戦闘によって約 3.6〜4.6 秒の段で早まることがあり（撃たない間にも起きる。何で決まるかは未解明）、この早まりは未実装（C-0552・C-0553・C-0548）',
  },
  {
    // plan/design-landing-aim.md 10 節: 効きが小さいので、枠ごとに出さずここに 1 行だけ出す
    level: 'approx',
    text: '的のジャンプの着地の後の照準の動きは入れていない。AR・SMG・SG は照準が的に掛かるまで撃たない（C-0291・C-0948。弾の種類 InstantBox の AR は待たない。C-0973）が、モデルは構えの 12f で撃ち始めるので、通常攻撃の発の数がわずかに多い（単騎 180 秒で約 0.5〜0.7%）。チャージの短い RL（紅蓮：ブラックシャドウ）の着地の後の 1 発目のコアの外れ（C-0194。与ダメージの約 0.1〜0.3%）と、弾速 100・誘導弾・曲射の RL のコア命中率が着地の後の 1 発目を除いた値であること（C-0174・C-0175・C-0242）も同じ',
  },
  {
    level: 'unsupported',
    text: '被弾・HP の変動・回復量・シールド（生存の計算）。回復は「回復を受けた時」のトリガーにだけ使う',
  },
];

/** 画面のレベルの表記は「LV」にそろえる（スキル定義などの文の「Lv10」も出すときに直す） */
function levelNotation(text: string): string {
  return text.replace(/\bLv(?=\.?\s?\d)/g, 'LV');
}

function ItemList({ items }: { items: readonly Item[] }) {
  return (
    <ul className="notes">
      {items.map((item, i) => (
        <li key={i} className={`note ${LEVEL_CLASS[item.level]}`}>
          <span className="badge">{LEVEL_LABEL[item.level]}</span> {levelNotation(item.text)}
        </li>
      ))}
    </ul>
  );
}

export function NotesSummary({
  mode,
  slots,
  enemyNotes,
  enemy,
}: {
  mode: RaidMode;
  slots: readonly (NotesSummarySlot | null)[];
  /** 敵の出来事の注記（未実装の種類・近似）。出来事が無ければ空 */
  enemyNotes: readonly ModelNote[];
  /** 編成の敵（inputView.ts の InputView.enemy） */
  enemy: ResolvedEnemy;
}) {
  const filled = slots.filter((s): s is NotesSummarySlot => s !== null);
  const { element } = enemy.values;
  // 狙えない区間の注記は射撃場のジャンプの文なので、ほかの敵では出さない（ダメージが入らない・減る時間の行は enemyItems が出す）
  const eventNotes = enemyNotes.filter((n) => enemy.kind === 'range' || n.code !== 'enemy-untargetable');
  const reads = useMemo(() => teamReadsOf(slots, element), [slots, element]);
  const { order } = useContext(ListOrderContext);
  return (
    <details className="panel notes-summary">
      <summary>この計算の前提と、実戦と違いうる点</summary>
      <h3>モデル全体</h3>
      <ItemList items={MODEL_WIDE} />
      {MODE_ITEMS[mode].length > 0 && (
        <>
          <h3>{RAID_MODE_DEFS[mode].label}</h3>
          <ItemList items={MODE_ITEMS[mode]} />
        </>
      )}
      <h3>敵と射撃条件</h3>
      <ItemList items={enemyItems(enemy)} />
      <h3>画面に無い入力の既定</h3>
      <ItemList items={INPUT_DEFAULTS} />
      {order === 'combatPower' && (
        <>
          <h3>一覧の並び</h3>
          <ItemList items={[COMBAT_POWER_TIES]} />
        </>
      )}
      {eventNotes.length > 0 && (
        <>
          <h3>敵の出来事</h3>
          <ItemList items={eventNotes.map((n) => ({ level: n.level, text: n.message.ja }))} />
        </>
      )}
      {filled.map((slot) => {
        const items = slotNoteItems(slot, reads);
        return (
          <section key={slot.index}>
            <h3>
              スロット {slot.index + 1} {slot.character.name.ja}
            </h3>
            {items.length === 0 ? <p className="hint">なし（すべて対応）</p> : <ItemList items={items} />}
          </section>
        );
      })}
    </details>
  );
}
