// 正規化済みキャラデータの型。数値の単位は各フィールドのコメントを参照。
// 方針: レベル曲線と武器倍率は CDN の生の整数を保持し、倍率化は計算関数で行う。
import type { BurstDelayOverride } from './burstDelays.ts';

export type Locale = 'ja' | 'en';
export type LocalizedText = Record<Locale, string>;

export type Rarity = 'SSR' | 'SR' | 'R';
export type NikkeClass = 'Attacker' | 'Defender' | 'Supporter';
export type Element = 'Fire' | 'Water' | 'Wind' | 'Electronic' | 'Iron';
export type WeaponType = 'AR' | 'SMG' | 'SR' | 'RL' | 'SG' | 'MG';
export type BurstStep = 'Step1' | 'Step2' | 'Step3' | 'AllStep';
/** バースト後に進む段階（CDN の change_burst_step）。Step1〜3 はその段階へ（戻り = リエントリーを含む）、StepFull はフルバースト、NextStep は 1 つ上 */
export type BurstNextStep = 'Step1' | 'Step2' | 'Step3' | 'StepFull' | 'NextStep';
export type StatKind = 'attack' | 'hp' | 'defence';
export type ShotInputType = 'DOWN' | 'UP' | 'DOWN_Charge';
/** スキルの枠。skills/types/definition.ts が SKILL_SLOTS と一緒に再エクスポートする（TreasureData から参照するのでここに置く） */
export type SkillSlot = 'skill1' | 'skill2' | 'burst';

/** 一覧とキャラのデータに共通の項目 */
export type CharacterSummary = {
  resourceId: number;
  /** CDN の name_code（キャラの識別番号）。宝物・ShiftyPad の育成データ（shiftypad.ts）はこれでキャラを指す */
  nameCode: number;
  name: LocalizedText;
  rarity: Rarity;
  class: NikkeClass;
  corporation: string;
  element: Element;
  weaponType: WeaponType;
  burstStep: BurstStep;
};

export type CharacterIndexEntry = CharacterSummary & {
  /** 宝物があるか（CharacterData.treasure が null でない。ニケ一覧の宝物の絞り込み） */
  hasTreasure: boolean;
};

export type CharacterIndex = {
  /** データ形式のバージョン。互換性のない変更で上げる。 */
  formatVersion: 1;
  characters: CharacterIndexEntry[];
};

/** 限界突破・コア強化の係数。CDN 生値（比率は 1e-4 単位、加算値はそのまま）。 */
export type StatEnhance = {
  gradeRatio: number;
  gradeAttack: number;
  gradeHp: number;
  gradeDefence: number;
  coreAttack: number;
  coreHp: number;
  coreDefence: number;
};

