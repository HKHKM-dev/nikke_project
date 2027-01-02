// スキル定義の根拠（plan/skills-guide.md 3 節）。定義の効果・notes に書いた結論の ID（claims）を結論の台帳と突き合わせ、
// キャラ × スロットの対応状況の一覧（plan/skills.md）を生成する。
// 効果と結論の対応は定義の claims を正にし、結論の側（plan/claims.md の「定義」の行）へは生成で逆に引く。
// 結論の model の文が定義の場所（`data/skills/830.json` の skill1 の effects[0] など）を書いているときは、その場所が
// 定義の claims でその結論を指しているかも確かめる（効果の並べ替えで文が古くなるのを止める）。
import {
  isStateGrant,
  INDIRECT_PATH_NAMES,
  SKILL_NOTE_KINDS,
  SKILL_SLOTS,
  isAllStackableChange,
  contentStatOf,
  type IndirectPath,
  type SkillDefinition,
  type SkillEffect,
  type SkillEntry,
  type SkillNoteKind,
  type SkillSupport,
} from '../skills/types.ts';
import { UNDEFINED_TREASURE_ENTRY } from '../skills/treasure.ts';
import type { LocalizedText, SkillSlot } from '../types.ts';
import type { Claim, ClaimState } from './claims.ts';
import { chunks, mdTable, partFile, partHeader, partLink, rangeText, type DocPart, type SplitDoc } from './split.ts';

export type SkillRoot = 'skills' | 'treasureSkills';
const SKILL_ROOTS: readonly SkillRoot[] = ['skills', 'treasureSkills'];

/**
 * 定義済みのキャラ（resourceId の昇順）。treasureSlots は宝物の全段階で宝物版になるスロット（宝物が無ければ空か省略）。
 * plan/skills.md は、そのうち宝物版の定義が無いスロットを、計算と同じく unsupported として出す（skills/treasure.ts）
 */
export type DefinedCharacter = {
  definition: SkillDefinition;
  name: LocalizedText;
  treasureSlots?: readonly SkillSlot[];
};

/**
 * 定義の中の場所。index が無いのは「そのスロットの notes のどれか」（結論の model の「skill1 の notes」）。
 * subIndex は状態の付与の中身の項目（effects[2].contents[0]。plan/design-named-state-impl.md 1.8 節）
 */
export type SkillPlace = {
  resourceId: number;
  root: SkillRoot;
  slot: SkillSlot;
  part: 'effects' | 'notes';
  index?: number;
  subIndex?: number;
};

/** `data/skills/352.json` の treasureSkills.skill1 の effects[1]（基礎版は skills. を省く。中身の項目は effects[2].contents[0]） */
export function formatPlace(p: SkillPlace): string {
  const slot = p.root === 'skills' ? p.slot : `${p.root}.${p.slot}`;
  const part =
    p.index === undefined
      ? p.part
      : `${p.part}[${p.index}]${p.subIndex === undefined ? '' : `.contents[${p.subIndex}]`}`;
  return `\`data/skills/${p.resourceId}.json\` の ${slot} の ${part}`;
}

/**
 * 定義のスロット（基礎版 → 宝物版、それぞれスロットの順）。treasureSlots（宝物版になるスロット）を渡すと、宝物版の定義が無いスロットを、
 * 計算と同じ unsupported の項目（skills/treasure.ts の UNDEFINED_TREASURE_ENTRY）で入れる
 */
export function entriesOf(
  def: SkillDefinition,
  treasureSlots: readonly SkillSlot[] = [],
): { root: SkillRoot; slot: SkillSlot; entry: SkillEntry }[] {
  return SKILL_ROOTS.flatMap((root) =>
    SKILL_SLOTS.flatMap((slot) => {
      const entry =
        root === 'skills'
          ? def.skills[slot]
          : (def.treasureSkills?.[slot] ?? (treasureSlots.includes(slot) ? UNDEFINED_TREASURE_ENTRY : undefined));
      return entry === undefined ? [] : [{ root, slot, entry }];
    }),
  );
}

