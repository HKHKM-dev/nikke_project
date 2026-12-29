// スキル定義の型（DSL の語彙）のうち、何が上がるか（stat）の一覧と、stat の性質の判定・値の算出（scaling）。読み込みの検査は、stat を書く効果の ../parse/ のファイル（timed.ts・state.ts など）

/**
 * 何が上がるか（stat）の一覧。BuffStat はここから導く。並びは読み込みのエラー文に出る（skills/parse/common.ts の oneOf）。
 * distributedDamage = 分配ダメージの乗数 (1 + Σ)。distributed の倍率ダメージにだけ掛かる（録画 0021 で攻撃ダメージ▲と別枠の乗数と確認。受けるダメージ▲とは 1 つの和。C-0767）。
 * burstGaugeSpeed = バーストゲージのチャージ速度 (1 + Σ)。対象の枠の射撃で溜まるゲージに掛かる。passive のほか、
 * timed と状態の中身にも書ける（1 パス目がフレームごとに件を作り、f − 1 までに付いた件を射手と同じに読む。plan/design-skill-stage1.md 1.6 節）。
 * maxAmmo = 最大装弾数（scaling 'ratio' は %、'flat' は発数）、reloadSpeed = リロード速度（%）、chargeSpeed = チャージ速度（%）。
 * この 3 つは射撃に効き、ダメージの式は読まない。1 パス目（frame/firstPass.ts）が射手に渡すので、timed にも書ける。
 * hitRate = 命中率（%）。射撃には効かない。条件（condition）の判定と表示と、条件が自動の枠の弾丸命中率・コア命中率の N
 * （frame/landing.ts。コアは常時が C-0036・持続が C-0170、弾丸は C-0192）に使う。N は 2 パス目の与ダメージと、1 パス目のゲージ・
 * 命中の期待値の両方に掛かる（HIT_STATE_STATS）。
 * infiniteAmmo = 装弾数無限（射撃に効く。値を持たないフラグなので ref を書かない。timed だけ）。
 * 次の 3 つは OL・キューブ・コレクションの効果層で使い、スキルの DSL にも書ける（plan/design-stage12.md 3.1 節）。
 * elementDamage = 有利コードの攻撃ダメージ。属性有利のときだけ (1.1 + Σ)、非有利は 1 のまま。
 * coreDamage = コアダメージ。コア命中の加算項を (コア倍率 − 1 + Σ) にする（通常攻撃だけ）。
 * normalAttackDamage = 通常攻撃ダメージ倍率（SG・SMG のコレクション）。通常攻撃の武器倍率に (1 + Σ) を掛けて四捨五入する（C-0121。damage.ts）。
 * normalCritRate = 通常攻撃のクリティカル確率。通常攻撃の会心率にだけ足す（バーストスキル・倍率ダメージには足さない）。
 * chargeDamageMultiplier = 「チャージダメージ X% 倍率▲」（スキル・RL / SR のコレクション）。素のフルチャージ
 * 倍率に (1 + Σ) を掛けて四捨五入する（C-0099・C-0122・C-0126）。「倍率」の無い「チャージダメージ X%▲」（スキル・OL の増加）は
 * chargeDamage で、その後に足す（C-0020・C-0122・C-0134）。
 * damageTaken = 敵の受けるダメージ▲（敵へのデバフ）。敵 1 体の前提なので、味方全体（target 'allies' だけ）の
 * 与ダメージに別枠の乗数 (1 + Σ) で掛ける（通常攻撃・射撃ごとの倍率ダメージ・倍率ダメージ・持続ダメージ。C-0138。plan/design-damage-taken.md）
 * enemyDefenseDown = 敵の防御力▼（敵へのデバフ。plan/design-skill-stage2.md）。受けるダメージ▲と同じく敵が持ち、
 * 味方全体（target 'allies' だけ）の与ダメージの式で、防御力を (1 − Σ) 倍にしてから引く（max(1, 攻撃力 − 防御力 × (1 − Σ))。
 * 通常攻撃・倍率ダメージ・持続ダメージに共通。Σ は 0〜1 に収める）
 * projectileExplosionDamage = 発射体爆発ダメージ▲（plan/design-anis-star-s2-burst.md 2.1・2.3 節）。発射体の爆発を持つ武器（RL）の
 * 通常攻撃と、projectileExplosion の印の付いた damage（粘着榴弾の起爆。plan/design-skill-stage12.md 2.3・2.4 節）に掛ける（式の中の
 * 置き場所は damage.ts の PROJECTILE_EXPLOSION_BUCKET）。
 * projectileStickDamage = 発射体付着ダメージ▲。projectileStick の印の付いた damage（粘着榴弾の付着）にだけ掛ける（式の中の置き場所は
 * damage.ts の PROJECTILE_STICK_BUCKET）。
 * elementAdvantage = 「〈コード〉コードの敵に有利コードのダメージ適用」。値を持たないフラグ（ref を書かない。passive の self だけ）。
 * 効いていれば、敵のコードが自分のコードの有利でなくても有利として扱う（element.ts の elementMultiplier。有利コードの攻撃ダメージ▲の
 * 掛かり方も同じ）。どのコードの敵かは効果の enemyElement で書く。
 * fixedChargeTime = 「チャージ時間 N 秒に固定」。射撃に効く。値は秒（100 で割らない）。timed の self と、自分に付く
 * 状態の中身に書ける。状態の中身は、付いている間は timed の固定より勝つ（skills/buffs.ts の applyResolvedEffect。plan/design-skill-stage14.md 2.7 節）
 * trueDamage = 防御力無視ダメージ▲（plan/design-true-damage-element.md 3.1 節）。
 * 防御力無視ダメージの発（trueDamageConversion の窓の通常攻撃と、trueDamage の使用武器の変更）
 * にだけ乗る（式の中の置き場所は damage.ts の TRUE_DAMAGE_BUCKET）。
 * trueDamageConversion = 「通常攻撃が防御力無視ダメージに変化」。値を持たないフラグ（ref を書かない。timed の self だけ）。
 * 窓のあいだ、自分の通常攻撃の 1 発の基礎を max(1, 攻撃力 − 防御力) から max(1, 攻撃力) にする
 * sustainedDamage = 持続ダメージ▲（plan/design-sustained-damage-up.md 3 節）。その枠の持続ダメージ（dot）の tick に
 * だけ掛ける（autoAttack には掛けない）。式の中の置き場所は skills/burstDamage.ts の SUSTAINED_DAMAGE_PLACEMENT
 * fireStanceScale = 射撃の姿勢の長さの倍率（plan/design-a2-bmode-stance.md 3.1 節）。射撃姿勢維持型の武器の姿勢（満ちてから 100% に
 * 戻るまで）と満ちてから撃つまでを、丸める前の長さに倍率を掛けて縮める（frame/firing.ts の stanceFrames）。説明文に無い値なので ref の
 * 代わりに定数 value（0 より大きく 1 以下）を書く。timed の self と、自分に付く状態の中身にだけ書ける。重なれば掛け合わせる。射撃に効く
 * fixedCritRate = 「クリティカル確率 X% に固定」（比率。plan/design-fixed-crit-rate.md 2 節）。効いている間、会心率は素の値と
 * クリティカル確率▲（装備・味方・通常攻撃だけの分も）を足さずこの値になる（skills/buffs.ts の effectiveCritRate）。自分に付く状態の中身にだけ書ける
 * attackSpeed = 攻撃速度▲（比率。plan/design-skill-stage9.md 1.2 節）。レートを蓄積して撃つ武器（AR・SMG・SG）の
 * マガジンの中の発と発の間を、レート × (1 + Σ) にする（V-0458。C-0600）。リロード・リロード明けの 1 発目の待ち・構えは変えない。射撃に効く
 * chargeSpeedOverflow = 「チャージ速度 100% を超えた場合、超過した値をチャージダメージに
 * 変換」「超過した値の X% のチャージダメージ▲」（比率。passive の self だけ。plan/design-red-hood.md 2.4 節）。
 * フルチャージの発で、その発のチャージ速度▲の和 Σ（比率の和。
 * 発動者基準のチャージ時間▼は入れない。未確定）の 1 を超えた分 × X をチャージダメージ▲（chargeDamage）に足す（skills/buffs.ts の
 * applyChargeBuffs）
 * minEffectiveRange = 適正最小射程距離▲（比率。plan/design-agent-bunny.md 2.1・2.3 節）。
 * 状態だけの stat（STATE_STATS）。適正射程距離（bonusRange）の下端を 下端 × (1 − Σ) に
 * 縮める（C-1043。式は R1 の仮説 C-1033）。条件が自動の枠の距離ボーナス（frame/landing.ts の distanceBonusAt）と、条件 inEffectiveRange が読む。射撃は変えない。
 * maxEffectiveRange = 適正最大射程距離▲（比率。plan/design-leona.md 2.1 節）。状態だけの stat（STATE_STATS）。適正射程距離の上端を
 * 上端 × (1 + Σ) に広げる（M1）。読む所と書ける所は minEffectiveRange と同じ（対象は自分に限らない）。
 * pierce = 貫通特化。値を持たないフラグ（ref を書かない）。それ自体は与ダメージを変えず、pierceDamage の乗る発にする。
 * pierceDamage = 貫通ダメージ▲（比率）。貫通特化（pierce）の効いている枠の通常攻撃にだけ、攻撃ダメージ▲と同じ和に足す（P1。C-1031）。
 * 倍率ダメージには足さない（C-1243）。バーストのダメージにも足さない（確かめていない）。定義を書くときの決まり: この効果に読む側の印 reads: ["pierce"] を書く
 * pelletCount = ペレット数 N 個▲（scaling 'flat'。値は個の数。plan/design-dorothy-serendipity.md 2.1・2.2 節）。
 * singlePellet = 「ペレットの数を 1 個に固定」。値を持たないフラグ
 * （ref を書かない）。効いていれば 1 発のペレットは 1 個で、▲より勝つ（C-1077）。singlePellet は timed の self だけ。pelletCount は
 * timed の self・allies・topAttack（plan/design-leona.md 2.2 節）と、自分に付く状態の中身に書ける（スタックの値は 1 スタックあたり。
 * plan/design-fortune-mate.md 2.3 節）
 */