export type ShotParams = {
  /** 武器倍率（1e-4 単位。557 = 5.57%。SG は全ペレット合計） */
  damage: number;
  /** 1 トリガーで出るペレット数（CDN の shot_count。SG は 10、それ以外は通常 1）。弾薬の消費数ではない（消費は 1 トリガー = 1） */
  shotCount: number;
  muzzleCount: number;
  maxAmmo: number;
  /** リロード時間（秒） */
  reloadTime: number;
  /** 1 回のリロードで回復する割合（0..1。1 未満は分割リロード） */
  reloadBullet: number;
  /** 発射レート（rpm）。MG は rateOfFire から endRateOfFire まで 1 発ごとに changePerShot ずつ上昇 */
  rateOfFire: number;
  endRateOfFire: number;
  rateOfFireChangePerShot: number;
  /** この秒数以上射撃が途切れるとレートが初期化される（秒） */
  rateOfFireResetTime: number;
  /** チャージ時間（秒）。0 はチャージなし */
  chargeTime: number;
  /** フルチャージ倍率（1.0 = チャージなし、2.5 等） */
  fullChargeDamage: number;
  /** コアヒット倍率（通常 2.0） */
  coreDamageRate: number;
  inputType: ShotInputType;
  /**
   * 押下チャージ型（DOWN_Charge）でも、敵のジャンプの始まりにチャージの途中なら、入力が UP のチャージ武器と同じく部分チャージで
   * 撃つ（sim/frame/shooter.ts の partialChargeProgress）。チャージしない基礎の武器から替えた変更後の武器（skills/resolve/weapon.ts の
   * chargeInput）のうち、チャージ時間が固定でないものだけが持つ（C-1813・C-1814。plan/design-weapon-change-jump-partial.md）
   */
  jumpPartialCharge?: boolean;
  /** 弾の種類（CDN の fire_type）。Instant（即着弾。RL 以外の全武器）・ProjectileDirect（直進弾）・HomingProjectile（誘導弾）・ProjectileCurve（曲射）・InstantBox（紅蓮：神殺の AR。中身は未確認。構えとコア命中率は V-0675） */
  fireType: string;
  penetration: number;
  maintainFireStance: number;
  uptypeFireTiming: number;
  /** 敵に 1 ペレット（SG 以外は 1 発）当たったときのバーストゲージ量（上限 BURST_GAUGE_MAX = 1,000,000） */
  targetBurstEnergyPerShot: number;
  /**
   * 敵以外に当たったときのゲージ量。障害物を壊すゲージ（sim/frame/firstPass.ts。C-0177・C-0243）と、味方のゲージ（allyGaugeAdd）を
   * 持つ枠の最初の発が着弾する前の発のゲージ（C-0246・C-0620）に使う
   */
  burstEnergyPerShot: number;
  /** フルチャージ時のゲージ倍率（2.5 = ×2.5）。チャージなし武器は 1 */
  fullChargeBurstEnergy: number;
  /** 照準円（CDN の *_accuracy_circle_scale 等の生値）。計算では、縮む SG の行を選ぶのにだけ使う（sim/frame/landingRates.ts の rateRowOf） */
  accuracy?: AccuracyCircle;
  /** 飛ぶ弾（fireType が Instant 以外）の弾速・誘導・爆発の範囲。データとして持つだけで、計算にはまだ使わない */
  projectile?: ProjectileSpec;
};

/**
 * 飛ぶ弾の性質。単位は CDN の生値のまま（換算は分かっていない）。2026-10-02 時点で飛ぶ弾は RL だけで、
 * 誘導弾・弾速 100 が多数、紅蓮：ブラックシャドウ・レイヴンは直進弾・弾速 400。RL のコア命中率との関係は plan/design-rl-core-by-projectile.md
 */
export type ProjectileSpec = {
  /** 弾速（spot_projectile_speed） */
  speed: number;
  /** 誘導の種類（homing_script。lv1 など）。無ければ null */
  homing: string | null;
  /** 当たり判定の半径（spot_radius） */
  radius: number;
  /** 爆発の範囲（spot_explosion_range） */
  explosionRange: number;
};

/**
 * 照準円。単位は CDN の生値のまま（AR 75・SMG 110・MG 250 → 10・SR / RL 10・SG 250）。
 * auto* は AUTO 時の値（2026-09-26 時点で全キャラ手動と同じ）。命中率▲との関係は plan/design-stage18.md 0.4 節
 */
export type AccuracyCircle = {
  /** 撃ち始めの円 */
  start: number;
  /** 撃ち続けたときの円（縮む武器だけ start と違う） */
  end: number;
  /** 1 発ごとの縮み幅 */
  changePerShot: number;
  /** 戻る速さ */
  changeSpeed: number;
  autoStart: number;
  autoEnd: number;
  autoChangePerShot: number;
  autoChangeSpeed: number;
};

/** スキルの説明文と Lv 別数値（CDN の値）。効果の定義は data/skills/ にあり、数値はここから引く（skills/resolve/common.ts の skillValue） */
export type SkillRaw = {
  id: number;
  name: LocalizedText;
  description: LocalizedText;
  /** description_value_list と同じ並び。{description_value_NN} は values[NN-1] を参照。空要素は null */
  values: (string[] | null)[];
};

