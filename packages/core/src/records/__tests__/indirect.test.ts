// 分類の設計書の論点 7（plan/design-indirect-notes.md）: 間接の notes（indirect・path）と読む側の印（reads）の読み込み、最小構成の検査、
// キャラ単位の判定、plan/skills.md の表示。録画とキャラは実データを使う（件数や ID の一覧は直書きしない）
import { docText } from '../split.ts';
import { describe, expect, it } from 'vitest';
import { loadClaims, loadRecordsData, loadRecordingsFile, recordingMap } from '../../../scripts/records-data.ts';
import { parseSkillDefinition } from '../../skills/parse/definition.ts';
import type { SkillDefinition } from '../../skills/types.ts';
import type { ClaimState } from '../claims.ts';
import { mechanismConfirmed } from '../minimal.ts';
import type { Observation } from '../observations/types.ts';
import type { RecordingEntry } from '../recordings.ts';
import { elementsOf, notRelevantReason, unconfirmedReason, type RelevanceContext } from '../relevance.ts';
import { renderSkills } from '../skills.ts';
import { rawDefinition } from '../../__tests__/data.ts';

const empty = { effects: [], notes: [{ ja: '-', en: '-', kind: 'unimplemented' }] };
const parse = (skill1: Record<string, unknown>) =>
  parseSkillDefinition({
    formatVersion: 1,
    resourceId: 1,
    checkedAt: '2026-10-16',
    skills: { skill1, skill2: empty, burst: empty },
  });
const note = (patch: Record<string, unknown>) => ({ ja: 'n', en: 'n', ...patch });

describe('間接の notes と読む側の印の読み込み', () => {
  it('reads an indirect note with its path, and reads on notes and effects', () => {
    const def = parse({
      effects: [
        {
          kind: 'timed',
          trigger: 'burstUse',
          target: 'self',
          buffType: 'buff',
          stat: 'attack',
          ref: 1,
          durationSeconds: 1,
          reads: ['hp'],
        },
      ],
      notes: [
        note({ kind: 'indirect', path: 'defense' }),
        note({ kind: 'unimplemented', reads: ['barrier', 'decoy'] }),
      ],
    });
    expect(def.skills.skill1.notes![0]).toMatchObject({ kind: 'indirect', path: 'defense' });
    expect(def.skills.skill1.notes![1]!.reads).toEqual(['barrier', 'decoy']);
    expect(def.skills.skill1.effects[0]!.reads).toEqual(['hp']);
    // 対応状況は未対応に数えない（効果あり・未対応の notes ありで partial）
    expect(def.skills.skill1.support).toBe('partial');
    expect(parse({ effects: [], notes: [note({ kind: 'indirect', path: 'hp' })] }).skills.skill1.support).toBe(
      'noEffect',
    );
  });

  it('requires the path only in an indirect note, and rejects reads where paths would chain', () => {
    expect(() => parse({ effects: [], notes: [note({ kind: 'indirect' })] })).toThrow(/path: required/);
    expect(() => parse({ effects: [], notes: [note({ kind: 'indirect', path: 'mana' })] })).toThrow(/expected one of/);
    expect(() => parse({ effects: [], notes: [note({ kind: 'noDamage', path: 'hp' })] })).toThrow(
      /only allowed in an indirect note/,
    );
    expect(() => parse({ effects: [], notes: [note({ kind: 'indirect', path: 'hp', reads: ['hp'] })] })).toThrow(
      /indirect paths do not chain/,
    );
    expect(() => parse({ effects: [], notes: [note({ kind: 'noDamage', reads: ['hp'] })] })).toThrow(/reads/);
    expect(() => parse({ effects: [], notes: [note({ kind: 'unimplemented', reads: ['hp', 'hp'] })] })).toThrow(
      /duplicate path/,
    );
    expect(() => parse({ effects: [], notes: [note({ kind: 'unimplemented', reads: [] })] })).toThrow(/non-empty/);
    expect(() => parse({ effects: [], notes: [note({ kind: 'unimplemented', path2: 'hp' })] })).toThrow(
      /unknown field/,
    );
  });
});

const file = loadRecordingsFile();
const recordings = recordingMap(file);
const data = loadRecordsData(file);
const claims = loadClaims();
const ctx: RelevanceContext = { recordings, ...data, claims };
const rec = (id: string) => recordings.get(id)!;
const named = (r: RecordingEntry, name: string, c: RelevanceContext = ctx) =>
  elementsOf(r, c).find((e) => e.name === name)!;

