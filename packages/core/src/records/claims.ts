// 結論の台帳（plan/design-stage20.md 3.3 節）。
// 結論は records/claims/C-NNNN.json に 1 件 1 ファイルで置き、plan/claims.md は話題ごとの一覧として生成する。
// 根拠の観測値は「根拠」の文にバッククォートで書いた ID から拾う（書くのは 1 か所だけ）。
// ID の桁は決め打ちしない（録画 3 桁以上・連番 2 桁以上・結論 4 桁以上）。通し番号の抜けは許す。
import { ELEMENTS } from '../element.ts';
import { ID_DIGITS } from '../ids.ts';
import { chunks, mdTable, partFile, partHeader, partLink, rangeText, type DocPart, type SplitDoc } from './split.ts';
import type { Observation, ObservationValue } from './observations/types.ts';
import { BUFF_STATS, type BuffStat } from '../skills/types.ts';
import type { BurstStep, Element, WeaponType } from '../types.ts';
import { WEAPON_TYPES } from '../weapons.ts';

export const CLAIM_STATES = ['確定', '仮説', '棄却', '範囲外'] as const;
export type ClaimState = (typeof CLAIM_STATES)[number];

/** 話題の語彙（claims.md の節の順）。1 件に 1 つ。足すときは設計書か検証記録で決める */
export const CLAIM_TOPICS = [
  '射撃（間隔・リロード・チャージ）',
  'バーストゲージ',
  'バーストの段階とフルバースト',
  '1 発の式・バフの掛かり方',
  '育成・ステータス',
  '命中率・距離',
  'スキル・キャラ固有',
  '敵・的・場面',
  '読み取り（HUD・画面）',
] as const;
export type ClaimTopic = (typeof CLAIM_TOPICS)[number];

/**
 * 根拠の等級（覆りにくさの順）。上から順に問い、最初に当てはまったものにする（plan/design-stage20.md 3.3 節）。
 * 新しく確定にするのは上の 3 つのとき（テストでは見ない。PR でオーナーが確かめる）。
 */
export const CLAIM_GRADES = ['厳密一致', '反復実測', 'データ明記', '単独実測', '推論'] as const;
export type ClaimGrade = (typeof CLAIM_GRADES)[number];
/** 確定にできる等級（plan/claims.md 冒頭の規則。plan/design-records-automation.md 3.6 節で検査にした） */
export const CONFIRMABLE_GRADES: readonly ClaimGrade[] = ['厳密一致', '反復実測', 'データ明記'];

/** records/claims/C-NNNN.json の中身 */
export type ClaimFile = {
  id: string;
  /** 結論の文 */
  text: string;
  state: ClaimState;
  topic: ClaimTopic;
  /** 棄却の結論は省いてよい */
  grade?: ClaimGrade;
  /**
   * 等級を機械の候補より上にした人の判断の理由（1 本の録画の中の反復で反復実測にするなど。plan/design-minimal-relevance.md 11.7 節）。
   * 書けば records:close の等級の検査が注意にとどまり、claims.md の等級の候補の行に出る
   */
  gradeReason?: string;
  /** 根拠。観測値はバッククォートで囲んだ ID で書く（`0012-01`〜`0012-04` のような範囲も可） */
  basis: string;
  /** モデル側（どのコード・データに入っているか。未実装・未反映ならそう書く） */
  model: string;
  /** 置き換えた（棄却した）結論の ID */
  replaces: string[];
  /** 更新日（YYYY-MM-DD） */
  updated: string;
  /** 結論の対象（plan/design-minimal-relevance.md 3.2 節） */
  subject?: ClaimSubject;
  /** 仮説の効く条件（plan/design-minimal-relevance.md 3.5 節）。仮説の結論にだけ書ける */
  when?: ClaimWhen;
  /**
   * 窓の端だけを決める仮説の、実機の端がモデルの端からずれうる範囲（plan/design-minimal-edge.md 2 節）。
   * 仮説の結論にだけ書け、subject.places が必須
   */
  edge?: ClaimEdge;
  /** 人の判断の印（plan/design-minimal-relevance.md 4.3 節）。印のある要素は、その組の警告から外す */
  minimal?: MinimalMark[];
  /**
   * 仮説・値・読み方を決めるのに使った録画（plan/design-investigation-review.md 1.3 節）。等級の候補は、反復実測の再現にこれらの
   * 録画を数えず、厳密一致に値か読み方を合わせた録画を数えない。仮説を立てた録画が無ければ空の並び。書いていない結論は除かずに数える
   */
  decidedOn?: DecidedOn[];
  /**
   * 1 本の録画の中の反復（回で数える。plan/design-investigation-review.md 1.4.2 節の 1・plan/design-grade-runs.md 2 節）。書いた録画は、
   * 載せた観測値が許容内なら 2 回と数え、決めた回より後の回を再現に数える
   */
  runs?: RunRepeat[];
  /**
   * 合わせ込みの定数を持たない仮説の、式と定数の出どころ（説明文・データ・確定の結論。plan/design-grade-runs.md 3 節）。書いた結論は、
   * 反復実測の再現に仮説の出どころの録画も数える。値を合わせた録画（decidedOn）とは両立しない
   */
  parameterFree?: string;
  /**
   * 人の判断で確定にしたとき、機械の確定の条件のうち上書きしたもの（plan/design-investigation-review.md 3 節）。records:close は、
   * 確定の結論に残った条件がここで上書きされていなければ止める。等級を機械の候補より上にした理由は gradeReason、最小構成の要素ごとの
   * 効かない理由は minimal に書く
   */
  judgment?: Judgment;
};

/** 人の判断で上書きできる確定の条件（plan/design-investigation-review.md 3 節） */
export const JUDGMENT_OVERRIDES = ['指標なし', '最小構成の警告', '許容外', '合う仮説が 2 つ以上'] as const;
export type JudgmentOverride = (typeof JUDGMENT_OVERRIDES)[number];
/** decided はオーナーが決めた日、overrides は上書きした条件、reason は理由 */
export type Judgment = { decided: string; overrides: JudgmentOverride[]; reason: string };