export const BUFF_STATS = [
  'attack',
  'critRate',
  'critDamage',
  'attackDamage',
  'chargeDamage',
  'distributedDamage',
  'burstGaugeSpeed',
  'maxAmmo',
  'reloadSpeed',
  // リロード比率（比率。plan/design-grave.md 2.3 節）。分割リロードの 1 段で込める割合（CDN の reloadBullet）に (1 + Σ) を掛ける
  // （▼は decrease で負の値。V-0735）。分割リロードでない武器には効かない（frame/firing.ts）。射撃に効く
  'reloadRatio',
  'chargeSpeed',
  'hitRate',
  'infiniteAmmo',
  'elementDamage',
  'coreDamage',
  'normalAttackDamage',
  'normalCritRate',
  'chargeDamageMultiplier',
  'damageTaken',
  'enemyDefenseDown',
  'projectileExplosionDamage',
  // 発射体付着ダメージ▲（粘着榴弾の付着のヒットにだけ掛ける。plan/design-skill-stage12.md 2.3 節）
  'projectileStickDamage',
  // 同 2.4 節: 「〈コード〉コードの敵に有利コードのダメージ適用」（フラグ。passive の self だけ。enemyElement でそのコードの敵に限る）
  'elementAdvantage',
  'fixedChargeTime',
  'trueDamage',
  'trueDamageConversion',
  'sustainedDamage',
  // 「〈持続ダメージ〉効果 X%▲」（比率。plan/design-bready.md 2.4 節）。持ち主の持続ダメージ（dot。sustained の tick）に、ほかのどの群とも
  // 別の乗数 (1 + Σ) を tick のフレームの値で掛ける（ブレッディのあと味効果▲）。自分の持続ダメージが 1 つのキャラだけが書く
  'dotEffect',
  // 最大HP▲（比率。plan/design-skill-stage6.md 2.4 節）。与ダメージの式は読まず、発動者の最終最大HP 基準の
  // 攻撃力▲（casterFinalMaxHp）だけが読む。「最大HP のみ▲」はこの stat では書かない（definitions.test.ts）
  'maxHp',
  // 最大HP のみ▲（比率。plan/design-skill-stage11.md 2.4 節）。最終最大HP への足し方は maxHp と同じ。効いている
  // 間は HP の割合を下げ（plan/design-skill-stage6.md の論点 8）、自分の HP の割合のきっかけ（selfHpAtMostRef）と、timed の条件 selfHp の
  // atMost と、passive の条件 selfHp（割合が動きうる枠）と対象の lowestHpRatio（回復の発火の時。plan/design-hp-ratio-readers.md）が読む
  'maxHpOnly',
  // 与える HP 回復量▲（比率。plan/design-heal-amount-up.md 2.1 節）。持つ枠が出す、量で追う回復（heal の scaling 'casterFinalMaxHp'）の
  // 量に (1 + Σ) を掛ける（回復の発火のフレームより前に付いた件と常時の分。skills/holders/hpViews.ts の restoreAmountOf）。与ダメージの式・
  // 射撃は読まず、HP の割合を通して効く
  'healDealt',
  // 防御力▲（比率。plan/design-skill-stage7.md 1.3 節）。与ダメージの式は読まず、対象の絞り込み
  // 「自分より最終防御力が低い味方」（targetDefense）だけが、発火のフレームの最終防御力として読む。定義を書くときの決まり: 効果にするのは、
  // 比べの自分の側と、読む側と組む録画が読み直せたものだけ。ほかは間接の notes（段 7 の論点 4）
  'defense',
  // 攻撃速度▲（比率。plan/design-skill-stage9.md 1.2 節）。射手のレートの蓄積に (1 + Σ) を掛ける（frame/firing.ts）
  'attackSpeed',
  // バーストスキルのクールタイム X 秒▼ の維持の付いた形（T4。
  // 「その間スキル自体のクールタイムを変える」。plan/design-skill-stage11.md 3.3 節。V-0530）。scaling 'flat' だけで、
  // 値は縮める秒（正の値）。効いている間にバーストを使うと、
  // その発動の CT が X 秒短い（frame/firstPass.ts。0 秒より短くしない）。付いた時に走っている CT（同じ発動から付いたものも）も、
  // その場で縮める（V-0566。plan/design-skill-stage15.md 2.2 節）。与ダメージの式は読まない。即時の CT▼ は cooldownReduction
  'burstCooldown',
  // 順番攻撃ダメージ▲（比率。plan/design-new-chars-1029.md 5.5 節）。「N 回順番に攻撃」の倍率ダメージ
  // （damage の hitsRef）にだけ、別枠の乗数 (1 + Σ) で掛ける（分配ダメージ▲と同じ置き方。仮説。skills/burstDamage.ts の computeBurstHit）
  'sequentialAttackDamage',
  // 「スキル対象の説明部分が『〜敵1機に』で終わるバーストスキルダメージ」▲（比率。plan/design-jackal.md 2 節）。説明文の対象の句が
  // 「敵1機に」で終わる行の burstDamage（解決の印 oneEnemy）にだけ、攻撃ダメージ▲と同じ和に足す（skills/burstDamage.ts の computeBurstHit）
  'oneEnemyBurstDamage',
  // 「スキル対象の説明部分が『敵全体に』で終わるバーストスキルダメージ」▲（比率。plan/design-trina.md 2.1 節）。説明文の対象の句が
  // 「敵全体に」で終わる行の burstDamage（解決の印 allEnemies）にだけ、攻撃ダメージ▲と同じ和に足す（oneEnemyBurstDamage と同じ形）
  'allEnemiesBurstDamage',
  // 同 5.6 節: マシンガン立ち上げ速度▲（比率）。MG のレートの上がり方（1 発ごとの rateOfFireChangePerShot）に (1 + Σ) を掛ける
  // （読みは仮説。論点 I。cadence.ts の rateAfterShots）。スピンアップの無い武器には効かない。射撃に効く
  'spinUpSpeed',
  // チャージ速度の超過分のチャージダメージへの変換（passive の self だけ。plan/design-red-hood.md 2.4 節）
  'chargeSpeedOverflow',
  // 蓄積して爆発するダメージ（plan/design-accumulate-explosion.md 2.3 節）: 蓄積爆破のダメージ蓄積割合▲（比率）。damage の accumulate
  // （capOrExpire）の割合（ratioRef）に、溜める発の時の値を足す（C-0903）。与ダメージの式は読まない
  'accumulateRatio',
  // 適正最小射程距離▲・貫通特化（フラグ）・貫通ダメージ▲（plan/design-agent-bunny.md 2.1・2.3 節）
  'minEffectiveRange',
  'maxEffectiveRange',
  'pierce',
  'pierceDamage',
  // ペレット数▲（個。flat）・ペレットの数を 1 個に固定（フラグ。plan/design-dorothy-serendipity.md 2.1・2.2 節）
  'pelletCount',
  'singlePellet',
  // 射撃の姿勢の長さの倍率（説明文に無い定数 value。plan/design-a2-bmode-stance.md 3.1 節）
  'fireStanceScale',
  // クリティカル確率の固定（比率。plan/design-fixed-crit-rate.md 2 節）
  'fixedCritRate',
] as const;