// デルタ S2 の防御力▲ は効果にした（2 段目の段 7。C-0589）。防御力の間接の notes のまま読む検査は、以前の定義（S2 が間接の notes だけ）に
// デルタを差し替えた文脈で行う（録画 0162・0063 の編成と、読む側のアニス：スターは実データ）
const oldDeltaRaw = rawDefinition<{
  skills: Record<string, unknown>;
}>(20);
oldDeltaRaw.skills.skill2 = {
  effects: [],
  notes: [
    {
      ja: 'バーストスキル使用時の自分の防御力▲は、それ自体は与ダメージを変えない（防御力を読む効果のある編成でだけ効く）',
      en: 'DEF up on self when using the Burst Skill does not change damage by itself (it matters only with an effect reading DEF in the team)',
      kind: 'indirect',
      path: 'defense',
      claims: ['C-0081'],
    },
  ],
};
const oldCtx: RelevanceContext = { ...ctx, skills: new Map(ctx.skills).set(20, parseSkillDefinition(oldDeltaRaw)) };
const obs = (patch: Partial<Observation>): Observation => ({
  id: '0162-99',
  recording: '0162',
  kind: 'hit',
  use: 'record',
  value: 1,
  description: 'd',
  source: 'V-0000',
  ...patch,
});

describe('最小構成の検査の間接の要素（plan/design-indirect-notes.md 2 節）', () => {
  // 162 はアニス：スター（1 枠目。S2 の対象が防御力の比べで決まる。reads: defense）・デルタ（2 枠目。S2 の防御力▲。間接の防御力）・
  // イサベル
  const defense = () => named(rec('0162'), 'デルタ skill2.notes[0]', oldCtx);
  const hit = obs({ kind: 'hit', scope: { slot: 2, source: 'normal' } });

  it('lists indirect notes with their path, and readers with their reads', () => {
    expect(defense()).toMatchObject({ type: 'note', path: 'defense' });
    expect(named(rec('0162'), 'アニス：スター skill2.effects[1]', oldCtx).reads).toEqual(['defense']);
  });

  it('is relevant only while a reader of the path can move the observation', () => {
    expect(notRelevantReason(defense(), hit, rec('0162'), oldCtx)).toBeUndefined();
    // 観測した枠が分からなければ効きうるとみる
    expect(notRelevantReason(defense(), obs({ kind: 'hit' }), rec('0162'), oldCtx)).toBeUndefined();
    // 読む側（アニス：スター S2 の発射体爆発ダメージ▲）は値にだけ効くので、間隔には効かない
    expect(notRelevantReason(defense(), obs({ kind: 'interval' }), rec('0162'), oldCtx)).toBe(
      '防御力を読む効果がこの観測値に効かない',
    );
    // 印か感度で効かないと分かった読む側は数えない
    expect(notRelevantReason(defense(), hit, rec('0162'), oldCtx, () => true)).toBe(
      '防御力を読む効果がこの観測値に効かない',
    );
    // 063 にはデルタがいるが、防御力を読む味方がいない
    const inTeam063 = named(rec('0063'), 'デルタ skill2.notes[0]', oldCtx);
    expect(notRelevantReason(inTeam063, obs({ recording: '0063' }), rec('0063'), oldCtx)).toBe(
      '防御力を読む味方がいない',
    );
  });

  // 2 段目の段 7（plan/design-skill-stage7.md 1.4 節）: 「自分と自分より最終防御力が低い味方」は発動者をいつも対象にする
  it('leaves out the hits of the reader itself, whose own target does not depend on DEF', () => {
    const own = obs({ kind: 'hit', scope: { slot: 1, source: 'normal' } });
    expect(notRelevantReason(defense(), own, rec('0162'), oldCtx)).toBe('防御力を読む効果がこの観測値に効かない');
    const both = obs({ kind: 'hit', scope: { slot: [1, 2], source: 'normal' } });
    expect(notRelevantReason(defense(), both, rec('0162'), oldCtx)).toBeUndefined();
  });

  it('stays unconfirmed with readers even when the note cites a confirmed claim (its evidence had no reader)', () => {
    const e = defense();
    expect(e.claims).not.toEqual([]);
    expect(unconfirmedReason(e, rec('0162'), oldCtx)).toBe('間接（防御力）: 読む側のいる編成の根拠なし');
  });
});