/** judgment の形の検査 */
export function validateJudgment(c: Pick<ClaimFile, 'id' | 'judgment'>): string[] {
  if (c.judgment === undefined) return [];
  const at = `${c.id}: judgment`;
  const j: unknown = c.judgment;
  if (!isRecord(j) || unknownKeys(j, ['decided', 'overrides', 'reason']).length > 0)
    return [`${at} は { decided, overrides, reason }`];
  const errors: string[] = [];
  if (!isDate(j.decided)) errors.push(`${at}.decided は YYYY-MM-DD`);
  if (!Array.isArray(j.overrides) || j.overrides.length === 0)
    errors.push(`${at}.overrides は上書きした条件の並び（1 つ以上。${JUDGMENT_OVERRIDES.join('・')}）`);
  else
    for (const o of j.overrides)
      if (!(JUDGMENT_OVERRIDES as readonly unknown[]).includes(o))
        errors.push(`${at}.overrides が語彙に無い: ${String(o)}`);
  if (typeof j.reason !== 'string' || j.reason.trim() === '') errors.push(`${at}.reason が空`);
  return errors;
}

/** 録画を何を決めるのに使ったか（plan/design-investigation-review.md 1.3 節） */
export const DECIDED_ROLES = ['仮説の出どころ', '値を合わせた', '読み方を合わせた'] as const;
export type DecidedRole = (typeof DECIDED_ROLES)[number];
export type DecidedOn = { recording: string; role: DecidedRole };
/**
 * 1 本の録画の中の反復（plan/design-grade-runs.md 2 節）。decided は仮説・値・読み方を決めた回（その録画が decidedOn にあるときだけ書く）、
 * reproduced はそれより後に合った回（決めた回が無ければ、合った回）、observations はその回を載せた観測値（根拠のうちその録画のもの）
 */
export type RunRepeat = { recording: string; decided?: string; reproduced: string; observations: string[] };

/**
 * 定義に結び付かない結論の機構の名前（plan/design-minimal-relevance.md 3.2 節）。観測量の出どころ（records/observations/types.ts の
 * OBSERVATION_SOURCES）の firing・gauge・burstChain・clock・target に、damageFormula（1 ヒットの式）・targetTable（的の表のコア命中率・
 * 弾丸命中率）を足したもの
 */
export const CLAIM_MECHANISMS = [
  'firing',
  'gauge',
  'burstChain',
  'clock',
  'target',
  'damageFormula',
  'targetTable',
] as const;
export type ClaimMechanism = (typeof CLAIM_MECHANISMS)[number];

/**
 * 結論の対象。places は定義の場所（`data/skills/17.json` の skill2 の effects[0] の形。バッククォートは省いてよい）で、2 体の組の結論は
 * 2 つ以上書く。書いた場所の claims がこの結論を含むことを records/skills.ts の validateClaimSubjects で見る。mechanism は定義に結び付かない結論
 */
export type ClaimSubject = { places: string[] } | { mechanism: ClaimMechanism };

/**
 * 仮説の効く条件（plan/design-minimal-relevance.md 3.5 節）。書いた条件が全部その録画で成り立つときだけ、仮説を未確定の要素に数える。
 * teamHas = 編成にこの〈バースト段階・武器種・部隊（CDN の squad）・キャラ（rid）〉のキャラがいる、sameStatSources = 同じ stat の効果の
 * 出どころが atLeast 以上、enemyElement = 的の属性
 */
export type ClaimWhen = {
  teamHas?: { burstStage?: BurstStep; weaponType?: WeaponType; squad?: string; rid?: number };
  sameStatSources?: { stat: BuffStat; atLeast: number };
  enemyElement?: Element;
};

/** 窓の端のずれうる範囲（フレーム。負は早い側）。[min, max]、整数、min ≤ max、絶対値は EDGE_LIMIT 以下。書かない端は動かさない */
export type ClaimEdge = { start?: [number, number]; end?: [number, number] };

/** edge の範囲の絶対値の上限（「数 f」の語彙にとどめる。plan/design-minimal-edge.md 2 節） */
export const EDGE_LIMIT = 30;

/**
 * 人の判断の印（plan/design-minimal-relevance.md 4.3 節）。observations はこの結論の根拠の観測値の ID（'*' は全部の組）、
 * element は判定の要素の名前（「イサベル skill2.notes[0]」など。同じ理由の要素は並びにまとめてよい。plan/design-workflow-simplification-5.md 1 節の (e)）、
 * reason は効かないとみなした理由、decided はオーナーが決めた日
 */
export type MinimalMark = { observations: string[] | '*'; element: string | string[]; reason: string; decided: string };

/** 印の要素の名前の並び */
export function markElements(m: Pick<MinimalMark, 'element'>): string[] {
  return typeof m.element === 'string' ? [m.element] : m.element;
}