/** 何が上がるか（BUFF_STATS の値。stat ごとの決まりは BUFF_STATS の注記） */
export type BuffStat = (typeof BUFF_STATS)[number];

/** 射撃に効く stat（射手の実効値を変える） */
export const FIRING_STATS = [
  'maxAmmo',
  'reloadSpeed',
  'reloadRatio',
  'chargeSpeed',
  'infiniteAmmo',
  'fixedChargeTime',
  'attackSpeed',
  'spinUpSpeed',
  'fireStanceScale',
] as const satisfies readonly BuffStat[];

/** 射撃に効くか。解決後の使用武器の変更（stat 'weapon'。skills/resolve.ts の EffectStat）も射撃に効く */
export function isFiringStat(stat: BuffStat | 'weapon'): boolean {
  return stat === 'weapon' || (FIRING_STATS as readonly string[]).includes(stat);
}

/**
 * 状態だけを表す stat（射撃に効かない）。timed の件は区間の timedEffects に入れない。区間を割り、区間の
 * buffs と鍵に入るのは、着地点の計画（条件が自動の枠）があるときだけ（C-0170。手入力の枠の区間・グループは変わらない）
 */
export const STATE_STATS = ['hitRate', 'minEffectiveRange', 'maxEffectiveRange'] as const satisfies readonly BuffStat[];

