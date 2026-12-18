// 最適編成計算の提案を、編成の行で見る（モダン UI のプレビュー。plan/design-optimal-party-build-preview.md 3 節）。
// 提案の欄が渡す中身と、行ごとの出し方（入れた後の並び・番号の下の値と差）
import { formatDamage, percentDiff } from './format.ts';
import { membersMovingIn } from './parties.ts';
import type { Members } from './partySearch/search.ts';

/** 提案の欄（PartyBuildPanel・PartySearchPanel・SavedProposals）が渡す、プレビューの中身 */
export type ProposalPreview = {
  /** 元の欄（build・search は、その探索の提案が消えたらプレビューを出る。saved は、探索の間は置けない） */
  source: 'build' | 'search' | 'saved';
  /** 「入れる」（元の欄の「入れる」と同じ関数） */
  adopt: () => void;
  /** 置く編成（編成の番号 → 枠の順のニケ）。「入れる」が置くものと同じ */
  built: ReadonlyMap<number, Members>;
  /** 置く編成ごとの、提案の値と、比べるいまの値（比べないときは null） */
  rows: ReadonlyMap<number, { total: number | null; currentTotal: number | null }>;
  /** 帯に出す値と、比べるいまの値。null: 出さない（一部の編成だけを置くとき。入れた後の合計は計算していない） */
  total: { label: string; value: number | null; currentTotal: number | null } | null;
  /** 帯に添える文（値が古い、など） */
  notes: readonly string[];
};

/** 編成の行 1 つの出し方 */
export type PreviewRow = {
  /** 入れた後の並び */
  members: Members;
  /** いまの並び（違う枠に印を付ける） */
  current: Members;
  /** 番号の下のダメージ（出せない値は「—」） */
  total: string;
  /** その下の、いまとの差（出さないときは null） */
  diff: string | null;
};

/**
 * 編成の行ごとの出し方。currents: 全部の編成の、いまのニケ。liveTotals: 編成ごとの、いまのダメージ。
 * 置かない編成は、置く編成へ移るニケの枠を空きにする（parties.ts の withBuiltParties と同じ）。空きができる行の値は「—」。
 * 差は、置く編成のうち、並びが変わり、値を比べられる行にだけ出す
 */
export function previewRowsOf(
  preview: ProposalPreview,
  currents: readonly Members[],
  liveTotals: readonly (number | null | undefined)[],
): PreviewRow[] {
  const moving = membersMovingIn(preview.built.values());
  return currents.map((current, party) => {
    const placed = preview.built.get(party);
    if (placed === undefined) {
      const members = current.map((id) => (moving.has(id) ? null : id));
      const vacated = members.some((id, i) => id !== current[i]);
      return { members, current, total: vacated ? '—' : formatDamage(liveTotals[party] ?? null), diff: null };
    }
    const value = preview.rows.get(party);
    const total = value?.total ?? null;
    const currentTotal = value?.currentTotal ?? null;
    const changed = placed.some((id, i) => id !== current[i]);
    return {
      members: placed,
      current,
      total: formatDamage(total),
      diff: changed && total !== null && currentTotal !== null ? percentDiff(total, currentTotal) : null,
    };
  });
}
