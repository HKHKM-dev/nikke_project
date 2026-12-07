// 生成物を作り直す: 観測値をモデルと比べた残差の一覧（plan/residuals.md）、結論の一覧（plan/claims.md。records/claims/ から）、
// 検証記録の一覧（plan/verifications.md。records/verifications/ から）、スキル定義の対応状況の一覧（plan/skills.md）と画面が読む
// 索引（packages/core/data/skills/support.json。skills/support.ts）、残っている仕事の一覧（plan/backlog.md。records/backlog/ の
// 課題のファイルと雛形から。plan/design-backlog-files.md）。結論・検証記録の一覧は前の中身を読まずに丸ごと書き、
// 残差の一覧は生成の節だけを差し替える。開いている検証記録の「結果」に印があれば、予測との比べの表を書き込む。
// スキル定義の claims は結論と突き合わせる（plan/skills-guide.md 3 節）。
// 使い方: npm run records:check（ルート。整形まで行う）
import { readFileSync, writeFileSync } from 'node:fs';
import { parseBacklogTemplate, renderBacklog, validateBacklog } from '../src/records/backlog.ts';
import {
  claimTieErrors,
  claimsByObservation,
  gatedObservations,
  gradeAboveCandidate,
  gradeCandidate,
  renderClaims,
  validateClaims,
  type ClaimGrade,
} from '../src/records/claims.ts';
import { openStaleness, openVerificationIds, verificationExtraLines } from '../src/records/extras.ts';
import { danglingMarks } from '../src/records/marks.ts';
import { relevanceCounts, relevanceOf, renderMinimal } from '../src/records/relevance.ts';
import {
  comparePredictions,
  predictionRids,
  renderPredictionTable,
  validatePredictions,
} from '../src/records/predictions.ts';
import { RESULTS_MARKERS } from '../src/records/drafts.ts';
import { invalidReasonsOf } from '../src/records/observations/types.ts';
import { renderResiduals } from '../src/records/observations/render.ts';
import { validateObservations } from '../src/records/observations/validate.ts';
import { replaceGeneratedSection } from '../src/records/recordings.ts';
import { definitionPlacesByClaim, renderSkills, validateSkillClaims } from '../src/records/skills.ts';
import { renderSkillSupportIndex } from '../src/skills/support.ts';
import {
  renderVerifications,
  unlistedConfirmedClaims,
  validateVerifications,
  verificationsByClaim,
} from '../src/records/verifications.ts';
import { GENERATED_DOC_LIMIT } from '../src/records/split.ts';
import {
  damageResiduals,
  expiredUntilNotices,
  prerequisitesOf,
  priorityRows,
  renderPriority,
  todayInJapan,
  unlinkedDamageResiduals,
  validatePriority,
  type PriorityBacklogItem,
  type PriorityConfig,
  type PriorityFields,
} from '../src/records/priority.ts';
import {
  IMPACT_VERSION,
  STALE_IMPACT,
  freshImpacts,
  impactPlans,
  partnerErrors,
  partnersOf,
} from '../src/records/priorityImpact.ts';
import {
  BACKLOG_PATH,
  CLAIMS_PATH,
  MINIMAL_PATH,
  PRIORITY_PATH,
  backlogContext,
  RESIDUALS_PATH,
  SKILLS_DOC_PATH,
  SKILL_SUPPORT_PATH,
  VERIFICATIONS_PATH,
  writeSplitDoc,
  loadBacklog,
  loadBacklogTemplate,
  loadCharacterRefs,
  loadClaims,
  loadImpact,
  loadPriorityConfig,
  loadPriorityOverrides,
  loadSensitivity,
  knownRids,
  loadObservations,
  loadPredictions,
  loadRecordingsFile,
  loadRecordsData,
  loadSkillDefinitions,
  loadVerifications,
  oversizedGenerated,
  misplacedClaims,
  misplacedObservations,
  misplacedPredictions,
  recordingMap,
  skillSupportIndexOfData,
  verificationPath,
} from './records-data.ts';
import { renumberMarksFromGit } from './records-marks.ts';
import { definedSkillIds } from './defined-skills.ts';
import { runObservationsCached } from './residual-cache.ts';