export function isStateStat(stat: BuffStat | 'weapon'): boolean {
  return (STATE_STATS as readonly string[]).includes(stat);
}

/**
 * 当たり（弾丸命中率・コア命中率）を変える状態の stat。1 パス目（frame/firstPass.ts）が窓を追い、条件が自動の枠のゲージと
 * 命中の期待値に、2 パス目と同じ N（常時 + 持続）で掛ける（plan/design-sustained-hit-rate-gauge.md）
 */
export const HIT_STATE_STATS = ['hitRate'] as const satisfies readonly (typeof STATE_STATS)[number][];

export function isHitStateStat(stat: BuffStat | 'weapon'): boolean {
  return (HIT_STATE_STATS as readonly string[]).includes(stat);
}

/**
 * 値を持たないフラグの stat（ref を書かない）。elementAdvantage は passive だけ
 */
export const FLAG_STATS = [
  'infiniteAmmo',
  'trueDamageConversion',
  'elementAdvantage',
  'pierce',
  'singlePellet',
] as const satisfies readonly BuffStat[];

/**
 * 1 発のペレットの数を変える stat（plan/design-dorothy-serendipity.md 2.1・2.2 節）。timed の self だけに書ける。
 * 1 パス目（frame/firstPass.ts）が窓を追い、ペレットの命中の量（pelletHit）とゲージを実効のペレットの数で数える。1 発の総ダメージは
 * 変えない（固定は 1 個に総ダメージが乗り C-1074、ペレットの命中とゲージは 1 個と数える C-1075、▲は総ダメージをペレットで分ける
 * C-1076）。区間の buffs にも入り、照合の 1 ペレットの値
 * （records/observations/metrics/damage.ts の hitDamage）が割る数を決める
 */