describe('2 段目の段 7: 防御力▲ の効果（plan/design-skill-stage7.md 1.3・1.4 節）', () => {
  // 163 はデルタ（1 枠目）・アニス：スター（2 枠目）・I-DOLL・フラワー（3 枠目。RL）・イサベル
  const up = () => named(rec('0163'), 'アニス：スター burst.effects[4]');
  const in163 = (patch: Partial<Observation>) => obs({ id: '0163-99', recording: '0163', ...patch });

  it('lists the DEF up as an effect, and the reader with its target narrowing', () => {
    expect(up()).toMatchObject({ type: 'effect', shape: { kind: 'timed', stat: 'defense', target: 'self' } });
    expect(up()).not.toHaveProperty('path');
    expect(named(rec('0163'), 'アニス：スター skill2.effects[1]').shape?.targetDefense).toBe('lowerThanSelf');
  });

  // デルタ S2（C-0589）も効果になった。162 は、アニス：スター（1 枠目。読む側）・デルタ（2 枠目）・イサベル
  it('treats the DEF up of Delta, an effect since C-0589, as the indirect DEF path too', () => {
    const delta = named(rec('0162'), 'デルタ skill2.effects[0]');
    expect(delta).toMatchObject({ type: 'effect', shape: { kind: 'timed', stat: 'defense', target: 'self' } });
    expect(delta).not.toHaveProperty('path');
    const in162 = (patch: Partial<Observation>) => obs({ kind: 'hit', ...patch });
    expect(notRelevantReason(delta, in162({ scope: { slot: 2, source: 'normal' } }), rec('0162'), ctx)).toBeUndefined();
    expect(notRelevantReason(delta, in162({ scope: { slot: 3, source: 'normal' } }), rec('0162'), ctx)).toBeUndefined();
    expect(notRelevantReason(delta, in162({ scope: { slot: 1, source: 'normal' } }), rec('0162'), ctx)).toBe(
      '防御力を読む効果がこの観測値に効かない',
    );
  });

  it('is relevant as the indirect DEF path: only through a reader, and not on the hits of the reader itself', () => {
    expect(
      notRelevantReason(up(), in163({ kind: 'hit', scope: { slot: 3, source: 'normal' } }), rec('0163'), ctx),
    ).toBe(undefined);
    expect(
      notRelevantReason(up(), in163({ kind: 'hit', scope: { slot: 2, source: 'normal' } }), rec('0163'), ctx),
    ).toBe('防御力を読む効果がこの観測値に効かない');
    expect(notRelevantReason(up(), in163({ kind: 'interval' }), rec('0163'), ctx)).toBe(
      '防御力を読む効果がこの観測値に効かない',
    );
  });
});

// HP 回復量▲ は回復の量だけを変える（plan/design-hp-heal-over-time.md 2.2 節）。0227 はエマ：タクティカル・アップとウンファ：タクティカル・アップ
it('treats healing received up as irrelevant without an effect reading the HP ratio', () => {
  const up = named(rec('0227'), 'エマ：タクティカル・アップ burst.effects[2]');
  expect(up.shape?.stat).toBe('healTaken');
  expect(notRelevantReason(up, obs({ recording: '0227', kind: 'hit' }), rec('0227'), ctx)).toBe(
    'HP の割合を下げる味方がいない',
  );
  // 1689 には HP の割合を読む A2 がいる
  const withReader = named(rec('1689'), 'エヌ : ミラクルフェアリー skill2.effects[0]');
  expect(notRelevantReason(withReader, obs({ recording: '1689', kind: 'total' }), rec('1689'), ctx)).toBeUndefined();
  // 両隣の HP を読むフローラ（宝物版の S2）も読む側
  const flora = {
    ...rec('0227'),
    team: [...rec('0227').team, { slot: 3, rid: 411, name: 'フローラ', controlled: false }],
  };
  expect(notRelevantReason(up, obs({ recording: '0227', kind: 'hit' }), flora, ctx)).toBeUndefined();
});