const BURST_STAGES: readonly BurstStep[] = ['Step1', 'Step2', 'Step3', 'AllStep'];
const isDate = (d: unknown) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const unknownKeys = (v: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(v).filter((k) => !keys.includes(k));

/** subject・when・minimal の形の検査（plan/design-minimal-relevance.md 3.2・3.5・4.3 節）。subject の場所の実在は validateClaimSubjects */
export function validateMinimalFields(c: Claim): string[] {
  const errors: string[] = [];
  const at = c.id;
  if (c.subject !== undefined) {
    const s: unknown = c.subject;
    if (!isRecord(s) || unknownKeys(s, ['places', 'mechanism']).length > 0 || 'places' in s === 'mechanism' in s)
      errors.push(`${at}: subject は { places } か { mechanism } のどちらか 1 つ`);
    else if ('places' in s) {
      const places = s.places;
      if (
        !Array.isArray(places) ||
        places.length === 0 ||
        !places.every((p) => typeof p === 'string' && p.trim() !== '')
      )
        errors.push(`${at}: subject.places は定義の場所の文字列の並び（1 つ以上）`);
      else if (new Set(places).size !== places.length) errors.push(`${at}: subject.places に同じ場所が 2 回ある`);
    } else if (!(CLAIM_MECHANISMS as readonly unknown[]).includes(s.mechanism))
      errors.push(`${at}: subject.mechanism が語彙に無い: ${String(s.mechanism)}`);
  }
  if (c.when !== undefined) {
    const w: unknown = c.when;
    if (c.state !== '仮説') errors.push(`${at}: when は仮説の結論にだけ書ける（${c.state}）`);
    if (!isRecord(w) || Object.keys(w).length === 0)
      errors.push(`${at}: when は teamHas・sameStatSources・enemyElement の 1 つ以上`);
    else {
      for (const k of unknownKeys(w, ['teamHas', 'sameStatSources', 'enemyElement']))
        errors.push(`${at}: when に知らない欄がある: ${k}`);
      if (w.teamHas !== undefined) {
        const t = w.teamHas;
        if (
          !isRecord(t) ||
          Object.keys(t).length === 0 ||
          unknownKeys(t, ['burstStage', 'weaponType', 'squad', 'rid']).length > 0
        )
          errors.push(`${at}: when.teamHas は burstStage・weaponType・squad・rid の 1 つ以上`);
        else {
          if (t.burstStage !== undefined && !(BURST_STAGES as readonly unknown[]).includes(t.burstStage))
            errors.push(`${at}: when.teamHas.burstStage が語彙に無い: ${String(t.burstStage)}`);
          if (t.weaponType !== undefined && !(WEAPON_TYPES as readonly unknown[]).includes(t.weaponType))
            errors.push(`${at}: when.teamHas.weaponType が語彙に無い: ${String(t.weaponType)}`);
          if (t.squad !== undefined && (typeof t.squad !== 'string' || t.squad.trim() === ''))
            errors.push(`${at}: when.teamHas.squad は部隊の ID（CDN の squad）`);
          if (t.rid !== undefined && !(Number.isInteger(t.rid) && (t.rid as number) > 0))
            errors.push(`${at}: when.teamHas.rid は正の整数`);
        }
      }
      if (w.sameStatSources !== undefined) {
        const s = w.sameStatSources;
        if (
          !isRecord(s) ||
          unknownKeys(s, ['stat', 'atLeast']).length > 0 ||
          !(BUFF_STATS as readonly unknown[]).includes(s.stat) ||
          !(Number.isInteger(s.atLeast) && (s.atLeast as number) >= 2)
        )
          errors.push(`${at}: when.sameStatSources は { stat: 効果の stat, atLeast: 2 以上の整数 }`);
      }
      if (w.enemyElement !== undefined && !(ELEMENTS as readonly unknown[]).includes(w.enemyElement))
        errors.push(`${at}: when.enemyElement が語彙に無い: ${String(w.enemyElement)}`);
    }
  }
  if (c.edge !== undefined) {
    const e: unknown = c.edge;
    if (c.state !== '仮説') errors.push(`${at}: edge は仮説の結論にだけ書ける（${c.state}）`);
    if (c.subject === undefined || !('places' in c.subject))
      errors.push(`${at}: edge には subject.places が要る（端を動かす効果の場所）`);
    if (!isRecord(e) || unknownKeys(e, ['start', 'end']).length > 0 || (e.start === undefined && e.end === undefined))
      errors.push(`${at}: edge は { start, end } の 1 つ以上`);
    else
      for (const k of ['start', 'end'] as const) {
        const r = e[k];
        if (r === undefined) continue;
        if (
          !Array.isArray(r) ||
          r.length !== 2 ||
          !r.every((x) => Number.isInteger(x) && Math.abs(x as number) <= EDGE_LIMIT) ||
          (r[0] as number) > (r[1] as number)
        )
          errors.push(`${at}: edge.${k} は [min, max]（整数・min ≤ max・絶対値 ${EDGE_LIMIT} 以下）`);
      }
  }
  if (c.minimal !== undefined) {
    if (!Array.isArray(c.minimal) || c.minimal.length === 0) errors.push(`${at}: minimal は印の並び（1 つ以上）`);
    else
      c.minimal.forEach((m: unknown, i) => {
        const p = `${at}: minimal[${i}]`;
        if (!isRecord(m) || unknownKeys(m, ['observations', 'element', 'reason', 'decided']).length > 0) {
          errors.push(`${p} は { observations, element, reason, decided }`);
          return;
        }
        if (m.observations !== '*') {
          if (!Array.isArray(m.observations) || m.observations.length === 0)
            errors.push(`${p}.observations は観測値の ID の並びか '*'`);
          else
            for (const o of m.observations)
              if (!c.observations.includes(o as string))
                errors.push(`${p}.observations の ${String(o)} はこの結論の根拠に無い`);
        }
        const names = typeof m.element === 'string' ? [m.element] : Array.isArray(m.element) ? m.element : [undefined];
        if (names.length === 0 || names.some((n) => typeof n !== 'string' || n.trim() === ''))
          errors.push(`${p}.element が空（要素の名前か、その並び）`);
        else if (new Set(names).size !== names.length) errors.push(`${p}.element に同じ要素が 2 回ある`);
        if (typeof m.reason !== 'string' || m.reason.trim() === '') errors.push(`${p}.reason が空`);
        if (!isDate(m.decided)) errors.push(`${p}.decided は YYYY-MM-DD`);
      });
  }
  return errors;
}

const RECORDING_ID = /^(?:\d{3,}|L-[A-Z]{1,3})$/;

/** decidedOn の形の検査（plan/design-investigation-review.md 1.3 節）。録画の実在は見ない（根拠に無い録画で仮説を立ててもよい） */
export function validateDecidedOn(c: Pick<ClaimFile, 'id' | 'decidedOn'>): string[] {
  if (c.decidedOn === undefined) return [];
  const at = `${c.id}: decidedOn`;
  if (!Array.isArray(c.decidedOn)) return [`${at} は { recording, role } の並び（無ければ []）`];
  const errors: string[] = [];
  const recordings = new Set<string>();
  c.decidedOn.forEach((d: unknown, i) => {
    if (!isRecord(d) || unknownKeys(d, ['recording', 'role']).length > 0) {
      errors.push(`${at}[${i}] は { recording, role }`);
      return;
    }
    if (typeof d.recording !== 'string' || !RECORDING_ID.test(d.recording))
      errors.push(`${at}[${i}].recording は録画の id（3 桁以上の数字か L-…）: ${String(d.recording)}`);
    else if (recordings.has(d.recording)) errors.push(`${at} に録画 ${d.recording} が 2 回ある`);
    else recordings.add(d.recording);
    if (!(DECIDED_ROLES as readonly unknown[]).includes(d.role))
      errors.push(`${at}[${i}].role が語彙（${DECIDED_ROLES.join('・')}）に無い: ${String(d.role)}`);
  });
  return errors;
}

const RUN_KEYS = ['recording', 'decided', 'reproduced', 'observations'];

/**
 * runs の形の検査（plan/design-grade-runs.md 2 節）。観測値は根拠にあるその録画のもの。decided は、その録画が decidedOn にあるときに要り、
 * 無いときは書かない（決めるのに使った回があるなら、その録画を decidedOn に書く）
 */
export function validateRuns(c: Pick<Claim, 'id' | 'runs' | 'decidedOn' | 'observations'>): string[] {
  if (c.runs === undefined) return [];
  const at = `${c.id}: runs`;
  if (!Array.isArray(c.runs) || c.runs.length === 0)
    return [`${at} は { recording, decided?, reproduced, observations } の並び（1 つ以上）`];
  if (c.decidedOn === undefined) return [`${at} を書くなら decidedOn も書く（無ければ []）`];
  const decided = new Set(c.decidedOn.map((d) => d.recording));
  const errors: string[] = [];
  const recordings = new Set<string>();
  c.runs.forEach((r: unknown, i) => {
    const p = `${at}[${i}]`;
    if (!isRecord(r) || unknownKeys(r, RUN_KEYS).length > 0) {
      errors.push(`${p} は { recording, decided?, reproduced, observations }`);
      return;
    }
    if (typeof r.recording !== 'string' || !RECORDING_ID.test(r.recording)) {
      errors.push(`${p}.recording は録画の id（3 桁以上の数字か L-…）: ${String(r.recording)}`);
      return;
    }
    if (recordings.has(r.recording)) errors.push(`${at} に録画 ${r.recording} が 2 回ある`);
    recordings.add(r.recording);
    if (decided.has(r.recording)) {
      if (typeof r.decided !== 'string' || r.decided.trim() === '')
        errors.push(`${p}.decided が要る（録画 ${r.recording} は decidedOn にある。決めた回を書く）`);
    } else if (r.decided !== undefined)
      errors.push(
        `${p}.decided は書かない（録画 ${r.recording} は decidedOn に無い。決めた回があるなら decidedOn に書く）`,
      );
    if (typeof r.reproduced !== 'string' || r.reproduced.trim() === '') errors.push(`${p}.reproduced が空`);
    if (!Array.isArray(r.observations) || r.observations.length === 0)
      errors.push(`${p}.observations は合った回を載せた観測値の並び（1 つ以上）`);
    else
      for (const o of r.observations) {
        if (typeof o !== 'string' || o.replace(/-\d+$/, '') !== r.recording)
          errors.push(`${p}.observations の ${String(o)} は録画 ${r.recording} の観測値でない`);
        else if (!c.observations.includes(o)) errors.push(`${p}.observations の ${o} はこの結論の根拠に無い`);
      }
  });
  return errors;
}

/**
 * parameterFree の形の検査（plan/design-grade-runs.md 3 節）。値を合わせた録画があれば合わせ込みの定数を持つので両立しない。
 * 出どころに書いた結論は、確定のもの（自分のほかの）
 */
export function validateParameterFree(
  c: Pick<ClaimFile, 'id' | 'parameterFree' | 'decidedOn'>,
  byId: ReadonlyMap<string, Pick<ClaimFile, 'state'>>,
): string[] {
  if (c.parameterFree === undefined) return [];
  const at = `${c.id}: parameterFree`;
  if (typeof c.parameterFree !== 'string' || c.parameterFree.trim() === '')
    return [`${at} は式と定数の出どころ（説明文・データ・確定の結論）の文`];
  const errors: string[] = [];
  if (c.decidedOn === undefined) errors.push(`${at} を書くなら decidedOn も書く（無ければ []）`);
  const fitted = (c.decidedOn ?? []).filter((d) => d.role === '値を合わせた').map((d) => d.recording);
  if (fitted.length > 0)
    errors.push(`${at} は、値を合わせた録画（decidedOn の ${fitted.join('・')}）のある結論には書けない`);
  for (const m of c.parameterFree.matchAll(/C-\d{4,}/g)) {
    const ref = m[0];
    const other = byId.get(ref);
    if (ref === c.id) errors.push(`${at} に自分（${ref}）を書いている`);
    else if (other === undefined) errors.push(`${at} の ${ref} が無い`);
    else if (other.state !== '確定') errors.push(`${at} の ${ref} が確定でない（${other.state}）`);
  }
  return errors;
}

export type Claim = ClaimFile & {
  /** 根拠の文から拾った観測値の ID */
  observations: string[];
};

const OBSERVATION_ID = /`((?:\d{3,}|L-[A-Z]{1,3})-\d{2,})`/g;
const OBSERVATION_RANGE = /`((?:\d{3,}|L-[A-Z]{1,3}))-(\d{2,})`\s*〜\s*`\1-(\d{2,})`/g;
const CLAIM_ID = new RegExp(`^C-(${ID_DIGITS})$`);

/** 根拠の文から、バッククォートで囲んだ観測値の ID を拾う。「`0012-01`〜`0012-04`」は 0012-01〜0012-04 に展開する */
export function observationIdsIn(text: string): string[] {
  const ids: string[] = [];
  let rest = text;
  for (const m of text.matchAll(OBSERVATION_RANGE)) {
    const width = m[2]!.length;
    for (let n = Number(m[2]); n <= Number(m[3]); n++) ids.push(`${m[1]}-${String(n).padStart(width, '0')}`);
    rest = rest.replace(m[0], ' ');
  }
  for (const m of rest.matchAll(OBSERVATION_ID)) ids.push(m[1]!);
  return [...new Set(ids)].sort();
}

/** 結論の番号（C-0012 → 12）。形が違えば NaN */
export function claimNumber(id: string): number {
  const m = CLAIM_ID.exec(id);
  return m === null ? Number.NaN : Number(m[1]);
}

/** ファイルの中身から結論を作り、番号順に並べる */
export function toClaims(files: readonly ClaimFile[]): Claim[] {
  return files
    .map((f) => ({ ...f, observations: observationIdsIn(f.basis) }))
    .sort((a, b) => claimNumber(a.id) - claimNumber(b.id) || a.id.localeCompare(b.id));
}

/**
 * invalidIds は失効した観測値。確定の結論は、根拠の観測値があるのに有効なものが 1 件も残らないときだけ落とす。
 * 失効した根拠は消さずに残す（claims.md に印を付けて出す）。棄却の結論は問わない
 */
export function validateClaims(
  claims: readonly Claim[],
  observationIds: ReadonlySet<string>,
  invalidIds: ReadonlySet<string> = new Set(),
): string[] {
  const errors: string[] = [];
  const byId = new Map(claims.map((c) => [c.id, c]));
  const seen = new Set<string>();
  for (const c of claims) {
    if (!CLAIM_ID.test(c.id)) errors.push(`${c.id}: ID は C-<4 桁以上の数字>`);
    else if (seen.has(c.id)) errors.push(`${c.id}: ID が重複している`);
    seen.add(c.id);
    if (!CLAIM_STATES.includes(c.state)) errors.push(`${c.id}: 状態が語彙に無い: ${c.state}`);
    if (!CLAIM_TOPICS.includes(c.topic)) errors.push(`${c.id}: 話題が語彙に無い: ${c.topic}`);
    if (c.grade === undefined) {
      if (c.state !== '棄却') errors.push(`${c.id}: 根拠の等級が無い（省けるのは棄却だけ）`);
    } else if (!CLAIM_GRADES.includes(c.grade)) errors.push(`${c.id}: 根拠の等級が語彙に無い: ${c.grade}`);
    else if (c.state === '確定' && !CONFIRMABLE_GRADES.includes(c.grade)) {
      errors.push(`${c.id}: 確定にできるのは等級が厳密一致・反復実測・データ明記のときだけ（${c.grade}）`);
    }
    if (c.gradeReason !== undefined && (typeof c.gradeReason !== 'string' || c.gradeReason.trim() === ''))
      errors.push(`${c.id}: gradeReason は空でない文`);
    if (c.text.trim() === '') errors.push(`${c.id}: 結論が空`);
    if (c.basis.trim() === '') errors.push(`${c.id}: 根拠が空`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.updated)) errors.push(`${c.id}: 更新日は YYYY-MM-DD`);
    for (const o of c.observations) if (!observationIds.has(o)) errors.push(`${c.id}: 観測値 ${o} が無い`);
    if (c.state === '確定' && c.observations.length > 0 && c.observations.every((o) => invalidIds.has(o)))
      errors.push(`${c.id}: 確定の結論の根拠の観測値が、すべて失効している`);
    errors.push(...validateMinimalFields(c));
    errors.push(...validateDecidedOn(c));
    errors.push(...validateRuns(c));
    errors.push(...validateParameterFree(c, byId));
    errors.push(...validateJudgment(c));
    for (const r of c.replaces) {
      const old = byId.get(r);
      if (old === undefined) errors.push(`${c.id}: 置き換えた結論 ${r} が無い`);
      else if (old.state !== '棄却') errors.push(`${c.id}: 置き換えた結論 ${r} の状態が棄却でない（${old.state}）`);
    }
  }
  return errors;
}