export const PELLET_STATS = ['pelletCount', 'singlePellet'] as const satisfies readonly BuffStat[];

export function isPelletStat(stat: BuffStat | 'weapon'): boolean {
  return (PELLET_STATS as readonly string[]).includes(stat);
}

/**
 * timed（と自分に付く状態の中身）にだけ書ける、自分にだけ・重ねない・条件なしの stat。チャージ時間の固定（秒）・射撃の姿勢の長さの
 * 倍率（plan/design-a2-bmode-stance.md 3.1 節）・クリティカル確率の固定（状態の中身だけ）は、足し合わせると意味が無くなる（skills/parse/timed.ts の validateSelfOnlyStat）
 */
export const SELF_ONLY_TIMED_STATS = [
  'fixedChargeTime',
  'fireStanceScale',
  'fixedCritRate',
] as const satisfies readonly BuffStat[];

export function isSelfOnlyTimedStat(stat: BuffStat): boolean {
  return (SELF_ONLY_TIMED_STATS as readonly string[]).includes(stat);
}

/**
 * 値の固定（timed の lock）を書ける stat（plan/design-stat-lock.md 3.1 節）。どちらも比率で、持ち主の和を固定の値で上書きする
 * （skills/buffs.ts の applyStatLocks）
 */
export const LOCK_STATS = ['chargeSpeed', 'reloadSpeed'] as const satisfies readonly BuffStat[];
export type LockStat = (typeof LOCK_STATS)[number];

