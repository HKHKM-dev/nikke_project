// 枠の条件の注記（画面と CLI に出す文）。条件と着地点の計画は sim/frame/landing.ts。
import { type EnemyInput, type ModelNote, conditionNotes } from '../damage.ts';
import { LANDING_BANDS, LANDING_BAND_LABEL } from '../../enemies.ts';
import { SKILL_SLOTS } from '../../skills/types.ts';
import type { TeamSlotInput } from '../../team.ts';
import type { TargetProfile, LandingBand, CharacterData } from '../../types.ts';
import { framesToGameSeconds } from '../../time.ts';
import {
  type LandingPlan,
  type AutoConditionSummary,
  type LandingPart,
  isAutoCondition,
  stickCoreFromCondition,
} from './landing.ts';
import {
  hitRateUpRaisesBulletHitRate,
  targetRateOf,
  projectileRowListedUnmeasured,
  projectileKeyOf,
} from './landingRates.ts';

/**
 * 枠の条件の注記。弾丸命中率の近似（damage.ts の conditionNotes）は、自動の枠なら使った弾丸命中率の
 * 発数平均で出す。自動の枠の注記（landingNotes）を続ける
 */
export function slotConditionNotes(
  plan: LandingPlan | null,
  slot: Pick<TeamSlotInput, 'condition' | 'character' | 'conditionMode'>,
  slotIndex: number,
  enemy: EnemyInput,
  summary: AutoConditionSummary | null,
): ModelNote[] {
  // 配分の重みの和の丸めで 1 をわずかに下回らないように、平均は 1e-9 で丸める
  const hitRate =
    summary !== null && summary.shots > 0 ? { hitRate: Math.round(summary.hitRate * 1e9) / 1e9 } : slot.condition;
  return [...conditionNotes(hitRate), ...landingNotes(plan, slot, slotIndex, enemy)];
}

const pct = (v: number) => `${Math.round(v * 10000) / 100}%`;

function mixLabel(profile: TargetProfile, id: string): { ja: string; en: string } {
  const band = (LANDING_BANDS as readonly string[]).includes(id) ? LANDING_BAND_LABEL[id as LandingBand] : null;
  const weights = profile.mixes[id]!.map(([, w]) => Math.round(w * 100) / 10).join(' : ');
  const n = profile.mixes[id]!.length;
  return {
    ja: `${band?.ja ?? id}の着地点は ${n} か所を ${weights} で配分`,
    en: `${band?.en ?? id} landings are split over ${n} points (${weights})`,
  };
}

/**
 * 自動の枠の注記のうち、命中率▲を弾丸命中率に効かせたかの文。判定はモデルの値と同じ hitRateUpRaisesBulletHitRate で、
 * 帯のどれに効かせる武器種か（全部・一部・無し）と、枠の計画の着地点（parts。未測定の区間は除く）に効かせたものがあるかで分ける
 */
function bulletHitRateUpNote(
  character: CharacterData,
  parts: ReadonlyMap<string | null, readonly LandingPart[]>,
): { ja: string; en: string } {
  const raisedBands = LANDING_BANDS.filter((band) => hitRateUpRaisesBulletHitRate(character, { band }));
  const raisedInPlan = [...parts.values()]
    .flat()
    .some((p) => p.landing !== null && hitRateUpRaisesBulletHitRate(character, p.landing));
  const someBands = raisedBands.length > 0 && raisedBands.length < LANDING_BANDS.length;
  if (raisedInPlan && !someBands) {
    return {
      ja: '命中率▲（常時 + 持続）で弾丸命中率の外れの割合を (1 − p) ^ (1 ÷ (1 − N)²) にした（C-0192・C-0519。確かめたのは SMG の遠と中遠 B・C だけで、ほかの帯と AR・MG には同じ式を当てた）。持続の▲による上がりも、1 パス目のゲージ（C-0362）と命中の回数（C-0363。仮説）に入れた',
      en: 'hit rate buffs (constant + timed) turn the bullet miss rate 1 − p into (1 − p) ^ (1 ÷ (1 − N)²) (C-0192, C-0519; checked only for SMG at far range and mid-far landings B and C, and the same formula is used for the other bands and for AR and MG); the rise from timed buffs is also fed into the burst gauge (C-0362) and the hit counts (C-0363; hypothesis)',
    };
  }
  if (raisedInPlan) {
    return {
      ja: '命中率▲（常時 + 持続）で、近（近 A・近 B）の弾丸命中率の外れの割合を (1 − p) ^ (1 ÷ (1 − N)²) にした（C-0631。確かめたのは常時の▲ 5.09% だけ）。中近・中遠・遠の弾丸命中率には効かせていない（未実装。中近・遠では H2 ほど上がらない（C-0527）が、効き方の式は決まっていない）',
      en: 'hit rate buffs (constant + timed) turn the bullet miss rate 1 − p into (1 − p) ^ (1 ÷ (1 − N)²) at near range (landings A and B) (C-0631; checked only for a constant 5.09% buff); they do not change bullet hit rate at mid-near, mid-far or far range (not modeled; the rise there is smaller than this formula (C-0527), but the formula is unknown)',
    };
  }
  if (someBands) {
    const raised = raisedBands.map((band) => LANDING_BAND_LABEL[band]);
    return {
      ja: `命中率▲は弾丸命中率に効かせていない（未実装。この枠の計画に${raised.map((l) => l.ja).join('・')}の着地点が無い。中近・中遠・遠の効き方の式は決まっていない（中近・遠では H2 ほど上がらない。C-0527））`,
      en: `hit rate buffs do not change bullet hit rate (not modeled; this slot's plan has no ${raised.map((l) => l.en.toLowerCase()).join(' or ')} landing, and the formula at mid-near, mid-far and far range is unknown (the rise at mid-near and far range is smaller than the H2 formula, C-0527))`,
    };
  }
  return {
    ja: '命中率▲は弾丸命中率に効かせていない（未実装）',
    en: 'hit rate buffs do not change bullet hit rate (not modeled)',
  };
}