/** 観測値 ID → それを根拠にした結論の ID */
export function claimsByObservation(claims: readonly Claim[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const c of claims) {
    for (const o of c.observations) map.set(o, [...(map.get(o) ?? []), c.id]);
  }
  return map;
}

/** 生きている結論（確定か仮説）。棄却・範囲外の結論は、その時の根拠のまま残す記録 */
export function isActiveClaim(c: Pick<ClaimFile, 'state'>): boolean {
  return c.state === '確定' || c.state === '仮説';
}

/** 結論に結び付いた観測値（状態が確定か仮説の結論の根拠）。手入力の条件で比べる観測値は、どれかに結び付ける */
export function supportedObservations(claims: readonly Claim[]): Set<string> {
  return new Set(claims.filter(isActiveClaim).flatMap((c) => c.observations));
}

/**
 * 自動の条件でも、確定の結論に結び付けてよい指標（命中率▲が効くのは自動の条件だけ。design-stage18.md「経過」の 2026-11-03）。
 * 1 ヒットの値はコア・会心を引数で決め、自動の条件で変わるのは着地点で決まる距離ボーナスだけなので、的の表の割合に左右されない
 * （適正最小射程距離▲が効くのは自動の条件だけ。plan/design-agent-bunny.md 10 節）
 */