/**
 * 状態の付与の中身のうち、claims を持つ項目（と位置）。最小構成の検査は、これを付与とは別の要素に数える
 * （付与の claims は状態の窓、項目の claims は中身の値の根拠。plan/design-named-state-impl.md 1.8 節）
 */
export function claimedContentsOf(e: SkillEffect) {
  if (!isStateGrant(e)) return [];
  return (e.contents ?? []).flatMap((item, subIndex) =>
    item.claims === undefined ? [] : [{ item, subIndex, claims: item.claims }],
  );
}

/** 定義の効果・notes（と状態の付与の中身の項目）のうち claims を書いたもの（定義の中の順） */
export function claimCitations(def: SkillDefinition): { place: SkillPlace; claims: string[] }[] {
  const out: { place: SkillPlace; claims: string[] }[] = [];
  for (const { root, slot, entry } of entriesOf(def)) {
    const base = { resourceId: def.resourceId, root, slot };
    entry.effects.forEach((e, index) => {
      if (e.claims !== undefined) out.push({ place: { ...base, part: 'effects', index }, claims: e.claims });
      for (const { subIndex, claims } of claimedContentsOf(e))
        out.push({ place: { ...base, part: 'effects', index, subIndex }, claims });
    });
    entry.notes?.forEach((n, index) => {
      if (n.claims !== undefined) out.push({ place: { ...base, part: 'notes', index }, claims: n.claims });
    });
  }
  return out;
}

/** 結論 ID → それを claims に書いた定義の場所（plan/claims.md の「定義」の行） */
export function definitionPlacesByClaim(characters: readonly DefinedCharacter[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const { definition } of characters) {
    for (const { place, claims } of claimCitations(definition)) {
      for (const id of claims) map.set(id, [...(map.get(id) ?? []), formatPlace(place)]);
    }
  }
  return map;
}

const MODEL_FILE = /data\/skills\/(\d+)\.json/g;
const MODEL_TOKEN =
  /(?:\b(treasureSkills|skills)\.)?\b(skill1|skill2|burst)\b(?!\.)|\b(effects|notes)\b(?:\[(\d+)\](?:\.contents\[(\d+)\])?)?|全スロット/g;

/**
 * 結論の model の文から、定義のファイルと場所を拾う。ファイル名の後から次のファイル名までを、
 * 「(treasureSkills.|skills.)skill1 の effects[0]」「burst の effects[0]（…）と effects[2]」「skill1 の notes」「全スロットの notes」の形で読む。
 * 場所の書かれていないファイル（「S1 の段の gaugeHits」など）は、場所を空で返す
 */
export function definitionPlacesInModel(model: string): Map<number, SkillPlace[]> {
  const files = [...model.matchAll(MODEL_FILE)];
  const out = new Map<number, SkillPlace[]>();
  files.forEach((m, i) => {
    const resourceId = Number(m[1]);
    const segment = model.slice(m.index + m[0].length, files[i + 1]?.index ?? model.length);
    const places = out.get(resourceId) ?? [];
    let root: SkillRoot = 'skills';
    let slots: SkillSlot[] = [];
    for (const t of segment.matchAll(MODEL_TOKEN)) {
      if (t[0] === '全スロット') {
        root = 'skills';
        slots = [...SKILL_SLOTS];
      } else if (t[2] !== undefined) {
        root = (t[1] as SkillRoot | undefined) ?? 'skills';
        slots = [t[2] as SkillSlot];
      } else if (t[3] !== undefined) {
        const part = t[3] as 'effects' | 'notes';
        // effects は番号つきだけを場所とみなす（「効果の effects」のような語は読まない）
        if (part === 'effects' && t[4] === undefined) continue;
        for (const slot of slots) {
          places.push({
            resourceId,
            root,
            slot,
            part,
            ...(t[4] === undefined ? {} : { index: Number(t[4]) }),
            ...(t[5] === undefined ? {} : { subIndex: Number(t[5]) }),
          });
        }
      }
    }
    out.set(resourceId, places);
  });
  return out;
}