export type CharacterData = CharacterSummary & {
  /** CDN の corporation_sub_type（"OVERSPEC" など）。無いキャラは null。スペック固定の好感度の上限（fixedSpec.ts）を決める */
  corporationSubType: string | null;
  /**
   * CDN の squad（ゲーム内の部隊の ID。"CE003" など）。全キャラにある。同じ部隊の味方の条件（skills/composition.ts）で見る
   * （plan/design-ram-s1.md 2.2 節）
   */
  squad: string;
  /** 部隊名（CDN の squad_detail.squad_name）。画面の表示用 */
  squadName: LocalizedText;
  /** index = level - 1 */
  levelCurve: Record<StatKind, number[]>;
  statEnhance: StatEnhance;
  /** rate は確率（0.15）、damage は倍率（1.5 = 会心時 150%） */
  crit: { rate: number; damage: number };
  /** 距離ボーナスが付く距離（m）。RL のように存在しない場合は null */
  bonusRange: { min: number; max: number } | null;
  shot: ShotParams;
  burstSkill: {
    /** バースト CT（秒）。skill_cooltime / 100。Lv で変わらない */
    cooldownSeconds: number;
    nextStep: BurstNextStep;
    /** burst_duration / 100。その III が起こすフルバーストの長さ（モダニアは 15 秒） */
    durationSeconds: number;
    /**
     * バーストの skill_type が ChangeWeapon のキャラだけ。skill_value_data の [1] = 変更後の発射レート（rpm）、
     * [2] = 変更後の shot_id（中身は CDN に無い）。1 発のダメージは説明文の値（スキル定義の weaponChange の damageRef）を使う
     */
    changeWeapon?: { rateOfFire: number; shotId: number };
  };
  skills: { skill1: SkillRaw; skill2: SkillRaw; burst: SkillRaw };
  /** 宝物（SSR のお気に入りアイテム）。ないキャラは null */
  treasure: TreasureData | null;
  /**
   * 比べる設定の拡張（plan/design-compare-setup-extension.md 2.2 節）: バーストの遅れの表（burstDelays.ts）の上書き。
   * 照合ランナー（records/observations/teamInput.ts の buildTeamInput）だけが付ける。データとアプリには無い
   */
  burstDelayOverride?: BurstDelayOverride;
};

/**
 * 宝物のスキル差し替え。宝物のステータスはスペック固定で乗らないので持たない（plan/design-stage9.md 0.5 節）。
 * 宝物の段階 N（1..3）では unlockOrder の先頭 N 個のスロットが skills の宝物版になる
 */
export type TreasureData = {
  /** 宝物 ID（CDN の favorite_{id}.json） */
  favoriteId: number;
  name: LocalizedText;
  /** 解放順（favoriteitem_skill_group_data の配列順）。3 スロットちょうど */
  unlockOrder: SkillSlot[];
  /** 宝物版のスキル。形は基礎版と同じ。CT は基礎版の burstSkill を使う */
  skills: Record<SkillSlot, SkillRaw>;
};

// ---- 育成のマスタ（data/masters/*.json）。plan/design-stage12.md 2 節 ----

/** 装備の種類。T9 = 通常の T9、T9Corp = 企業装備（T9 Lv3 相当から始まる）、OL = オーバーロード装備（CDN の T10） */
export type GearType = 'T9' | 'T9Corp' | 'OL';
/** 装備の部位（CDN の Module_A〜D の順） */
export type GearPart = 'head' | 'body' | 'arm' | 'leg';
/** 1 部位のステータス。index = 強化 Lv（0..5）。付かないステータスは 0 */
export type GearPartStats = Record<StatKind, number[]>;
/**
 * 装備のマスタ。Lv0 は CDN の ItemEquipTable と一致することを fetch-data が確かめる。Lv1〜5 は CDN に無い
 * （成長テーブルの ID だけ）ので、参照表の転記（plan/design-stage12.md 2.2 節）。T9 Lv5 のクラス別合計は
 * fixedSpec.ts の FIXED_SPEC_GEAR_ATTACK（射撃場の実測で確定）と一致する
 */