export function isLockStat(stat: BuffStat | 'weapon'): stat is LockStat {
  return (LOCK_STATS as readonly string[]).includes(stat);
}

/**
 * 説明文に無い値を定数 value で書く stat（ref を書かない。plan/design-a2-bmode-stance.md 3.1 節）。値は 0 より大きく 1 以下
 */
export const CONSTANT_VALUE_STATS = ['fireStanceScale'] as const satisfies readonly BuffStat[];

export function isConstantValueStat(stat: BuffStat): boolean {
  return (CONSTANT_VALUE_STATS as readonly string[]).includes(stat);
}

/** passive に書けるフラグの stat（ref を書かない。値 1） */
export const PASSIVE_FLAG_STATS = ['elementAdvantage', 'pierce'] as const satisfies readonly BuffStat[];

/**
 * passive のフラグのうち、編成の段で静的に読むもの（while を書けない）。有利コードのダメージ適用は composition.ts が常時の値から読む。
 * 貫通特化は区間の値で読むので while を書ける
 */
export const STATIC_PASSIVE_FLAG_STATS = [
  'elementAdvantage',
] as const satisfies readonly (typeof PASSIVE_FLAG_STATS)[number][];

export function isPassiveFlagStat(stat: BuffStat): boolean {
  return (PASSIVE_FLAG_STATS as readonly string[]).includes(stat);
}