/**
 * 自動の枠の注記。的の表が無い敵では「この敵の条件は未測定」、未測定の項目・区間は手入力の値を使ったこと、
 * MG の撃ち始めを近似として知らせる。自動でない枠は空。着地の後の照準の動きは枠ごとに出さず、画面の一覧の「モデル全体」に
 * 1 行だけ出す（plan/design-landing-aim.md 10 節）
 */
export function landingNotes(
  plan: LandingPlan | null,
  slot: Pick<TeamSlotInput, 'condition' | 'character' | 'conditionMode'>,
  slotIndex: number,
  enemy: EnemyInput,
): ModelNote[] {
  if (!isAutoCondition(slot)) return [];
  const manual = slot.condition;
  const manualText = {
    ja: `コア命中率 ${pct(manual.coreHitRate)}・距離ボーナス ${manual.distanceBonus ? 'あり' : 'なし'}・弾丸命中率 ${pct(manual.hitRate ?? 1)}`,
    en: `core hit rate ${pct(manual.coreHitRate)}, distance bonus ${manual.distanceBonus ? 'on' : 'off'}, bullet hit rate ${pct(manual.hitRate ?? 1)}`,
  };
  const profile = enemy.target;
  const parts = plan?.parts[slotIndex];
  if (profile === undefined || plan === null || parts === null || parts === undefined) {
    return [
      {
        level: 'unsupported',
        code: 'auto-condition-no-target',
        message: {
          ja: `この敵の条件（コア命中率・距離・弾丸命中率）は未測定。手入力の値（${manualText.ja}）で計算した`,
          en: `Conditions for this enemy are not measured; manual values are used (${manualText.en})`,
        },
      },
    ];
  }
  const notes: ModelNote[] = [];
  const weapon = slot.character.weaponType;
  const mixes = [...new Set(plan.spans.map((s) => s.landing))].filter(
    (id): id is string => id !== null && id in profile.mixes,
  );
  const n = plan.hitRate[slotIndex]?.n ?? 0;
  const bullet = bulletHitRateUpNote(slot.character, parts);
  // 計画に、コア命中率を指数・和で上げる着地点（銃口 1 つの SMG の近。C-1109）と、撃ち始めの外れを縮める着地点（MG。C-1554）があるか
  const forms = [...parts.values()].flat().map((p) => p.coreHitRateUp);
  const exponentCore = forms.includes('exponent');
  const startBodyCore = forms.some((f) => typeof f === 'object');
  // ▲と同時でも▼の表の値を使う武器種（MG）か
  const downTable = [...parts.values()].flat().some((p) => (p.hitRateDown?.core.length ?? 0) > 0);
  // 撃ち始めの外れを配る着地点（MG。C-0780）があるか
  const startMissLength = Math.max(0, ...[...parts.values()].flat().map((p) => p.startMiss?.ratios.length ?? 0));
  const startMiss = startMissLength > 0;
  // 和（1/(1 − N)² 倍）で上げる着地点が無い（MG だけの計画）なら、常時の▲の文に倍率を書かない
  const sumCore = forms.includes('sum');
  const ja = [
    `${profile.name.ja}の表（単騎 AUTO の実測）でコア命中率・距離ボーナス・弾丸命中率を決めた`,
    ...mixes.map((id) => mixLabel(profile, id).ja),
    ...(n > 0
      ? [
          sumCore
            ? `常時の命中率▲ ${pct(n)} でコア命中率を 1/(1 − N)² 倍（上限 1）`
            : `常時の命中率▲ ${pct(n)} をコア命中率に効かせた`,
        ]
      : []),
    'フルバースト中などに配られる持続の命中率▲も、効いている区間で N に足してコア命中率に効かせた（C-0170。仮説）',
    ...(downTable
      ? ['命中率▼の表の値を使う区間は除く（常時・持続の命中率▲を、コア命中率にも弾丸命中率にも効かせない）']
      : []),
    ...(exponentCore
      ? [
          '近（近 A・近 B）のコア命中率は、命中率▲で 1/(1 − N)² 倍にせず、外れの割合を (1 − p) ^ (1 ÷ (1 − N)²) にした（銃口 1 つの SMG の近だけ。C-1109。仮説）',
        ]
      : []),
    ...(startBodyCore
      ? [
          'MG のコア命中率は、命中率▲が効くとき 1/(1 − N)² 倍にせず、表の外れを撃ち始めの外れとみて、撃ち始めのヒット順の胴体の割合に 1 ヒットずつ 1/(1 − N)² を当てて縮める（C-1554。割合はアリアで測った形を、ほかの MG と着地点にも当てる）',
        ]
      : []),
    ...(startMiss
      ? [
          `MG の弾丸命中率の外れは、表の外れの数（完全な 1 クリップぶん）を撃ち始め（戦闘開始・リロード明け・ジャンプなどで連射が戻った明け）の 1〜${startMissLength} 発目に配り（命中率▼の表の値を使う区間は除く）、連射の途中の発は外れないものとした（C-0780。仮説。配り方はエレグで測った形を、ほかの MG と着地点にも当てる）`,
        ]
      : []),
    bullet.ja,
  ];
  const en = [
    `Core hit rate, distance bonus and bullet hit rate come from the ${profile.name.en} table (solo AUTO recordings)`,
    ...mixes.map((id) => mixLabel(profile, id).en),
    ...(n > 0
      ? [
          sumCore
            ? `constant hit rate up ${pct(n)} scales core hit rate by 1/(1 − N)² (max 1)`
            : `constant hit rate up ${pct(n)} is applied to core hit rate`,
        ]
      : []),
    'timed hit rate buffs (e.g. given at full burst) are added to N while active and change core hit rate (C-0170; hypothesis)',
    ...(downTable
      ? [
          'except where the hit-rate-down table value is used (there, constant and timed hit rate buffs change neither core nor bullet hit rate)',
        ]
      : []),
    ...(exponentCore
      ? [
          'at near range (landings A and B), hit rate buffs turn the core miss rate 1 − p into (1 − p) ^ (1 ÷ (1 − N)²) instead of scaling core hit rate by 1/(1 − N)² (single-muzzle SMG at near range only; C-1109; hypothesis)',
        ]
      : []),
    ...(startBodyCore
      ? [
          'for MG, hit rate buffs, when active, do not scale core hit rate by 1/(1 − N)²; the table core misses are taken as start-of-firing misses and shrunk by applying 1/(1 − N)² hit by hit to the per-hit body ratio at the start of firing (C-1554; the ratio measured on Aria is applied to other MGs and landings too)',
        ]
      : []),
    ...(startMiss
      ? [
          `for MG, the table bullet misses (one full clip worth) are placed on shots 1–${startMissLength} after each start of firing (battle start, reload, or resuming after jumps and other stops; not where the hit-rate-down table value is used), and shots in sustained fire do not miss (C-0780; hypothesis; the shape measured on Elegg is applied to other MGs and landings too)`,
        ]
      : []),
    bullet.en,
  ];
  notes.push({ level: 'approx', code: 'auto-condition', message: { ja: ja.join('。'), en: en.join('; ') } });
  if (n < 0) {
    notes.push({
      level: 'unsupported',
      code: 'hit-rate-down',
      message: {
        ja: `常時の命中率▼（${pct(n)}）は、的の▼の表（plan/design-maids.md 8 節）にある武器種と N だけ効かせ、ほかはコア命中率・弾丸命中率に効かせていない（効き方を測っていない）`,
        en: `Constant hit rate down (${pct(n)}) only applies where the target's hit-rate-down table has the weapon type and N; otherwise it does not change core or bullet hit rate (not measured)`,
      },
    });
  }
  const landings = profile.landings;
  const unmeasured: { ja: string; en: string }[] = [];
  if (landings.some((l) => targetRateOf(profile.coreHitRate, slot.character, l) === null)) {
    unmeasured.push({
      ja: `コア命中率（${pct(manual.coreHitRate)}）`,
      en: `core hit rate (${pct(manual.coreHitRate)})`,
    });
  }
  if (landings.some((l) => targetRateOf(profile.bulletHitRate, slot.character, l) === null)) {
    unmeasured.push({
      ja: `弾丸命中率（${pct(manual.hitRate ?? 1)}）`,
      en: `bullet hit rate (${pct(manual.hitRate ?? 1)})`,
    });
  }
  if (unmeasured.length > 0) {
    notes.push({
      level: 'unsupported',
      code: 'auto-condition-unmeasured',
      message: {
        ja: `${weapon} の${unmeasured.map((u) => u.ja).join('・')}はこの的で未測定なので、手入力の値を使った`,
        en: `${weapon} ${unmeasured.map((u) => u.en).join(', ')} not measured on this target; manual values are used`,
      },
    });
  }
  if (projectileRowListedUnmeasured(profile.coreHitRate, slot.character)) {
    const key = projectileKeyOf(slot.character);
    notes.push({
      level: 'unsupported',
      code: 'core-miss-by-projectile',
      message: {
        ja: `この弾の種類（${key}）の ${weapon} は、近の区間ではほとんど外さず、遠の区間で多くコアを外す（C-0171）。割合は未測定なので、手入力のコア命中率（${pct(manual.coreHitRate)}）は実際より高い`,
        en: `${weapon} with this projectile (${key}) rarely misses the core at near range but often misses it at far range (C-0171); the rate is not measured, so the manual core hit rate (${pct(manual.coreHitRate)}) is higher than actual`,
      },
    });
  }
  const unknown = plan.spans.find((s) => s.landing === null);
  if (unknown !== undefined) {
    notes.push({
      level: 'unsupported',
      code: 'landing-unmeasured',
      message: {
        ja: `${framesToGameSeconds(unknown.start).toFixed(1)} 秒以降の着地点は未測定なので、手入力の値（${manualText.ja}）で計算した`,
        en: `Landing points after ${framesToGameSeconds(unknown.start).toFixed(1)} s are not measured; manual values are used (${manualText.en})`,
      },
    });
  }
  if (weapon === 'MG') {
    notes.push({
      level: 'approx',
      code: 'mg-spin-up-core',
      message: {
        ja: 'MG の撃ち始め（約 10 ヒット）のコアの外れは、表の値（帯の平均）に含めた。撃ち始めの回数が、表の値を測ったときと違う場面（ジャンプの無い初期位置・装弾数▲）では 0.5〜1% ずれうる',
        en: 'Core misses in the first ~10 MG hits are folded into the band averages; scenes with a different number of fire starts can differ by 0.5-1%',
      },
    });
  }
  return notes;
}