export type GearMaster = {
  formatVersion: 1;
  source: string;
  tiers: Record<GearType, Record<NikkeClass, Record<GearPart, GearPartStats>>>;
};

/** 好感度 1 ランク分の加算（クラス別の固定値。CDN の AttractiveLevelTable の *_rate はそのまま加算値） */
export type AffectionRankStats = { rank: number } & Record<StatKind, Record<NikkeClass, number>>;
/** 好感度のマスタ。ranks[0] = rank 1（加算 0）… ranks[39] = rank 40 */
export type AffectionMaster = { formatVersion: 1; ranks: AffectionRankStats[] };

/**
 * キューブ 1 個。attack 等は index = Lv − 1（Lv1..15）の加算値。skillStages[i][lv − 1] は Lv のときのスキル i の段階
 * （0 = 未解放）。skills は宝物と同じ形（values[段階 − 1] が段階の数値）。効果は buildEffects.ts が使う
 */
export type CubeData = {
  id: number;
  name: LocalizedText;
  stats: Record<StatKind, number[]>;
  skillStages: number[][];
  skills: SkillRaw[];
  /** 戦闘力に足す値（CDN の powers。index = Lv − 1。C-0981） */
  powers: number[];
};
export type CubeMaster = { formatVersion: 1; cubes: CubeData[] };

/**
 * コレクション（R / SR のお気に入りアイテム）。武器種ごとに 1 つ。stats は index = Lv（0..15）の加算値。
 * skillStages[i][lv] は Lv のときのスキル i の段階（1..4）。SSR（宝物）は段階によらず treasureStats
 */
export type CollectionData = {
  id: number;
  rarity: 'R' | 'SR';
  weaponType: WeaponType;
  name: LocalizedText;
  stats: Record<StatKind, number[]>;
  skillStages: number[][];
  skills: SkillRaw[];
  /** 戦闘力に足す値（CDN の powers。index = Lv（0..15）。C-0981） */
  powers: number[];
};
export type CollectionMaster = {
  formatVersion: 1;
  collections: CollectionData[];
  /** 宝物（SSR）を解放しているときのステータス（段階 1..3 で同じ。SR Lv15 と同値） */
  treasureStats: Record<StatKind, number>;
  /** 宝物を解放しているときに戦闘力に足す値（CDN の powers。段階 1..3 で同じ。C-0981） */
  treasurePower: number;
};

/** リサイクルルーム研究の 1 Lv あたりの加算（CDN の RecycleResearchStatTable。仮定: Lv × 加算） */
export type RecycleRoomMaster = {
  formatVersion: 1;
  personal: Record<StatKind, number>;
  class: Record<NikkeClass, Record<StatKind, number>>;
  corporation: Record<string, Record<StatKind, number>>;
};

// ---- 効果層のマスタ。plan/design-stage12.md 3・12 節 ----

/** OL 装備のオプション（CDN の equip_option_table_v2 の 9 種。state_effect_group_id 100100〜100900 の順） */
export type OverloadOption =
  | 'elementDamage'
  | 'hitRate'
  | 'maxAmmo'
  | 'attack'
  | 'chargeDamage'
  | 'chargeSpeed'
  | 'critRate'
  | 'critDamage'
  | 'defence';

export type OverloadOptionData = {
  option: OverloadOption;
  name: LocalizedText;
  /** CDN の state_effect_group_id（fetch-data が CDN の表と照合する） */
  cdnGroupId: number;
  /** Lv1..15 の上昇値（% の実数。4.77 = +4.77%）。index = Lv − 1。CDN に無いので手書き */
  values: number[];
  /** ユーザーの実装備の表示値で確かめた行か（plan/design-stage12.md 3.2 節） */
  verified: boolean;
  /** Lv1..15 の戦闘力に足す値（function_battlepower。index = Lv − 1。CDN に無いので手書き。C-0981・C-0982） */
  powers: number[];
};