export function isFlagStat(stat: BuffStat): boolean {
  return (FLAG_STATS as readonly string[]).includes(stat);
}

/**
 * 敵が持つ stat か（敵の受けるダメージ▲と敵の防御力▼。plan/design-holder-effects.md 2.8 節）。
 * 値は敵が受ける全ダメージに効くので、味方の各枠の区間の値に写す（skills/holders/types.ts の isEnemyEffect）
 */
export const ENEMY_HELD_STATS = ['damageTaken', 'enemyDefenseDown'] as const;

export function isEnemyHeldStat(stat: string): boolean {
  return (ENEMY_HELD_STATS as readonly string[]).includes(stat);
}

/**
 * 味方に付く▼（decrease で、敵が持つ stat でない）か（plan/design-debuff-removal-timed.md 2.1 節）。timed のこれはデバフ解除で
 * 外れる（定義の検証・skills/holders/fire.ts の fireRemoveDebuff・最小構成の読む側の印）
 */
export function isAllyDecrease(effect: { stat: string; decrease?: true }): boolean {
  return effect.decrease === true && !isEnemyHeldStat(effect.stat);
}

/**
 * どう算出するか。ratio = 対象自身の基礎値に対する比率、casterAttack = 発動者のバフ前攻撃力 × 比率の固定加算、
 * flat = 実数の固定加算（stat が maxAmmo・chargeSpeed・burstCooldown・pelletCount のときだけ。値はその単位（発数・秒・個）のままで
 * 100 で割らない。parse/timed.ts の FLAT_STATS）、
 * casterChargeTime = 発動者の基礎チャージ時間 × 比率の秒数を対象のチャージ時間から引く（stat が chargeSpeed のときだけ。
 * 「スキル発動者基準でチャージ速度 X%▲」。録画 0042 でアドミ（1 秒）が 0.175 秒縮んだ。plan/design-stage11.md 27 節）、
 * casterFinalMaxHp = 発動者の最終最大HP × 比率を攻撃力に固定加算する（stat が attack のときだけ。「スキル発動者の
 * 最終最大HP の X% 分の攻撃力▲」。plan/design-skill-stage6.md 1.3 節。録画 0121 のラプラス：アルティメットヒーロー）、
 * casterDefence = 発動者のバフ前防御力 × 比率を敵の防御力から引く（stat が enemyDefenseDown のときだけ。「スキル発動者基準で
 * 防御力 X%▼」。plan/design-mast.md 2.2 節）。スタックで付けば 1 スタックごとに引き、割合の▼の後に 0 で止める（順と 0 で止めるのは
 * 未確定）、
 * copyTopAttack = バフ前攻撃力が最も高い味方 1 機（自分も候補。空枠は除く）のバフ前攻撃力 × 比率の固定加算
 * （stat が attack のときだけ。「攻撃力が最も高い味方 1 機の攻撃力のコピー X%」。順位も写す値も「最終」の付かない攻撃力で読む。V-0627）、
 * casterMaxHp = 発動者のバフ前の最大HP × 比率を対象の最大HP に足す（stat が maxHp・maxHpOnly の timed だけ。
 * 「スキル発動者基準で最大HP（のみ）X%▲」。対象の比率は X × 発動者のバフ前の最大HP ÷ 対象のバフ前の最大HP で、件の列を対象の枠ごとに
 * 作る時に直す（skills/holders.ts）。plan/design-hp-ratio-readers.md 9 節の論点 8。V-0730）。定義を書くときの決まり: 自分にだけ付く効果には
 * 書かない（比率は X のままなので ratio で書く）、
 * perFinalMaxAmmo = 「自分の最終最大装弾数 1 発ごとに X%▲」（stat が chargeDamage の timed の self だけ。plan/design-emilia.md 2.1 節）。
 * 値は比率 × その発の時点の最終最大装弾数（上限 50 発）で、damage.ts がフルチャージの発の 1 トリガーの値を出すときに掛ける、
 * perLostHp = 「失った HP 1% ごとに X%▲」（stat が attack の timed の self だけ。plan/design-guillotine.md 2.1 節）。値は比率 ×
 * 失った HP の 1% 刻みの段の数（lostHpSteps）。HP の割合（skills/holders/hpViews.ts の selfHpRatioAt）が変わるたびに付け直す。
 * 2 パス目は値の小片を持ち主の HP の割合の段で切り（skills/holders/history.ts の valuePiecesOf）、1 パス目は読むフレームの割合で出す
 */