function citedAt(def: SkillDefinition, place: SkillPlace, claimId: string): boolean | undefined {
  const entry = place.root === 'skills' ? def.skills[place.slot] : def.treasureSkills?.[place.slot];
  if (entry === undefined) return undefined;
  const items: { claims?: string[] }[] = place.part === 'effects' ? entry.effects : (entry.notes ?? []);
  if (place.index === undefined) return items.length === 0 ? undefined : items.some((x) => x.claims?.includes(claimId));
  if (place.subIndex !== undefined) {
    const effect = entry.effects[place.index];
    const item = effect !== undefined && isStateGrant(effect) ? effect.contents?.[place.subIndex] : undefined;
    return item === undefined ? undefined : (item.claims?.includes(claimId) ?? false);
  }
  const item = items[place.index];
  return item === undefined ? undefined : (item.claims?.includes(claimId) ?? false);
}

/**
 * 定義の claims と結論の突き合わせ。
 * - 定義の claims が指す結論は実在し、棄却でない（棄却なら置き換えた結論を指す）
 * - 棄却でない結論の model が定義の場所を書いていれば、その場所があり、claims でその結論を指している。
 *   ファイルだけを書いていれば、そのファイルのどこかの claims がその結論を指している
 */
export function validateSkillClaims(characters: readonly DefinedCharacter[], claims: readonly Claim[]): string[] {
  const errors: string[] = [];
  const byId = new Map(claims.map((c) => [c.id, c]));
  const defs = new Map(characters.map((c) => [c.definition.resourceId, c.definition]));
  for (const { definition } of characters) {
    for (const { place, claims: ids } of claimCitations(definition)) {
      for (const id of ids) {
        const claim = byId.get(id);
        if (claim === undefined) errors.push(`${formatPlace(place)}: 結論 ${id} が無い`);
        else if (claim.state === '棄却') {
          const by = claims.filter((c) => c.replaces.includes(id)).map((c) => c.id);
          errors.push(
            `${formatPlace(place)}: 結論 ${id} は棄却（${by.length > 0 ? `置き換えた ${by.join('・')} を指す` : '置き換えた結論を指す'}）`,
          );
        }
      }
    }
  }
  for (const claim of claims) {
    if (claim.state === '棄却') continue;
    for (const [resourceId, places] of definitionPlacesInModel(claim.model)) {
      const def = defs.get(resourceId);
      if (def === undefined) {
        errors.push(`${claim.id}: モデル側の data/skills/${resourceId}.json が定義に無い`);
        continue;
      }
      if (places.length === 0) {
        const cited = claimCitations(def).some((c) => c.claims.includes(claim.id));
        if (!cited)
          errors.push(
            `${claim.id}: モデル側に data/skills/${resourceId}.json があるが、定義のどの claims もこの結論を指していない`,
          );
        continue;
      }
      for (const place of places) {
        const cited = citedAt(def, place, claim.id);
        if (cited === undefined) errors.push(`${claim.id}: モデル側の ${formatPlace(place)} が定義に無い`);
        else if (!cited)
          errors.push(`${claim.id}: モデル側の ${formatPlace(place)} の claims がこの結論を指していない`);
      }
    }
  }
  return [...errors, ...validateClaimSubjects(characters, claims)];
}

/**
 * 結論の subject.places に書いた定義の場所が、定義の claims でこの結論を
 * 指しているか（plan/design-minimal-relevance.md 3.2 節）。場所の書き方は formatPlace と同じ（バッククォートは省いてよい）
 */
export function validateClaimSubjects(characters: readonly DefinedCharacter[], claims: readonly Claim[]): string[] {
  const errors: string[] = [];
  const cited = definitionPlacesByClaim(characters);
  const plain = (s: string) => s.replaceAll('`', '').trim();
  for (const claim of claims) {
    const subject = claim.subject;
    if (subject === undefined || !('places' in subject) || !Array.isArray(subject.places)) continue;
    const ok = new Set((cited.get(claim.id) ?? []).map(plain));
    for (const place of subject.places)
      if (typeof place === 'string' && !ok.has(plain(place)))
        errors.push(`${claim.id}: subject.places の「${place}」は、定義の claims でこの結論を指す場所でない`);
  }
  return errors;
}