// 量で HP の割合を戻す回復（heal の scaling）も同じ条件（plan/design-minimal-relevance.md 4.2 節の 4）
it('counts a heal by amount only in a team that both lowers and reads the HP ratio', () => {
  const reason = (id: string, name: string, kind: Observation['kind'], rids?: number[]) => {
    const r = rec(id);
    const recording = rids === undefined ? r : { ...r, team: r.team.filter((m) => rids.includes(m.rid)) };
    return notRelevantReason(named(recording, name), obs({ recording: id, kind }), recording, ctx);
  };
  const burst = 'ミサト burst.effects[0]';
  // 1234: エードが最大HP のみ▲ で下げ、自分の S1 で割合を読む。間隔・率の観測値でも外さない
  expect(reason('1234', burst, 'hit')).toBeUndefined();
  expect(reason('1234', burst, 'rate')).toBeUndefined();
  expect(reason('1234', burst, 'size')).toBeDefined();
  // 自分だけへの回復でも、割合を読む効果がほかの枠に効くので、観測した枠（1）では外さない
  const r = rec('1234');
  const self = { ...named(r, burst), slot: 3, shape: { kind: 'heal', target: 'self', scaling: 'casterFinalMaxHp' } };
  expect(
    notRelevantReason(self, obs({ recording: '1234', kind: 'hit', scope: { slot: 1, source: 'normal' } }), r, ctx),
  ).toBeUndefined();
  // 下げる味方も読む味方もいない
  expect(reason('1234', burst, 'hit', [833, 304])).toBe('回復を受けた時の効果を持つ味方がいない');
  // 下げるのが経路 hp の notes だけでも数える（ソリン：フロストチケットの最大HP のみ▲）
  const r1705 = rec('1705');
  const sorin = {
    ...r1705,
    team: [
      ...r1705.team.filter((m) => [600, 271].includes(m.rid)),
      { slot: 1, rid: 74, name: 'ソリン：フロストチケット', controlled: false },
    ],
  };
  const mint = named(sorin, 'ミント skill1.effects[2]');
  expect(notRelevantReason(mint, obs({ recording: '1705', kind: 'hit' }), sorin, ctx)).toBeUndefined();
  // 1667: ドレイク：グレイトヴィランは割合を下げるが、読むのは最終最大HP だけ（割合ではない）
  expect(reason('1667', 'アリス：ワンダーランドバニー burst.effects[1]', 'hit')).toBeDefined();
  // 1705: ノワールが割合を読む。ノワールがいなければ効かない
  expect(reason('1705', 'ミント skill1.effects[2]', 'hit')).toBeUndefined();
  expect(reason('1705', 'ミント skill1.effects[2]', 'hit', [82, 600, 104, 103])).toBeDefined();
});

describe('キャラ単位の判定と表示', () => {
  const def = (kind: string, claimIds?: string[]): SkillDefinition =>
    ({
      formatVersion: 1,
      resourceId: 1,
      checkedAt: '2026-10-16',
      skills: {
        skill1: {
          support: 'noEffect',
          effects: [],
          notes: [{ ja: 'n', en: 'n', kind, path: 'hp', ...(claimIds ? { claims: claimIds } : {}) }],
        },
        skill2: { support: 'noEffect', effects: [], notes: [{ ja: 'n', en: 'n', kind: 'noDamage' }] },
        burst: { support: 'noEffect', effects: [], notes: [{ ja: 'n', en: 'n', kind: 'noDamage' }] },
      },
    }) as unknown as SkillDefinition;

  it('leaves indirect notes out of the mechanism check, as noDamage notes', () => {
    const states = new Map<string, ClaimState>();
    expect(mechanismConfirmed(def('indirect'), states)).toBe(true);
    expect(mechanismConfirmed(def('outOfScope'), states)).toBe(false);
  });

  it('counts the claims of the state contents in the mechanism check, as the minimal check does', () => {
    const grant = (contentClaims?: string[]): SkillDefinition =>
      ({
        ...def('noDamage'),
        skills: {
          ...def('noDamage').skills,
          skill1: {
            support: 'full',
            effects: [
              {
                kind: 'timed',
                state: 'Vamp',
                trigger: 'battleStart',
                target: 'self',
                buffType: 'buff',
                claims: ['C-9001'],
                contents: [{ stat: 'atk', value: 10, ...(contentClaims ? { claims: contentClaims } : {}) }],
              },
            ],
          },
        },
      }) as unknown as SkillDefinition;
    const states = new Map<string, ClaimState>([
      ['C-9001', '確定'],
      ['C-9002', '仮説'],
      ['C-9003', '範囲外'],
    ]);
    expect(mechanismConfirmed(grant(), states)).toBe(true);
    expect(mechanismConfirmed(grant(['C-9002']), states)).toBe(false);
    expect(mechanismConfirmed(grant(['C-9003']), states)).toBe(true);
    expect(mechanismConfirmed(grant([]), states)).toBe(false);
  });

  it('shows the path of an indirect note and the reads in plan/skills.md', () => {
    const d = parse({
      effects: [
        {
          kind: 'timed',
          trigger: 'burstUse',
          target: 'self',
          buffType: 'buff',
          stat: 'attack',
          ref: 1,
          durationSeconds: 1,
          reads: ['hp'],
        },
      ],
      notes: [note({ kind: 'indirect', path: 'defense' }), note({ kind: 'unimplemented', reads: ['barrier'] })],
    });
    const text = docText(renderSkills([{ definition: d, name: { ja: 'x', en: 'x' } }], []));
    expect(text).toContain('effects[0] timed・burstUse・attack（読む: HP）: 根拠なし');
    expect(text).toContain('notes[0] 間接（防御力）: n: 根拠なし');
    expect(text).toContain('notes[1] 未対応（読む: バリア）: n: 根拠なし');
  });
});
