// 未対応・近似・仮定の一覧（components/NotesSummary.tsx）の、スロットごとの行（スキル・計算のモデル・育成の注記）。
// 最適編成計算の提案の印（partySearch/buildStore.ts）も、同じ行で「未対応」を数える
import { SKILL_SLOTS, applyTreasure } from '@nikke/core';
import type { NotesSummarySlot } from './calcView.ts';
import { SKILL_SLOT_LABEL, formatBuildEffectSource } from './skillLabels.ts';

/** 一覧の 1 行 */
export type NoteItem = {
  level: 'unsupported' | 'outOfScope' | 'approx' | 'assumed' | 'noDamage' | 'modeling' | 'default';
  text: string;
};

export function slotNoteItems(slot: NotesSummarySlot): NoteItem[] {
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
      // （間接は、読む側のいる編成で最小構成の検査が見るもので、ここには出さない）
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

/** その枠に、「未対応」に数えるものがあるか */
export function slotHasUnsupported(slot: NotesSummarySlot): boolean {
  return slotNoteItems(slot).some((item) => item.level === 'unsupported');
}