// ---- plan/skills.md（生成） ----

const SKILLS_HEADER = `# スキル定義の対応状況

- **このファイルは生成する（手で書かない）**。定義は \`packages/core/data/skills/{resourceId}.json\` に置き、\`npm run records:check\` で作り直す（[skills-guide.md](skills-guide.md) 3 節）。
- キャラ × スロットごとに、対応状況と、効果・notes と、その根拠の結論（定義の \`claims\`。後ろの括弧は結論の状態）を並べる。結論の中身は [claims.md](claims.md)。
- 対応状況は効果と notes の種類から決まる（[design-skill-note-kinds.md](design-skill-note-kinds.md) 2.2 節）: \`supported\`（効果あり・未対応なし）・\`partial\`（効果あり・未対応あり）・\`unsupported\`（効果なし・未対応あり）・\`noEffect\`（前提の中でダメージに効く効果なし）。宝物を持つキャラで宝物版の定義が無いスロットは、計算と同じく \`unsupported\`（画面のキャラの選択肢の「（未）」も同じ判定。\`data/skills/support.json\`）。
- notes の種類（同 2.1 節）: 未対応（前提の中でダメージに効くのに定義していない）・前提の外（静止単体ボス・被弾なしなどの前提では起きない）・計算に無関係・補足・間接（それ自体は与ダメージを変えず、経路（HP・防御力・バリアなど）を読む効果のある編成でだけ効く。括弧は経路。[design-indirect-notes.md](design-indirect-notes.md)）。「読む:」は、その経路を読む効果・notes の印。
- 「根拠なし」は、まだ結論に結び付けていない効果・notes。Stage 11 までの定義は、最小構成の録画の読み直しか新しい撮影で結論を作ったときに結び付ける（凍結の記録からは写さない。[skills-guide.md](skills-guide.md) 0 節）。`;

function triggerLabel(e: SkillEffect): string | undefined {
  if (!('trigger' in e)) return undefined;
  const t = e.trigger;
  if (typeof t === 'string') return t;
  if ('everySeconds' in t)
    return t.since === undefined
      ? `${t.everySeconds} 秒ごと`
      : `${t.since.applied} の間 ${t.everySeconds} 秒ごと${t.atStart === true ? '（付いた時から）' : ''}`;
  if ('applied' in t) return `${t.applied} が適用された時`;
  if ('buffApplied' in t) return `${t.buffApplied} 増加効果が適用された時`;
  if ('fullStack' in t) return `${t.fullStack} のフルスタック`;
  if ('ended' in t) return `${t.ended} が終了した時`;
  if ('weaponChangeEnd' in t) return '使用武器の変更が終了した時';
  if ('reloadEnd' in t) return '最大弾数のリロードが完了した時';
  if ('coverHealed' in t) return '遮蔽物の HP を回復した時';
  if ('counterFull' in t) return `${t.counterFull} が最大になった時`;
  if ('counterUp' in t) return `${t.counterUp} が上がった時`;
  if ('stateStacks' in t) return `${t.stateStacks} の値 ${String(t.everyRef).padStart(2, '0')} スタックごと`;
  if ('chargeTick' in t) return `チャージ中の ${t.chargeTick.everySeconds} 秒ごと`;
  if ('chargeFull' in t) return 'フルチャージした時';
  if ('chargeHeld' in t) return `フルチャージを ${t.chargeHeld.seconds} 秒以上維持した時`;
  // 下がったフレームに発火する（続く長さは維持で決まる。selfHpAbove なら閾値以下の間、秒の維持なら N 秒）
  if ('selfHpAtMostRef' in t) return '自分の HP が閾値以下に下がった時';
  if ('skillFired' in t) return `${t.skillFired} を発動した時`;
  if ('adjacentHpAtMostRef' in t) return '両隣の味方のうち 1 機の HP が閾値以下に下がった時';
  if ('adjacentHpFull' in t) return '両隣の味方のうち 1 機の HP が最大になった時';
  if ('summon' in t) return `${t.summon} の攻撃（機数で決まる間隔）`;
  return t.count;
}

