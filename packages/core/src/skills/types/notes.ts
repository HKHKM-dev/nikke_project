// スキル定義の型（DSL の語彙）のうち、対応状況と、notes（未対応・前提の外などの注記）の語彙。読み込みの検査は ../parse/notes.ts。notes の形（SkillNote・NoteEffect）と deriveSkillSupport は SkillEffect を読むので definition.ts
import type { LocalizedText } from '../../types.ts';
import { BUFF_STATS } from './stat.ts';
import { BUFF_TARGETS } from './target.ts';
import { BUFF_TRIGGERS, SHOT_COUNT_KINDS } from './trigger.ts';

/**
 * スロットの対応状況（plan/design-skill-note-kinds.md 2.2 節）。定義には書かず、効果の有無と unimplemented の notes の有無から
 * 読み込みで決める（deriveSkillSupport）。noEffect = モデルの前提の中でダメージに効く効果が無い（notes が noDamage・outOfScope・modeling・
 * indirect だけ）
 */
export type SkillSupport = 'supported' | 'partial' | 'unsupported' | 'noEffect';

/**
 * notes の種類（plan/design-skill-note-kinds.md 2.1 節）。unimplemented = 前提の中でダメージに効く（効きうる）のに定義していない、
 * outOfScope = モデルの前提（静止単体ボス・被弾なし・味方が倒れない・パーツ／阻止部位／バリアなし。要件 5.2 節）では起きない・効かない、
 * noDamage = どの編成・敵でも与ダメージを変えない、modeling = 扱っていない効果ではなく扱い方の補足。
 * 分類の設計書の論点 7（plan/design-indirect-notes.md 1.1 節）: indirect = それ自体は与ダメージを変えないが、経路（path）の値や有無を
 * 動かし、その経路を読む効果（reads）が編成にいる時だけ効く
 */
export type SkillNoteKind = 'unimplemented' | 'outOfScope' | 'noDamage' | 'modeling' | 'indirect';
export const SKILL_NOTE_KINDS = [
  'unimplemented',
  'outOfScope',
  'noDamage',
  'modeling',
  'indirect',
] as const satisfies readonly SkillNoteKind[];

/**
 * 分類の設計書の論点 7（plan/design-indirect-notes.md 1.3 節）: 間接に効く経路。間接の notes の path（動かす側）と、効果・notes の
 * reads（読む側）に書く
 */
export const INDIRECT_PATHS = ['hp', 'defense', 'barrier', 'decoy', 'cover', 'pierce', 'pellet', 'debuff'] as const;
export type IndirectPath = (typeof INDIRECT_PATHS)[number];

/** 経路の名前（plan/skills.md と画面） */
export const INDIRECT_PATH_NAMES: Record<IndirectPath, LocalizedText> = {
  hp: { ja: 'HP', en: 'HP' },
  defense: { ja: '防御力', en: 'DEF' },
  barrier: { ja: 'バリア', en: 'Barrier' },
  decoy: { ja: 'デコイ', en: 'Decoy' },
  cover: { ja: '遮蔽物', en: 'Cover' },
  pierce: { ja: '貫通', en: 'Pierce' },
  pellet: { ja: 'ペレット', en: 'Pellet' },
  /** デバフ解除が動かし、デバフの状態（ほろ酔い）を付ける効果が読む（plan/design-indirect-notes.md の経過） */
  debuff: { ja: 'デバフ', en: 'Debuff' },
};

/**
 * 効果・notes の根拠の結論の ID（`C-NNNN`。1 つ以上・重複なし）。どの結論が効果を裏付けるかは、定義のこの欄を正にする
 * （結論の側からは生成物の plan/claims.md・plan/skills.md で引く）。実在と状態の検査は records/skills.ts（npm run records:check・npm test）。
 * モデルの計算には使わない
 */
export type ClaimRefs = { claims?: string[] };

/** 分類の設計書の論点 7（plan/design-indirect-notes.md 1.2 節）: 読む側の印。その経路の値や有無で、値・対象・条件・きっかけ・維持が決まる */
export type IndirectReads = { reads?: IndirectPath[] };

/**
 * notes の効く先のきっかけ（plan/design-minimal-relevance.md 3.3 節）。定義のトリガーの名前（BuffTrigger・回数トリガーの
 * count・時間の周期は timer・効果名のトリガーは applied・溜めの周期は chargeTick・溜めが満ちた時は chargeFull。records/relevance.ts の
 * triggerNameOf と同じ名前）に、damaged（自分が被弾した時。射撃場 3 分モードの的の反撃で起きうる）を足したもの
 */
export const NOTE_EFFECT_TRIGGERS = [
  ...BUFF_TRIGGERS,
  ...SHOT_COUNT_KINDS,
  'timer',
  'applied',
  'chargeTick',
  'chargeFull',
  'chargeHeld',
  'damaged',
] as const;
export type NoteEffectTrigger = (typeof NOTE_EFFECT_TRIGGERS)[number];

/**
 * notes の効く先の stat（plan/design-minimal-relevance.md 11.8 節）。notes の効く先は計算の語彙（BuffStat）と同じで、
 * notes にも BuffStat をそのまま書ける
 */
export const NOTE_EFFECT_STATS = BUFF_STATS;
export type NoteEffectStat = (typeof NOTE_EFFECT_STATS)[number];

/** notes の効く先にだけ使う対象。enemy は敵（デバフ） */
export const NOTE_EFFECT_TARGETS = [...BUFF_TARGETS, 'enemy'] as const;
export type NoteEffectTarget = (typeof NOTE_EFFECT_TARGETS)[number];

/** notes の効く先の欄で、語彙で書けないもの。判定では「何にでも当たる」とみなす */
export type Unknown = 'unknown';