const AUTO_GATEABLE_METRICS: ReadonlySet<string> = new Set([
  'coreHitRate',
  'bulletHitRate',
  'hitDamage',
  'hitDamageAtShot',
]);

/**
 * 確定の結論の根拠にできない、自動の条件で比べる観測値か（Stage 18-C。design-stage18.md 12.4 節）。そうならその指標を返す。
 * records:check（claimTieErrors）と結論の下書き（drafts.ts の claimDraft）が同じ判定を使う
 */
export function autoUngatedMetric(o: Observation): string | undefined {
  const c = o.compare;
  return o.use === 'compare' && c?.setup.condition === 'auto' && !AUTO_GATEABLE_METRICS.has(c.metric)
    ? c.metric
    : undefined;
}

/**
 * 結論と観測値の結び付きの決まり（records:check と observations.test.ts）:
 * - 手入力の条件で比べる観測値は、確定か仮説の結論に結び付ける（Stage 20-A。許容幅で落とすのは確定の結論の根拠だけ。design-stage19.md 2.5 節）
 * - 自動の条件の総ダメージ（AUTO_GATEABLE_METRICS の外）は、確定の結論の根拠にしない（Stage 18-C。design-stage18.md 12.4 節）
 */
export function claimTieErrors(
  observations: readonly Observation[],
  claims: readonly Claim[],
  invalidIds: ReadonlySet<string> = new Set(),
): string[] {
  const supported = supportedObservations(claims);
  const gated = gatedObservations(claims, invalidIds);
  const errors: string[] = [];
  for (const o of observations) {
    const c = o.compare;
    if (o.use !== 'compare' || c === undefined) continue;
    if (c.setup.condition !== 'auto' && !supported.has(o.id))
      errors.push(`${o.id}: 手入力の条件で比べる観測値が、確定か仮説の結論の根拠に無い（Stage 20-A）`);
    const ungated = autoUngatedMetric(o);
    if (ungated !== undefined && gated.has(o.id))
      errors.push(
        `${o.id}: 自動の条件の ${ungated} を確定の結論の根拠にしている（Stage 18-C。結論を仮説にするか根拠から外す）`,
      );
  }
  return errors;
}