/** OL オプションの上昇値の表（data/masters/overload.json、手書き） */
export type OverloadMaster = { formatVersion: 1; source: string; options: OverloadOptionData[] };

export type BuildMasters = {
  gear: GearMaster;
  affection: AffectionMaster;
  cubes: CubeMaster;
  collections: CollectionMaster;
  recycleRoom: RecycleRoomMaster;
  /** OL のオプションの表（data/masters/overload.json） */
  overload: OverloadMaster;
};

// ---- 敵のプリセット（data/enemies.json、手書き）。plan/design-stage12.md 5.2 節 ----

/** どのコンテンツの敵か */
export type EnemyContent = 'range' | 'interception' | 'soloRaid' | 'unionRaid' | 'coop';

/** 未対応の一覧のバッジの種類。outOfScope = 計算に入れない仕掛け、assumed = 手入力の値で合わせるもの */
export type EnemyPresetNoteLevel = 'outOfScope' | 'assumed';
/** その敵にあると分かっている仕掛け（画面の未対応の一覧に出す文。計算には入れない。plan/design-union-raid-presets.md 2 節） */
export type EnemyPresetNote = { level: EnemyPresetNoteLevel; ja: string };

/**
 * ボスにダメージが入らない・減る時間 1 つ（開始からの秒と長さ。整数。plan/design-boss-downtime-input.md）。passes はコードバリアを通る属性、
 * percent は防御率の増加（%。1〜99 の整数）
 */
export type EnemyDowntime = { start: number; seconds: number } & (
  | { kind: 'untargetable' | 'invulnerable' }
  | { kind: 'barrier'; passes: Element }
  | { kind: 'damageReduction'; percent: number }
);

/** 敵 1 体。防御力は 1 ヒットの逆算で確かめた値だけ載せる（measuredAt・source を添える） */
export type EnemyPreset = {
  id: string;
  name: LocalizedText;
  content: EnemyContent;
  element: Element | null;
  hasCore: boolean;
  defence: number;
  /** 敵のレベル。レベルで値が変わらない敵（射撃場・ユニオンレイドのボス。C-1660）は null */
  level: number | null;
  /** ニケの Lv を固定する戦闘での、その Lv（ソロレイドのチャレンジモード。C-1357）。固定しない敵は省く */
  fixedLevel?: number;
  /** 防御力を確かめた日（YYYY-MM-DD） */
  measuredAt: string;
  /** 防御力・属性・コアの有無の出どころ（結論・検証記録の ID など） */
  source: string;
  /** 選べる出来事のセット（EnemyPresetMaster.eventSets の id）。無ければ空 */
  eventSets: string[];
  /** 的の条件の表（EnemyPresetMaster.targetProfiles の id）。無ければ「この敵の条件は未測定」 */
  targetProfile?: string;
  /** ボスを選んだときに入れる、ダメージが入らない・減る時間（録画から読んだ目安。plan/design-raid-downtime.md 9 節） */
  defaultDowntimes?: EnemyDowntime[];
  /**
   * ボスを選んだときに入れる、武器種ごとの射撃条件（オート射撃の録画から読んだ目安。V-1066）。録画の足りない武器種は省く
   * （既定のまま。plan/design-shooting-condition-defaults.md 2 節）
   */
  defaultConditions?: Partial<Record<WeaponType, { coreHitRate: number; distanceBonus: boolean }>>;
  /** その敵にあると分かっている仕掛け。無ければ省く */
  notes?: EnemyPresetNote[];
};