/**
 * 常時の効果の while（「temporaryModification のフルスタックの間」「〈状態〉 N スタック以上の間」「〈状態〉の間」）。
 * while の無い効果は undefined
 */
function whileLabel(e: SkillEffect): string | undefined {
  if (e.kind !== 'passive' || e.while === undefined) return undefined;
  if ('selfCounter' in e.while) return `${e.while.selfCounter.counter} ${e.while.selfCounter.atLeast} 以上の間`;
  const { state, stacks, stacksRef } = e.while.selfState;
  if (stacks === 'full') return `${state} のフルスタックの間`;
  if (stacks !== undefined) return `${state} ${stacks} スタック以上の間`;
  if (stacksRef !== undefined) return `${state} の説明文の値（${stacksRef}）スタック以上の間`;
  return `${state} の間`;
}

/** 効果の短い説明（kind・トリガー・stat か damageType。状態の付与は状態と中身の stat、解除は外す状態） */
export function effectLabel(e: SkillEffect): string {
  const detail = isStateGrant(e)
    ? `${e.state}${e.contents === undefined ? '' : `（${e.contents.map(contentStatOf).join('・')}）`}`
    : e.kind === 'removeState'
      ? e.state
      : e.kind === 'removeDebuff'
        ? `${e.immunity === true ? 'デバフ効果免疫' : 'デバフ'} ${e.count} 個${e.target === 'debuffedRandom' ? `（デバフのかかった味方 ${e.targetCount ?? `値 ${e.targetCountRef}`} 機）` : ''}`
        : e.kind === 'stackChange'
          ? isAllStackableChange(e)
            ? e.decrease
              ? 'スタック可能デバフの全部（減少）'
              : 'スタック可能バフの全部'
            : `${e.state}${e.decrease ? '（減少）' : ''}`
          : e.kind === 'counterChange'
            ? `${e.counter}${e.decrease ? '（減少）' : ''}`
            : e.kind === 'summon'
              ? `${e.summon} ${e.lifetimesSeconds.length} 機`
              : 'stat' in e
                ? e.stat
                : 'damageType' in e
                  ? e.damageType
                  : undefined;
  return [e.kind, triggerLabel(e), whileLabel(e), detail].filter((x) => x !== undefined).join('・');
}

const NOTE_KIND_LABEL: Record<SkillNoteKind, string> = {
  unimplemented: '未対応',
  outOfScope: '前提の外',
  noDamage: '計算に無関係',
  modeling: '補足',
  indirect: '間接',
};

/** 分類の設計書の論点 7（plan/design-indirect-notes.md 5 節）: 間接の経路と、読む側の印 */
const pathName = (p: IndirectPath) => INDIRECT_PATH_NAMES[p].ja;
const readsLabel = (reads: readonly IndirectPath[] | undefined) =>
  reads === undefined ? '' : `（読む: ${reads.map(pathName).join('・')}）`;
const SUPPORT_ORDER: readonly SkillSupport[] = ['supported', 'partial', 'unsupported', 'noEffect'];

function claimList(ids: readonly string[] | undefined, states: ReadonlyMap<string, ClaimState>): string {
  if (ids === undefined) return '根拠なし';
  return ids.map((id) => `${id}（${states.get(id) ?? '不明'}）`).join('、');
}

/** 中身の 1 ファイルのキャラの数（plan/design-generated-split.md 4.1 節） */
export const SKILL_CHARACTERS_PER_PART = 100;