/** テストで許容幅を守らせる観測値（状態が確定の結論の根拠。失効したものは外す） */
export function gatedObservations(claims: readonly Claim[], invalidIds: ReadonlySet<string> = new Set()): Set<string> {
  return new Set(
    claims
      .filter((c) => c.state === '確定')
      .flatMap((c) => c.observations)
      .filter((o) => !invalidIds.has(o)),
  );
}

/**
 * 根拠の等級の候補（plan/design-records-automation.md 3.5 節）。結論の根拠の観測値のうち、モデルと比べたもの（residuals）から
 * 機械で出す。上から順に当てはめる。根拠にモデルと比べた観測値が無い（記録だけの観測値や、旧の文書を指す根拠）ときは
 * 機械では決められないので undefined。データ明記は人が決めるので機械では出さない。
 *   厳密一致: 整数の観測値で、許容内かつ差が 0 のものがある（値か読み方を合わせた録画（decidedOn）のものは数えない）
 *   反復実測: 許容内の観測値が 2 回以上あり、そのうち 1 回以上が仮説・値・読み方を決めるのに使っていない回。回は録画で数え、runs に書いた
 *     録画は、載せた観測値が許容内なら 2 回（決めた回と後の回）と数えて、後の回を再現にする。決めるのに使っていない回は、decidedOn に
 *     無い録画と runs の後の回。parameterFree の結論は、仮説の出どころの録画も数える
 *   単独実測: 上のどちらでもない
 * decidedOn は plan/design-investigation-review.md 1.3 節（仮説を立てるのに使った録画は再現に数えない）。
 * runs と parameterFree は plan/design-grade-runs.md
 */
/**
 * 1 ヒットの値の指標。ゲームは四捨五入した整数を出す（C-0803）。通常攻撃の 1 ヒット（hitDamage）は表示の整数（C-1688 の形。
 * hitValue.ts）を出し、整数の予測では差が 0 のときだけ厳密一致になる。倍率ダメージの 1 ヒットと、形で計算できない通常攻撃のヒットは
 * 端数を持ち、ゲームの中の値とも相対 1e-7 前後の差が残る（V-0583）ので、差の絶対値が 1 未満を厳密一致とする
 * （plan/design-records-automation.md 3.5 節）
 */
export const HIT_VALUE_METRICS: ReadonlySet<string> = new Set([
  'hitDamage',
  'burstHitDamage',
  'dotHitDamage',
  'dotStackTickDamage',
  'skillHitDamage',
  'perShotHitDamage',
]);

export function gradeCandidate(
  claim: Claim,
  residuals: ReadonlyMap<string, { status: string; diff: number | null; value: ObservationValue; metric?: string }>,
  invalidIds: ReadonlySet<string> = new Set(),
): ClaimGrade | undefined {
  const valid = claim.observations.filter((o) => !invalidIds.has(o));
  const compared = valid.flatMap((o) => {
    const r = residuals.get(o);
    return r === undefined || r.status === 'invalid' ? [] : [{ id: o, ...r }];
  });
  if (compared.length === 0) return undefined;
  const ok = compared.filter((r) => r.status === 'ok');
  const isInteger = (v: number | number[]) => (Array.isArray(v) ? v.every(Number.isInteger) : Number.isInteger(v));
  const exact = (r: (typeof ok)[number]): boolean =>
    isInteger(r.value) &&
    r.diff !== null &&
    (r.diff === 0 || (r.metric !== undefined && HIT_VALUE_METRICS.has(r.metric) && Math.abs(r.diff) < 1));
  const recordingOf = (id: string) => id.replace(/-\d+$/, '');
  const decided = new Map((claim.decidedOn ?? []).map((d) => [d.recording, d.role]));
  const fitted = (id: string) => {
    const role = decided.get(recordingOf(id));
    return role === '値を合わせた' || role === '読み方を合わせた';
  };
  if (ok.some((r) => exact(r) && !fitted(r.id))) return '厳密一致';
  const recordings = new Set(ok.map((r) => recordingOf(r.id)));
  const okIds = new Set(ok.map((r) => r.id));
  // 録画の中の後の回（runs）。載せた観測値のどれかが許容内なら、その録画を 2 回と数え、後の回を再現にする
  const repeated = new Set(
    (claim.runs ?? []).filter((r) => r.observations.some((o) => okIds.has(o))).map((r) => r.recording),
  );
  const counted = (r: string) =>
    !decided.has(r) || (claim.parameterFree !== undefined && decided.get(r) === '仮説の出どころ');
  const runs = recordings.size + repeated.size;
  if (runs >= 2 && ([...recordings].some(counted) || repeated.size > 0)) return '反復実測';
  return '単独実測';
}