/** 周期で書いた敵の出来事（秒）。first から duration 秒、every 秒ごとに繰り返す（every が無ければ 1 回） */
export type EnemyEventSpec = {
  kind: 'untargetable';
  first: number;
  duration: number;
  /**
   * 繰り返しの間隔（秒）。配列なら k 回目 → k + 1 回目の間隔を順に並べたもので、使い切った後は最後の間隔を繰り返す
   * （的のジャンプの間隔は回ごとに決まった形がある。V-0009）
   */
  every?: number | number[];
};

/** 出来事のセット（射撃場 3 分モードの的のジャンプなど）。画面ではセットごとに ON/OFF する */
export type EnemyEventSet = {
  id: string;
  name: LocalizedText;
  events: EnemyEventSpec[];
  /**
   * 狙えない窓（untargetable）で区切った区間ごとの着地点（TargetProfile の着地点か配分の id）。
   * 1 つ目は最初の窓の前。区間の数より短ければ、残りの区間は「着地点が未測定」。省略は着地点なし
   */
  landings?: string[];
  /** 値の出どころと、代表値にした理由 */
  source: string;
};

// ---- 的の条件の表（plan/design-stage18.md 12.2 節） ----

/** 射撃場の距離帯（近 / 中近 / 中遠 / 遠） */
export type LandingBand = 'near' | 'midNear' | 'midFar' | 'far';

/**
 * 的の着地点 1 か所。range は距離の範囲（m）で、距離ボーナスは range が bonusRange に丸ごと入るかで決める。distance は代表の距離（m。
 * C-1336・C-1337・C-1338）で、適正最小射程距離▲ で bonusRange の下端を縮めた区間だけ、range の代わりにこの値で決める（plan/design-agent-bunny.md
 * 2.1 節の案 A。sim/frame/landing.ts の distanceBonusAt）
 */
export type LandingPoint = { id: string; band: LandingBand; range: [number, number]; distance?: number };

/** 着地点ごとの値（0..1）。キーは着地点の id、帯、または all の順で引く */
export type TargetRateRow = Readonly<Record<string, number>>;

/**
 * 弾の種類ごとの行（plan/design-rl-core-by-projectile.md）。キーは `<fireType>:<弾速>`（キャラデータの shot.fireType と
 * shot.projectile.speed の生値）。null・表に無いキーは未測定。V-0119: `<fireType>:<弾速>:<爆発の範囲>` の行があれば、そちらを先に引く
 */
export type TargetRateByProjectile = { byProjectile: Readonly<Record<string, TargetRateRow | null>> };

/**
 * 武器種 × 着地点の値。武器種の行は、着地点ごとの値か、弾の種類ごとの行（RL のコア命中率。C-0171）。null・省略は未測定（手入力の値を使う）
 */
export type TargetRateTable = Partial<Record<WeaponType, TargetRateRow | TargetRateByProjectile | null>>;

/**
 * 飛ぶ時間の表（フレーム。0 以上の整数）。shots は通常攻撃の発（武器種 → 弾の種類の行）、autoAttacks は周期の自動攻撃の
 * ヒット（キーは `<resourceId>:<スキルのスロット>`。アニス：スターのシューティングスターは `17:burst`）、weaponChanges は使用武器の変更の
 * 発（キーは同じ形。E.H. のバーストの武器は `113:burst`。行のある変更の発のゲージは shots の行の代わりにこの行で着く。射撃ごとの倍率ダメージの
 * ヒットは shots の行のまま）。行は着地点の id・帯・all の順で引く
 */
export type FlightFramesTable = {
  shots?: TargetRateTable;
  autoAttacks?: Readonly<Record<string, TargetRateRow | null>>;
  weaponChanges?: Readonly<Record<string, TargetRateRow | null>>;
};

/**
 * 武器種の行に、使用武器の変更の発の行 weaponChanges（キーは `<resourceId>:<スキルのスロット>`）を足した表。即着弾に替えた変更
 * （instantFire）の発のコア命中率（plan/design-skill-stage11.md 2.1 節）と、チャージ武器に替えた変更の発のコア命中率と弾丸命中率
 * （plan/design-nayuta.md 2.6 節）。コア命中率は、操作でない枠だけの行を `<resourceId>:<スキルのスロット>:ai` に書ける（C-1808）。変更の窓の通常攻撃の値をこの行から引く（行が無い・null は基礎の武器の行のまま。sim/frame/landing.ts の weaponChangeParts）
 */