/** 注記のスキルのスロットの名前（日本語・英語） */
const SKILL_SLOT_TEXT = {
  skill1: ['スキル 1', 'Skill 1'],
  skill2: ['スキル 2', 'Skill 2'],
  burst: ['バースト', 'Burst'],
} as const;

/**
 * plan/design-anis-star-unimplemented.md 4 節: コアに当たりうるスキルのヒット（効果の core）のうち、敵の的の表に
 * coreHitRate.autoAttacks の行が無いスロットを知らせる（コアに当たらないとして計算した）。行のある敵・コアの無い敵・該当の効果の無い枠と、
 * 枠のコア命中率を使う付着（stickCoreFromCondition）は空
 */
export function autoAttackCoreRowNotes(
  slot: Pick<TeamSlotInput, 'character' | 'skills'>,
  enemy: EnemyInput,
): ModelNote[] {
  const definition = slot.skills?.definition;
  if (!definition || !enemy.hasCore) return [];
  const rows = enemy.target?.coreHitRate.autoAttacks;
  const missing = SKILL_SLOTS.filter(
    (skill) =>
      definition.skills[skill].effects.some((e) => 'core' in e && e.core === true) &&
      (rows?.[`${slot.character.resourceId}:${skill}`] ?? null) === null &&
      !stickCoreFromCondition(slot, skill, enemy),
  );
  if (missing.length === 0) return [];
  return [
    {
      level: 'unsupported',
      code: 'auto-attack-core-no-row',
      message: {
        ja: `この敵の表に、${missing.map((m) => SKILL_SLOT_TEXT[m][0]).join('・')}のヒットがコアに当たる割合が無い（未測定）。コアに当たらないとして計算した`,
        en: `This enemy's table has no core hit rate for the ${missing.map((m) => SKILL_SLOT_TEXT[m][1]).join(' and ')} hits (not measured); they are treated as never hitting the core`,
      },
    },
  ];
}