const GRADE_RANK: Record<ClaimGrade, number> = { 厳密一致: 1, 反復実測: 2, データ明記: 3, 単独実測: 4, 推論: 5 };

/** 人が書いた等級が、機械の候補より上（覆りにくい側）か。データ明記は人の判断なので問わない */
export function gradeAboveCandidate(grade: ClaimGrade, candidate: ClaimGrade): boolean {
  return grade !== 'データ明記' && GRADE_RANK[grade] < GRADE_RANK[candidate];
}

// ---- plan/claims.md（生成） ----

const CLAIMS_HEADER = `# 結論の台帳

- **このファイルは生成する（手で書かない）**。結論は \`records/claims/C-NNNN.json\` に 1 件 1 ファイルで置き、\`npm run records:check\` で作り直す（[design-stage20.md](design-stage20.md) 3.3 節）。
- 問い（機構・定数）からいまの結論を引くときは、ここを見る。下の表から話題のファイルを開く。ファイルの中は番号順に並べてある。
- 状態は \`確定\`・\`仮説\`・\`棄却\`・\`範囲外\` のどれか。\`範囲外\` は、モデルで扱わないものと、観測できないモデルの約束（単位など）。\`確定\` の結論の根拠の観測値は、\`npm test\` でモデルと比べ、許容幅の外なら落ちる。
- 根拠の等級は、上から順に問い、最初に当てはまったもの（[design-stage20.md](design-stage20.md) 3.3 節）。新しく \`確定\` にするのは 1〜3 のとき。
  1. \`厳密一致\`: 合わせ込みの定数を持たない式やデータから計算した値と、実測が端数まで一致した
  2. \`反復実測\`: 値を決めるのに使っていない実測でも再現した（仮説・値・読み方を決めるのに使った録画のほかに、別の録画で 1 回以上。1 本の録画の中でも、決めた回より後の回は数える（結論の \`runs\`）。合わせ込みの定数を持たない仮説（結論の \`parameterFree\`）は、仮説の出どころの録画も数える。[design-grade-runs.md](design-grade-runs.md)）
  3. \`データ明記\`: ゲームのデータ（CDN の数値・説明文・ゲーム内の用語のツールチップ）に、解釈の余地なく一意に書かれている。モデルの値が変わる結論は、撮影か既存の録画で 1 度確かめてから確定にする
  4. \`単独実測\`: 実測はあるが、1 回だけか、値をその実測に合わせて決めただけ
  5. \`推論\`: 上のどれでもない（解釈の余地のある読み・推論・推定・外部資料・観測できない約束）
- 撮る前の予測は確定の条件にしない。過去の録画の読み直しでも確定にできる（[design-investigation-review.md](design-investigation-review.md) 1 節）。「決めるのに使った録画」は、仮説・値・読み方を決めるのに使った録画（結論の \`decidedOn\`）。機械の等級の候補は、反復実測の再現にこれらの録画を数えない。
- 「人の判断」の印は、機械の確定の条件（比べる指標・最小構成の警告・許容外・合う仮説が 1 つ）の一部をオーナーの判断で上書きして確定にした結論（結論の \`judgment\`。[design-investigation-review.md](design-investigation-review.md) 3 節）。2026-10-11 より前の判断は、根拠の文に書いてあり、印が付かないことがある。
- 訂正は、古い結論を消さずに状態を \`棄却\` にし、新しい結論の「置き換え」に古い ID を書く。ID は変えない・使い回さない。
- 根拠の \`0010-01\` などは観測値の ID（\`records/observations/<録画 id>.json\`）。モデル側が「未反映」のものは、結論は確かだがモデルの既定などにまだ入れていない。
- 関連: [design-stage19.md](design-stage19.md) 2.4 節、[verification.md](verification.md)（2026-09-26 までの根拠の記録）、[residuals.md](residuals.md)（残差の一覧）`;

/** 話題の略名（中身のファイルの名前。CLAIM_TOPICS と同じ順） */
export const CLAIM_TOPIC_SLUGS: Record<ClaimTopic, string> = {
  '射撃（間隔・リロード・チャージ）': 'shooting',
  バーストゲージ: 'burst-gauge',
  バーストの段階とフルバースト: 'burst-stage',
  '1 発の式・バフの掛かり方': 'formula',
  '育成・ステータス': 'growth',
  '命中率・距離': 'hit-rate',
  'スキル・キャラ固有': 'skill',
  '敵・的・場面': 'enemy',
  '読み取り（HUD・画面）': 'reading',
};

/** 中身の 1 ファイルの結論の数（plan/design-generated-split.md 4.1 節） */
export const CLAIMS_PER_PART = 80;

/** renderClaims が結論の項を作るのに使う、ほかの記録から逆に引いたもの */
interface ClaimContext {
  replacedBy: ReadonlyMap<string, readonly string[]>;
  verificationsOf: ReadonlyMap<string, readonly string[]>;
  invalidReasons: ReadonlyMap<string, string>;
  definitionPlaces: ReadonlyMap<string, readonly string[]>;
  gradeCandidates: ReadonlyMap<string, ClaimGrade>;
  minimalCounts: ReadonlyMap<string, { warned: number; pairs: number }>;
}