export type RateTableWithWeaponChanges = TargetRateTable & {
  /** 撃つたびに照準円が縮む SG（CDN の auto_end が auto_start より小さい）の行。武器種の行より先に引く（V-1059） */
  shrinkingSg?: TargetRateRow;
  weaponChanges?: Readonly<Record<string, TargetRateRow | null>>;
};

/**
 * コア命中率の表。武器種の行（通常攻撃）と使用武器の変更の行に、周期の自動攻撃のヒットの行 autoAttacks（キーは flightFrames.autoAttacks と同じ
 * `<resourceId>:<スキルのスロット>`）を足したもの。自動攻撃の行が無い・null はコアに当たらない（0。手入力の値は使わない）
 */
export type CoreHitRateTable = RateTableWithWeaponChanges & {
  autoAttacks?: Readonly<Record<string, TargetRateRow | null>>;
  /**
   * 通常攻撃の発の、弾の種類（キャラデータの shot.fireType の生値）ごとの行（plan/design-new-chars-1029.md 12.2 節の a）。
   * 行があれば武器種の行より先に引く（InstantBox の AR は、どの区間もコアに当たる。V-0675）。表に無い種類は武器種の行
   */
  fireTypes?: Readonly<Record<string, TargetRateRow | null>>;
  /**
   * 二丁持ち（muzzleHitsOf が 2 以上）の武器種ごとの行（plan/design-quency-eq.md 2 節の論点 1）。行があれば
   * 武器種の行より先に引く（二丁持ちの SMG のコア命中率は、銃口 1 つの SMG の行より低い。V-0702）。弾丸命中率は武器種の行のまま
   */
  dualWield?: Readonly<Partial<Record<WeaponType, TargetRateRow>>>;
};

/**
 * 命中率▼の表（plan/design-maids.md 8.2・8.3 節。V-0683）。武器種ごとに、命中率の和 N（負。キーは N の数の文字列、例 "-0.4"）の
 * ときの値。core はコア命中率で、着地点の行 base（N = 最初の段の値）に、N ごとの倍率 ratio を掛ける（倍率は着地点によらない）。
 * base を書かない行は、的のコア命中率の表の値（coreHitRate）に ratio を掛ける（SMG・AR の N = −100%。C-0036 の式。V-0870）。
 * bullet は弾丸命中率の N ごとの行（行に無い着地点は表の値のまま）。表に無い N は効かせない。▲と同時に効く区間の引き方は
 * sim/frame/landingRates.ts の downValueAt（plan/design-maids.md 10 節）
 */
export type HitRateDownTable = Partial<
  Record<
    WeaponType,
    {
      core?: { base?: TargetRateRow; ratio: Readonly<Record<string, number>> };
      bullet?: Readonly<Record<string, TargetRateRow>>;
    }
  >
>;