const file = loadRecordingsFile();
const recordings = recordingMap(file);
const predictions = loadPredictions();
// 定義のある全キャラも読む（優先度の影響の sim の計画と相棒の表の検査。plan/design-priority.md 5 節）
const data = loadRecordsData(file, [...predictions.flatMap((p) => predictionRids(p)), ...definedSkillIds()]);
// 印の notes の添字を、このブランチでの定義の変更に合わせて付け替える（plan/design-workflow-simplification-5.md 1 節の (a)）
const renumbered = renumberMarksFromGit();
for (const line of renumbered.changes) console.log(`印を付け替えた: ${line}`);
const observations = loadObservations();
const claims = loadClaims();
const verifications = loadVerifications();
const skills = loadSkillDefinitions();
// 最小構成の検査の文脈（行き先の無い印の検査と、警告の判定）
const relevanceCtx = { recordings, ...data, claims };
const backlog: PriorityBacklogItem[] = loadBacklog();
const priorityOverrides = loadPriorityOverrides();
const priorityConfig = loadPriorityConfig();
const backlogTemplate = loadBacklogTemplate();
// 失効した観測値は照合と結論の根拠から外す
const invalidReasons = invalidReasonsOf(observations);
const errors = [
  ...misplacedObservations(),
  ...validateObservations(observations, recordings, data.enemies),
  ...misplacedClaims(),
  ...validateClaims(claims, new Set(observations.map((o) => o.id)), new Set(invalidReasons.keys())),
  ...validateVerifications(verifications, { claims, recordingIds: new Set(recordings.keys()), observations }),
  ...unlistedConfirmedClaims(claims, verifications, observations),
  ...validateSkillClaims(skills, claims),
  ...renumbered.problems,
  // 行き先の無い印（同 (b)）
  ...danglingMarks(claims, observations, relevanceCtx).map(
    ({ claim, element }) =>
      `${claim}: 印の要素 ${element} が根拠の観測値の録画の編成に無い（定義が変わった？ 印を今の要素に直すか外す）`,
  ),
  ...misplacedPredictions(),
  ...validatePredictions(predictions, {
    verificationIds: new Set(verifications.map((v) => v.id)),
    knownRids: knownRids(),
    observations,
    recordingIds: new Set(recordings.keys()),
  }),
  ...validateBacklog(
    parseBacklogTemplate(backlogTemplate),
    backlog,
    backlogContext(
      claims.map((c) => c.id),
      verifications.map((v) => v.id),
      recordings.keys(),
      observations.map((o) => o.id),
    ),
  ),
  ...validatePriority(backlog, priorityOverrides, claims, priorityConfig),
  ...partnerErrors(priorityConfig, relevanceCtx),
];
if (errors.length > 0) {
  console.error(errors.join('\n'));
  process.exit(1);
}
// 結論と観測値の結び付きの決まり（plan/design-workflow-simplification-15.md 3 節）。結論を作る前の「比べる」の段でも一覧を作り直せる
// ように、ここでは注意にとどめる（npm test と records:close が止める）
for (const e of claimTieErrors(observations, claims, new Set(invalidReasons.keys()))) console.log(`注意: ${e}`);
const residuals = runObservationsCached(observations, recordings, data);
const doc = readFileSync(RESIDUALS_PATH, 'utf8');
writeFileSync(
  RESIDUALS_PATH,
  replaceGeneratedSection(
    doc,
    'residuals',
    renderResiduals(
      residuals,
      observations,
      claimsByObservation(claims),
      new Map(verifications.map((v) => [v.id, v.topic])),
    ),
  ),
);
// 等級の候補（plan/design-records-automation.md 3.5 節）。書いた等級と違えば claims.md に出す。落とさない
const residualOf = new Map(
  residuals.map((r) => [
    r.observation.id,
    { status: r.status, diff: r.diff, value: r.observation.value, metric: r.observation.compare?.metric },
  ]),
);
const gradeCandidates = new Map<string, ClaimGrade>();
for (const c of claims) {
  const g = gradeCandidate(c, residualOf, new Set(invalidReasons.keys()));
  if (g !== undefined) gradeCandidates.set(c.id, g);
}
// 最小構成の検査（plan/design-minimal-relevance.md。確定の結論 × 根拠の観測値の組に、効きうる未確定の要素）
const sensitivity = loadSensitivity();
const relevance = relevanceOf(claims, observations, relevanceCtx, sensitivity);
const definedPlaces = definitionPlacesByClaim(skills);
writeFileSync(MINIMAL_PATH, renderMinimal(relevance, claims));
writeSplitDoc(
  CLAIMS_PATH,
  renderClaims(
    claims,
    verificationsByClaim(verifications),
    invalidReasons,
    definedPlaces,
    gradeCandidates,
    relevanceCounts(relevance),
  ),
);
// 予測の後のモデルの変更（plan/design-prediction-staleness.md）: 開いている検証の予測だけ、いまのモデルで出し直して保存した値と比べる
const staleness = openStaleness(predictions, openVerificationIds(verifications), data);
// 予測との突き合わせ（3.5 節）。最小構成の警告は、plan/minimal.md の組の判定が出す（design-minimal-relevance.md 5 節）
for (const p of predictions) {
  const comparison = comparePredictions(p, observations, staleness.get(p.verification));
  // 検証記録の「結果」に生成ブロックの印があれば、予測との比べの表を書き込む（3.6 節。閉じた記録には印が無い）
  const v = verifications.find((x) => x.id === p.verification);
  if (v !== undefined) {
    const path = verificationPath(v);
    const doc = readFileSync(path, 'utf8');
    if (doc.includes(RESULTS_MARKERS[0]) && doc.includes(RESULTS_MARKERS[1])) {
      writeFileSync(path, replaceGeneratedSection(doc, 'predictions', renderPredictionTable(comparison)));
    }
  }
}
writeSplitDoc(
  VERIFICATIONS_PATH,
  renderVerifications(verifications, observations, verificationExtraLines(observations, predictions, staleness)),
);
writeSplitDoc(SKILLS_DOC_PATH, renderSkills(skills, claims));
// 優先度の段（plan/design-priority.md 4 節）。日付は日本時間（期限の扱い。4.4 節）
const today = todayInJapan();
const damage = damageResiduals(residuals);
// 影響の sim は records:minimal が回す。鍵が今の入力と合う結果だけ使う（5.4 節）
const impactPlanList = impactPlans({ ...relevanceCtx, partners: partnersOf(priorityConfig) });
const impacts = freshImpacts(impactPlanList, loadImpact(IMPACT_VERSION));
const staleImpacts = [...impacts.values()].filter((e) => e.unknown === STALE_IMPACT).length;
if (staleImpacts > 0)
  console.log(
    `注意: 影響の sim の結果が古い仮説が ${staleImpacts} 件ある（npm run records:minimal で作り直す。それまでは測れないとみなす）`,
  );