/** 結論 1 件の項（中身のファイルに置く。リンクは plan/claims/ から） */
function claimEntry(c: Claim, ctx: ClaimContext): string[] {
  const meta = [
    `状態: ${c.state}`,
    ...(c.grade ? [`等級: ${c.grade}`] : []),
    ...(c.judgment !== undefined ? ['人の判断'] : []),
    `更新日: ${c.updated}`,
  ];
  const lines = [
    `- **${c.id}** ${c.text}`,
    `  - ${meta.join('・')}`,
    `  - 根拠: ${c.basis}`,
    `  - モデル側: ${c.model}`,
  ];
  if (c.judgment !== undefined)
    lines.push(
      `  - 人の判断（${c.judgment.decided}）: ${c.judgment.overrides.join('・')}を上書きした。${c.judgment.reason}`,
    );
  if (c.decidedOn !== undefined)
    lines.push(
      `  - 決めるのに使った録画: ${c.decidedOn.length === 0 ? 'なし' : c.decidedOn.map((d) => `${d.recording}（${d.role}）`).join('、')}`,
    );
  if (c.runs !== undefined)
    lines.push(
      `  - 録画の中の反復: ${c.runs.map((r) => `${r.recording}（${r.decided === undefined ? '' : `${r.decided}で決め、`}${r.reproduced}${r.decided === undefined ? 'が合う' : 'で再現'}。${r.observations.join('・')}）`).join('、')}`,
    );
  if (c.parameterFree !== undefined) lines.push(`  - 合わせ込みの定数なし: ${c.parameterFree}`);
  if (c.replaces.length > 0) lines.push(`  - 置き換え: ${c.replaces.join('、')}`);
  const by = ctx.replacedBy.get(c.id);
  if (by !== undefined) lines.push(`  - 置き換えた結論: ${by.join('、')}`);
  const vs = ctx.verificationsOf.get(c.id);
  if (vs !== undefined && vs.length > 0) lines.push(`  - 検証記録: ${vs.join('、')}`);
  const places = ctx.definitionPlaces.get(c.id);
  if (places !== undefined && places.length > 0) lines.push(`  - 定義: ${places.join('、')}`);
  const invalid = c.observations.filter((o) => ctx.invalidReasons.has(o));
  if (invalid.length > 0)
    lines.push(`  - **失効した根拠**: ${invalid.map((o) => `${o}（${ctx.invalidReasons.get(o)}）`).join('、')}`);
  const candidate = ctx.gradeCandidates.get(c.id);
  if (candidate !== undefined && c.grade !== undefined && candidate !== c.grade && c.state !== '棄却') {
    const above = gradeAboveCandidate(c.grade, candidate);
    const reason = above && c.gradeReason !== undefined ? `。理由: ${c.gradeReason}` : '';
    lines.push(`  - 等級の候補（機械）: ${candidate}${above ? `（書いた等級のほうが上${reason}）` : ''}`);
  }
  const minimal = ctx.minimalCounts.get(c.id);
  if (minimal !== undefined && minimal.warned > 0)
    lines.push(`  - 最小構成の警告: ${minimal.warned} / ${minimal.pairs} 組（[minimal.md](../minimal.md)）`);
  return lines;
}

/**
 * plan/claims.md（入口）と plan/claims/（中身）。入口は決まりと件数と、話題ごとの中身のファイルの表。中身は話題ごとに、番号順に
 * CLAIMS_PER_PART 件ずつ（plan/design-generated-split.md 4 節）。verificationsOf は結論 ID → それを「結論」に書いた検証記録
 * （検証記録の側から逆に引く）
 */
export function renderClaims(
  claims: readonly Claim[],
  verificationsOf: ReadonlyMap<string, readonly string[]> = new Map(),
  /** 失効した観測値 → 失効の理由（根拠に失効したものがあれば印を付ける） */
  invalidReasons: ReadonlyMap<string, string> = new Map(),
  /** 結論 ID → それを claims に書いたスキル定義の場所（plan/skills-guide.md 3 節。定義の側から逆に引く） */
  definitionPlaces: ReadonlyMap<string, readonly string[]> = new Map(),
  /** 結論 ID → 機械が出した等級の候補（plan/design-records-automation.md 3.5 節。書いた等級と違うときだけ出す） */
  gradeCandidates: ReadonlyMap<string, ClaimGrade> = new Map(),
  /** 結論 ID → 最小構成の検査の警告のある組の数と組の数（plan/design-minimal-relevance.md 5 節。警告のあるものだけ出す） */
  minimalCounts: ReadonlyMap<string, { warned: number; pairs: number }> = new Map(),
): SplitDoc {
  const replacedBy = new Map<string, string[]>();
  for (const c of claims) for (const r of c.replaces) replacedBy.set(r, [...(replacedBy.get(r) ?? []), c.id]);
  const ctx: ClaimContext = {
    replacedBy,
    verificationsOf,
    invalidReasons,
    definitionPlaces,
    gradeCandidates,
    minimalCounts,
  };
  const countIn = (list: readonly Claim[]) =>
    CLAIM_STATES.map((s) => `${s} ${list.filter((c) => c.state === s).length}`).join('・');
  const rows: string[][] = [];
  const parts: DocPart[] = [];
  for (const topic of CLAIM_TOPICS) {
    const inTopic = claims.filter((c) => c.topic === topic);
    chunks(inTopic, CLAIMS_PER_PART).forEach((part, i) => {
      const file = partFile(i + 1, `${CLAIM_TOPIC_SLUGS[topic]}-`);
      const range = rangeText(part[0]!.id, part.at(-1)!.id);
      rows.push([topic, partLink('claims.md', file), range, countIn(part)]);
      const body = [
        partHeader(`結論の台帳: ${topic}（${i + 1}）`, 'claims.md', `「${topic}」の ${range}`),
        '',
        `## ${topic}`,
        '',
      ];
      for (const c of part) body.push(...claimEntry(c, ctx));
      parts.push({ file, body: `${body.join('\n')}\n` });
    });
  }
  const index = [
    CLAIMS_HEADER,
    '',
    `件数: ${countIn(claims)}（計 ${claims.length}）`,
    '',
    '## 話題ごとのファイル',
    '',
    `話題ごとに、番号の順に ${CLAIMS_PER_PART} 件ずつのファイルに分けてある。ID から引くときは範囲の列でファイルを選ぶ（\`records/claims/C-NNNN.json\` を直に開いてもよい）。`,
    '',
    mdTable(['話題', 'ファイル', 'ID の範囲', '件数'], rows),
  ];
  return { index: `${index.join('\n')}\n`, parts };
}