/** 的の条件の表。射撃場の BigArms のように、属性だけ違う敵で 1 つを共有する */
export type TargetProfile = {
  id: string;
  name: LocalizedText;
  /** 出来事が無いとき（3 分モード OFF）の着地点（初期位置） */
  initialLanding: string;
  landings: LandingPoint[];
  /** 配分の id → [着地点の id, 重み] の列（重みの和は 1）。中遠の 3 か所など */
  mixes: Record<string, [string, number][]>;
  /** コア命中率 P(コア｜命中)。autoAttacks は周期の自動攻撃のヒットの行（plan/design-anis-star-core-path.md 3.2 節） */
  coreHitRate: CoreHitRateTable;
  /** 弾丸命中率（weaponChanges はチャージ武器に替えた使用武器の変更の発の行。plan/design-nayuta.md 2.6 節） */
  bulletHitRate: RateTableWithWeaponChanges;
  /**
   * V-0119: 1 発の通常攻撃のヒット数の期待値（1 以上。省略・null・表に無いキーは 1）。いまの実データに行は無い（誘導弾・爆発の範囲
   * 750 の RL の 2 ヒットは、コアの 1 ヒットだった。C-0424）
   */
  hitsPerShot?: TargetRateTable;
  /**
   * 飛ぶ弾の発射から着弾までのフレーム（plan/design-anis-star-gauge-timing.md 3.2・4.2 節）。ゲージは着弾のフレームに溜まる。
   * 省略・表に無い行は 0（発射のフレーム）
   */
  flightFrames?: FlightFramesTable;
  /**
   * 使用武器変更の最初の発の、バーストの発動の印（I・II は六角形の替わり目。hexagonFrameOf。
   * plan/design-eunhwa-tu-burst-shot-timing.md 4 節）から着弾までのフレーム（0 以上の整数）。
   * キーは `<resourceId>:<スキルのスロット>`（flightFrames.autoAttacks と
   * 同じ）。行は着地点の id・帯・all の順で引く。行のあるキャラは、最初の発をそのフレームに撃つ（撃つ = 着く）。省略・表に無い行は、
   * チャージ武器の最初の発の待ち（sim/frame/shooter.ts の weaponChangeShooter）
   */
  weaponChangeFirstHitFrames?: Readonly<Record<string, TargetRateRow | null>>;
  /**
   * 武器種ごとの、AI の枠（操作していない枠）のフルバーストの窓の中のコア命中率（sim/frame/landing.ts の aiFullBurstCoreParts）。省略・行の無い
   * 武器種・着地点は、窓の中も coreHitRate のまま
   */
  aiFullBurstCoreHitRate?: TargetRateTable;
  /** 命中率▼の表（省略・表に無い武器種は▼を効かせない） */
  hitRateDown?: HitRateDownTable;
  /**
   * 武器種ごとの、リロードの明けの撃ち始めのヒット順（1 ヒット目から）の胴体のヒットの割合（C-1554）。行のある武器種は、コア命中率の
   * 外れをこの撃ち始めの外れとみて、命中率▲を 1 ヒットずつ当てて縮める（sim/frame/landingRates.ts の startBodyHitRateUp）。省略・行の無い武器種は
   * 表の値に C-0036 の式をそのまま当てる
   */
  startBodyRatios?: Readonly<Partial<Record<WeaponType, readonly number[]>>>;
  /**
   * 武器種ごとの、撃ち始め（マガジンの中の発の数が 0 の発から）の i 発目の外れの割合の形（C-0780。仮説）。行のある武器種は、条件が自動の
   * 枠で、帯の弾丸命中率の外れの数（完全な 1 クリップ（START_MISS_CLIP_SHOTS 発）の分）を撃ち始め 1 回にこの形で配り、残りの発は外れない
   * ものとする（sim/frame/landing.ts の startShotHitRates。plan/design-mg-start-misses.md 3 節）。省略・行の無い武器種は、どの発も帯の値。
   * チャージ武器の行は置かない（部分チャージの発の値に倍率を掛ける形を持たない。sim/engine.ts の区間の damage）。帯の値は、1 発目の外れが
   * 1 を超えない範囲（形の最大 × (1 − 値) × START_MISS_CLIP_SHOTS ≤ 形の和）であること（越えた分は配らない）
   */
  startMissRatios?: Readonly<Partial<Record<WeaponType, readonly number[]>>>;
  /** セルごとの出どころ（verification.md の節・claims.md の ID） */
  source: string;
};

export type EnemyPresetMaster = {
  formatVersion: 1;
  source: string;
  eventSets: EnemyEventSet[];
  /** 的の条件の表。省略は空 */
  targetProfiles: TargetProfile[];
  enemies: EnemyPreset[];
};
