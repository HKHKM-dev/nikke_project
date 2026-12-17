// 未対応・近似・仮定の一覧（components/NotesSummary.tsx）の、スロットごとの行（スキル・計算のモデル・育成の注記）。
// 最適編成計算の提案の印（partySearch/buildStore.ts）も、同じ行で「未対応」と「間接」を数える。
// 間接の notes は、その経路を読む効果・notes が編成にあるときだけ出す（plan/design-optimal-party-build-stage2b.md 3.2 節）
import {
  INDIRECT_PATH_NAMES,
  SKILL_SLOTS,
  applyTreasure,
  teamReadPaths,
  type Element,
  type IndirectPath,
} from '@nikke/core';
import type { NotesSummarySlot } from './calcView.ts';
import { SKILL_SLOT_LABEL, formatBuildEffectSource } from './skillLabels.ts';

/** 一覧の 1 行 */
export type NoteItem = {
  level: 'unsupported' | 'indirect' | 'outOfScope' | 'approx' | 'assumed' | 'noDamage' | 'modeling' | 'default';
  text: string;
};

/** 経路を読む効果が、編成に無い */
export const NO_READS: ReadonlySet<IndirectPath> = new Set();

/** 編成（一覧の枠）の誰かの効果か notes が読む経路（宝物版に差し替えた後のスキル定義で見る。core の teamReadPaths） */
export function teamReadsOf(
  slots: readonly (NotesSummarySlot | null)[],
  enemyElement: Element | null,
): ReadonlySet<IndirectPath> {
  return teamReadPaths(
    slots.map((slot) => {
      if (slot === null) return null;
      const definition = slot.skills.kind === 'ready' ? slot.skills.definition : null;
      const treated = applyTreasure(slot.character, definition, slot.treasurePhase);
      return { character: treated.character, definition: treated.definition ?? null };
    }),
    enemyElement,
  );
}

/** reads: 編成の読む経路（teamReadsOf） */
export function slotNoteItems(slot: NotesSummarySlot, reads: ReadonlySet<IndirectPath>): NoteItem[] {
  const items: NoteItem[] = [];
  const { skills } = slot;
  if (skills.kind === 'undefined') {
    items.push({ level: 'unsupported', text: 'スキル定義なし（通常攻撃のみで計算。味方からのバフは受ける）' });
  } else if (skills.kind === 'error') {
    items.push({ level: 'unsupported', text: `スキル定義を読み込めませんでした: ${skills.message}` });
  } else if (skills.kind === 'ready') {
    // 計算と同じく宝物版に差し替えてから見る
    const { character, definition } = applyTreasure(slot.character, skills.definition, slot.treasurePhase);
    for (const s of SKILL_SLOTS) {
      const entry = definition?.skills[s];
      if (!entry) continue;
      const name = `${SKILL_SLOT_LABEL[s]}「${character.skills[s].name.ja}」`;
      // notes の種類で分ける（plan/design-skill-note-kinds.md 2.3 節）。計算に無関係・補足も、スキル欄が無いのでここに出す
      // 間接は、その経路を読む側が編成にいるときだけ出す
      const notes = entry.notes ?? [];
      if (entry.support === 'partial' || entry.support === 'unsupported') {
        const what = entry.support === 'partial' ? '一部対応' : '未対応';
        const text = notes
          .filter((n) => n.kind === 'unimplemented')
          .map((n) => n.ja)
          .join('、');
        items.push({ level: 'unsupported', text: `${name}は${what}: ${text}` });
      }
      for (const n of notes) {
        if (n.kind === 'outOfScope' || n.kind === 'noDamage' || n.kind === 'modeling')
          items.push({ level: n.kind, text: `${name}: ${n.ja}` });
        if (n.kind === 'indirect' && n.path !== undefined && reads.has(n.path)) {
          // 英字で終わる名前（HP）は、後ろを空ける
          const path = INDIRECT_PATH_NAMES[n.path].ja.replace(/(?<=[A-Za-z])$/, ' ');
          items.push({
            level: 'indirect',
            text: `${name}: ${n.ja}（${path}を読む効果が編成にあるので、ダメージが変わりえます）`,
          });
        }
      }
      for (const e of entry.effects) if (e.assumes) items.push({ level: 'assumed', text: `${name}: ${e.assumes.ja}` });
    }
  }
  for (const note of slot.modelNotes) items.push({ level: note.level, text: note.message.ja });
  for (const note of slot.buildNotes) {
    items.push({ level: 'unsupported', text: `育成 ${formatBuildEffectSource(note.source)}: ${note.message.ja}` });
  }
  return items;
}

/** その枠に、「未対応」に数えるものと、「間接」（読む側が編成にいる間接の notes）があるか */
export function slotMarks(
  slot: NotesSummarySlot,
  reads: ReadonlySet<IndirectPath>,
): { unsupported: boolean; indirect: boolean } {
  const items = slotNoteItems(slot, reads);
  return {
    unsupported: items.some((item) => item.level === 'unsupported'),
    indirect: items.some((item) => item.level === 'indirect'),
  };
}