export type BuffScaling =
  | 'ratio'
  | 'casterAttack'
  | 'flat'
  | 'casterChargeTime'
  | 'casterFinalMaxHp'
  | 'casterDefence'
  | 'copyTopAttack'
  | 'casterMaxHp'
  | 'perFinalMaxAmmo'
  | 'perLostHp';
export const BUFF_SCALINGS = [
  'ratio',
  'casterAttack',
  'flat',
  'casterChargeTime',
  'casterFinalMaxHp',
  'casterDefence',
  'copyTopAttack',
  'casterMaxHp',
  'perFinalMaxAmmo',
  'perLostHp',
] as const satisfies readonly BuffScaling[];

/**
 * 失った HP の 1% 刻みの段の数（scaling 'perLostHp'。100 × (1 − HP の割合) を切り捨てる。境は 1e-9 を許す。
 * plan/design-guillotine.md 2.1 節）
 */
export function lostHpSteps(ratio: number): number {
  return Math.max(0, Math.floor(100 * (1 - ratio) + 1e-9));
}

/**
 * 効果の値を、持ち主の HP の割合（ratioOf。perLostHp のときだけ読む）の失った HP の段で掛け、比率（scaling 'ratio'）にした効果
 * （scaling 'perLostHp' のときだけ。ほかはそのまま）
 */
export function lostHpScaled<E extends { scaling?: BuffScaling; value: number }>(effect: E, ratioOf: () => number): E {
  if (effect.scaling !== 'perLostHp') return effect;
  return { ...effect, scaling: 'ratio', value: effect.value * lostHpSteps(ratioOf()) };
}

/** 攻撃力に実数を固定加算するスケーリング（比率で足さない。stat は attack だけ） */
export function isFixedAttackScaling(scaling: BuffScaling | undefined): boolean {
  return scaling === 'casterAttack' || scaling === 'copyTopAttack' || scaling === 'casterFinalMaxHp';
}

/**
 * 増加状態の無い stat なら理由（条件 selfBuffed・きっかけ { buffApplied } が見られない）。フラグ、敵が持つ受けるダメージ▲
 * （plan/design-holder-effects.md 2.8 節）、既定が 1 の掛け合わせで「和 > 0 で増加状態」と読めない射撃の姿勢の長さの倍率
 * （plan/design-a2-bmode-stance.md 3.1 節）。増加状態のある stat なら undefined
 */
export function noBuffStateReason(stat: BuffStat): string | undefined {
  if (isFlagStat(stat)) return `${stat} is not a buff state`;
  if (stat === 'damageTaken') return 'damageTaken is held by the enemy, not by the caster';
  if (stat === 'fireStanceScale') return 'fireStanceScale is a multiplier, not a buff state';
  if (stat === 'fixedCritRate') return 'fixedCritRate is a fixed value, not a buff state';
  return undefined;
}

/** 最終最大HP に足す stat か（最大HP▲・最大HP のみ▲） */
export function isMaxHpStat(stat: BuffStat | 'weapon' | undefined): boolean {
  return stat === 'maxHp' || stat === 'maxHpOnly';
}