const priority = priorityRows({
  backlog,
  claims,
  overrides: priorityOverrides as Record<string, PriorityFields>,
  config: priorityConfig as PriorityConfig,
  prerequisites: prerequisitesOf(relevance),
  damage,
  characters: { characters: loadCharacterRefs(), definedPlaces },
  today,
  impacts,
});
writeFileSync(PRIORITY_PATH, renderPriority(priority, unlinkedDamageResiduals(damage, backlog, claims)));
writeFileSync(
  BACKLOG_PATH,
  renderBacklog(
    backlogTemplate,
    backlog,
    new Map(priority.filter((r) => r.kind === 'backlog').map((r) => [r.id, r.tier])),
  ),
);
for (const n of expiredUntilNotices(backlog, today)) console.log(`注意: ${n}`);
writeFileSync(SKILL_SUPPORT_PATH, renderSkillSupportIndex(skillSupportIndexOfData()));
const gated = gatedObservations(claims, new Set(invalidReasons.keys()));
for (const r of residuals.filter((x) => x.status !== 'ok' && x.status !== 'invalid')) {
  const mark = gated.has(r.observation.id) ? '（確定の結論の根拠。npm test が落ちる）' : '';
  console.log(`${r.observation.id}: ${r.status}${r.message ? ` (${r.message})` : ''}${mark}`);
}
console.log(`${residuals.length} 件を比べた（許容内 ${residuals.filter((r) => r.status === 'ok').length}）`);
const above = claims.filter((c) => {
  const g = gradeCandidates.get(c.id);
  return c.grade !== undefined && c.state !== '棄却' && g !== undefined && gradeAboveCandidate(c.grade, g);
});
console.log(
  `等級の候補（機械）を出せた結論 ${gradeCandidates.size} 件のうち、書いた等級のほうが上のもの: ${above.length} 件（うち理由（gradeReason）の無いもの ${above.filter((c) => c.gradeReason === undefined).length} 件。claims.md に出す。plan/design-records-automation.md 3.5 節）`,
);
for (const p of predictions) {
  const cmp = comparePredictions(p, observations);
  const fits = [...cmp.score.entries()].filter(([, s]) => s.total > 0).map(([h, s]) => `${h} ${s.ok}/${s.total}`);
  const s = staleness.get(p.verification);
  const note =
    s === undefined
      ? ''
      : s.kind === 'error'
        ? '（モデルが変わった。いまのモデルでは出し直せない）'
        : `（モデルが変わった。出し直すと仮説 × 指標 ${s.targets.length} つの値が変わる）`;
  console.log(
    `予測 ${p.verification}: ${p.predicted === null ? 'まだ出していない' : fits.join('・') || '観測値なし'}${note}`,
  );
}
{
  const counts = [...relevanceCounts(relevance).values()];
  const warned = counts.filter((c) => c.warned > 0).length;
  console.log(
    `最小構成: 確定の結論 ${counts.length}・組 ${counts.reduce((n, c) => n + c.pairs, 0)}。警告のある組 ${counts.reduce((n, c) => n + c.warned, 0)}（結論 ${warned}）`,
  );
}
// 生成物の 1 ファイルの大きさの目安（plan/design-generated-split.md 3 節）。落とさない（main の CI が止まる）。超えたら 1 ファイルの件数を減らす
for (const o of oversizedGenerated())
  console.warn(
    `生成物 ${o.path} が ${Math.round(o.size / 1000)}KB で、目安（${GENERATED_DOC_LIMIT / 1000}KB）を超えた。1 ファイルの件数を減らす（plan/design-generated-split.md 3 節）`,
  );