/**
 * plan/skills.md（入口）と plan/skills/（中身）。入口は決まりと件数と、中身のファイルごとのキャラの名前。中身はキャラを resourceId の
 * 昇順に SKILL_CHARACTERS_PER_PART 体ずつ。スロットは基礎版 → 宝物版の順
 */
export function renderSkills(characters: readonly DefinedCharacter[], claims: readonly Claim[]): SplitDoc {
  const states = new Map(claims.map((c) => [c.id, c.state]));
  let effects = 0;
  let citedEffects = 0;
  let notes = 0;
  let citedNotes = 0;
  const noteKinds = new Map<SkillNoteKind, number>(SKILL_NOTE_KINDS.map((k) => [k, 0]));
  const supports = new Map<SkillSupport, number>();
  const characterLines = ({ definition, name, treasureSlots = [] }: DefinedCharacter): string[] => {
    const body = ['', `## ${definition.resourceId} ${name.ja}`, ''];
    for (const { root, slot, entry } of entriesOf(definition, treasureSlots)) {
      body.push(`- **${root === 'skills' ? slot : `宝物版 ${slot}`}**: ${entry.support}`);
      supports.set(entry.support, (supports.get(entry.support) ?? 0) + 1);
      entry.effects.forEach((e, i) => {
        effects++;
        if (e.claims !== undefined) citedEffects++;
        body.push(`  - effects[${i}] ${effectLabel(e)}${readsLabel(e.reads)}: ${claimList(e.claims, states)}`);
        // 中身の項目に claims があれば、項目の行も出す（無い項目の根拠は付与の claims）
        if (!isStateGrant(e)) return;
        e.contents?.forEach((c, j) => {
          if (c.claims !== undefined)
            body.push(`    - contents[${j}] ${contentStatOf(c)}: ${claimList(c.claims, states)}`);
        });
      });
      entry.notes?.forEach((n, i) => {
        notes++;
        if (n.claims !== undefined) citedNotes++;
        noteKinds.set(n.kind, noteKinds.get(n.kind)! + 1);
        const kind = `${NOTE_KIND_LABEL[n.kind]}${n.path === undefined ? '' : `（${pathName(n.path)}）`}${readsLabel(n.reads)}`;
        body.push(`  - notes[${i}] ${kind}: ${n.ja}: ${claimList(n.claims, states)}`);
      });
    }
    return body;
  };
  const rows: string[][] = [];
  const parts: DocPart[] = chunks(characters, SKILL_CHARACTERS_PER_PART).map((part, i) => {
    const file = partFile(i + 1);
    const ids = (c: DefinedCharacter) => String(c.definition.resourceId);
    const range = `resourceId ${rangeText(ids(part[0]!), ids(part.at(-1)!))}`;
    rows.push([partLink('skills.md', file), part.map((c) => `${c.definition.resourceId} ${c.name.ja}`).join('、')]);
    const body = [partHeader(`スキル定義の対応状況（${i + 1}）`, 'skills.md', range), ...part.flatMap(characterLines)];
    return { file, body: `${body.join('\n')}\n` };
  });
  const summary = `件数: キャラ ${characters.length}・効果 ${effects}（根拠あり ${citedEffects}）・notes ${notes}（根拠あり ${citedNotes}）`;
  const kindSummary = `notes の種類: ${SKILL_NOTE_KINDS.map((k) => `${NOTE_KIND_LABEL[k]} ${noteKinds.get(k)}`).join('・')}`;
  const supportSummary = `スロット: ${SUPPORT_ORDER.map((s) => `${s} ${supports.get(s) ?? 0}`).join('・')}`;
  const index = [SKILLS_HEADER, '', summary, '', kindSummary, '', supportSummary];
  if (rows.length > 0)
    index.push(
      '',
      '## ファイル',
      '',
      `キャラは resourceId の順に ${SKILL_CHARACTERS_PER_PART} 体ずつのファイルに分けてある。`,
      '',
      mdTable(['ファイル', 'キャラ'], rows),
    );
  return { index: `${index.join('\n')}\n`, parts };
}
