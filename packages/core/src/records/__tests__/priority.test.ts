// 課題と仮説の結論の優先度の段（plan/design-priority.md 4 節）
import { describe, expect, it } from 'vitest';
import type { Claim } from '../claims.ts';
import type { Residual } from '../observations/run.ts';
import {
  charactersInText,
  claimCharacters,
  damageResiduals,
  expiredUntilNotices,
  prerequisitesOf,
  priorityRows,
  renderPriority,
  todayInJapan,
  unlinkedDamageResiduals,
  validatePriority,
  weaponCharactersInText,
  type CharacterLookup,
  type PriorityBacklogItem,
  type PriorityConfig,
  type PriorityInput,
} from '../priority.ts';
import type { ClaimRelevance } from '../relevance.ts';

const CHARACTERS: CharacterLookup = {
  characters: [
    { rid: 1, name: 'アニス', weaponType: 'SG' },
    { rid: 2, name: 'アニス：スター', weaponType: 'SG' },
    { rid: 3, name: 'レイ', weaponType: 'AR' },
    { rid: 4, name: 'レイヴン', weaponType: 'SR' },
    { rid: 5, name: 'D', weaponType: 'SR' },
    { rid: 6, name: 'クラウン', weaponType: 'MG' },
  ],
  definedPlaces: new Map([['C-0003', ['`data/skills/6.json` の skill1 の effects[0]']]]),
};

const CONFIG: PriorityConfig = {
  impact: { A: 0.05, B: 0.02, C: 0.01 },
  prerequisite: { A: 3, B: 1 },
  rangeCharacters: 3,
  partners: [],
};

const claim = (id: string, over: Partial<Claim> = {}): Claim =>
  ({ id, text: '', state: '仮説', observations: [], basis: '', ...over }) as Claim;

describe('関わるキャラ（2.2 節）', () => {
  it('matches longer names first and needs a boundary around the name', () => {
    expect([...charactersInText('アニス：スターとアニス', CHARACTERS.characters)].sort()).toEqual([1, 2]);
    expect([...charactersInText('アニス：スターの S1', CHARACTERS.characters)]).toEqual([2]);
    expect([...charactersInText('レイヴンの部分チャージ', CHARACTERS.characters)]).toEqual([4]);
    expect([...charactersInText('ソロレイドの HUD', CHARACTERS.characters)]).toEqual([]);
  });

  it('reads weapon types with a boundary', () => {
    expect([...weaponCharactersInText('MG の撃ち始め', CHARACTERS.characters)]).toEqual([6]);
    expect([...weaponCharactersInText('SMG の近', CHARACTERS.characters)]).toEqual([]);
  });

  it('takes places, then names, then weapons, then all for a mechanism', () => {
    const places = claim('C-0001', {
      subject: { places: ['data/skills/3.json の skill1 の effects[0]'] },
      text: 'クラウン',
    });
    expect([...claimCharacters(places, CHARACTERS)]).toEqual([3]);
    expect([...claimCharacters(claim('C-0003', { text: 'クラウン' }), CHARACTERS)]).toEqual([6]);
    const named = claim('C-0002', { subject: { mechanism: 'damageFormula' }, text: 'クラウンの▼' });
    expect([...claimCharacters(named, CHARACTERS)]).toEqual([6]);
    // 機構の結論は、本文に武器種があれば名前より先に武器種全体（plan/design-priority-tune.md 2.2 節）
    const recorded = claim('C-0007', { subject: { mechanism: 'firing' }, text: 'SG（アニス）の撃ち始め' });
    expect([...claimCharacters(recorded, CHARACTERS)].sort()).toEqual([1, 2]);
    expect([...claimCharacters(claim('C-0008', { text: 'SG（アニス）の撃ち始め' }), CHARACTERS)]).toEqual([1]);
    const weapon = claim('C-0004', { subject: { mechanism: 'targetTable' }, text: 'SG の中近' });
    expect([...claimCharacters(weapon, CHARACTERS)].sort()).toEqual([1, 2]);
    const all = claim('C-0005', { subject: { mechanism: 'gauge' }, text: 'ゲージ' });
    expect(claimCharacters(all, CHARACTERS).size).toBe(6);
    expect(claimCharacters(claim('C-0006', { text: 'ゲージ' }), CHARACTERS).size).toBe(0);
  });
});

describe('prerequisitesOf（2.3 節）', () => {
  it('splits warnings into sensitive and weak (static or failed)', () => {
    const relevance: ClaimRelevance[] = [
      {
        claim: 'C-0100',
        pairs: 2,
        unmeasured: 0,
        warnings: [
          {
            observation: '0001-01',
            recordings: [],
            marked: [],
            elements: [{ name: 'a', reason: '', hypotheses: ['C-0010'], sensitivity: 'effective' }],
          },
          {
            observation: '0001-02',
            recordings: [],
            marked: [],
            elements: [{ name: 'b', reason: '', hypotheses: ['C-0011'], sensitivity: 'error' }],
          },
        ],
      },
      {
        claim: 'C-0101',
        pairs: 1,
        unmeasured: 0,
        warnings: [
          {
            observation: '0002-01',
            recordings: [],
            marked: [],
            elements: [{ name: 'a', reason: '', hypotheses: ['C-0010'] }],
          },
        ],
      },
    ];
    const got = prerequisitesOf(relevance);
    expect([...got.get('C-0010')!.sensitive]).toEqual(['C-0100']);
    expect([...got.get('C-0010')!.weak]).toEqual(['C-0101']);
    expect([...got.get('C-0011')!.sensitive]).toEqual([]);
    expect([...got.get('C-0011')!.weak]).toEqual(['C-0100']);
  });
});

describe('damageResiduals（2.4 節）', () => {
  const residual = (
    id: string,
    kind: string,
    value: number | number[],
    predicted: number | number[],
    tolerance: object,
    diff: number,
  ) =>
    ({
      observation: { id, kind, value, compare: { tolerance } },
      status: 'outside',
      predicted,
      diff,
    }) as unknown as Residual;

  it('uses rel diffs as they are, abs diffs over the measured value, and the worst element of a list', () => {
    const got = damageResiduals([
      residual('0001-01', 'total', 100, 110, { rel: 0.02 }, 0.1),
      residual('0001-02', 'hit', 1000, 1002, { abs: 1 }, 2),
      residual('0001-03', 'hit', [100, 200], [101, 210], { abs: 1 }, 10),
      residual('0001-04', 'timing', 100, 120, { abs: 3 }, 20),
    ]);
    expect(got.get('0001-01')).toBeCloseTo(0.1);
    expect(got.get('0001-02')).toBeCloseTo(0.002);
    expect(got.get('0001-03')).toBeCloseTo(0.05);
    expect(got.has('0001-04')).toBe(false);
  });
});

describe('priorityRows（4.1・4.2 節）', () => {
  const base = (over: Partial<PriorityInput>): PriorityInput => ({
    backlog: [],
    claims: [],
    overrides: {},
    config: CONFIG,
    prerequisites: new Map(),
    damage: new Map(),
    characters: CHARACTERS,
    today: '2026-12-07',
    ...over,
  });
  const tierOf = (rows: ReturnType<typeof priorityRows>, id: string) => rows.find((r) => r.id === id)?.tier;

  it('merges hypotheses a backlog item points to into its row', () => {
    const rows = priorityRows(
      base({
        backlog: [{ name: '2-1', section: '2', cells: { 課題: 'x', 次: 'C-0010 と C-0011' } }],
        claims: [claim('C-0010'), claim('C-0011', { state: '確定' }), claim('C-0012')],
      }),
    );
    expect(rows.map((r) => [r.id, r.claims])).toEqual([
      ['2-1', ['C-0010']],
      ['C-0012', ['C-0012']],
    ]);
  });

  it('grades by the strongest clue', () => {
    const many = (n: number) => new Set(Array.from({ length: n }, (_, i) => `C-09${String(i).padStart(2, '0')}`));
    const rows = priorityRows(
      base({
        claims: [
          claim('C-0001'), // 前提 3 → A
          claim('C-0002', { observations: ['0001-01'] }), // 残差 3% → B
          claim('C-0003', { observations: ['0001-02'] }), // 残差 1.5% と範囲（3 人以上）→ B
          claim('C-0004', { subject: { mechanism: 'gauge' } }), // 範囲だけ → C
          claim('C-0005'), // 静的な警告だけ → C
          claim('C-0006'), // 何も無い → D
          claim('C-0007', { observations: ['0001-03'] }), // 残差 0.1% → E
        ],
        prerequisites: new Map([
          ['C-0001', { sensitive: many(3), weak: new Set() }],
          ['C-0005', { sensitive: new Set(), weak: many(2) }],
        ]),
        damage: new Map([
          ['0001-01', 0.03],
          ['0001-02', 0.015],
          ['0001-03', 0.001],
        ]),
        characters: {
          ...CHARACTERS,
          definedPlaces: new Map([['C-0003', ['data/skills/1.json', 'data/skills/2.json', 'data/skills/3.json']]]),
        },
      }),
    );
    expect(
      ['C-0001', 'C-0002', 'C-0003', 'C-0004', 'C-0005', 'C-0006', 'C-0007'].map((id) => tierOf(rows, id)),
    ).toEqual(['A', 'B', 'B', 'C', 'C', 'D', 'E']);
    expect(rows.find((r) => r.id === 'C-0003')!.reason).toBe('影響: 残差 `0001-02` 1.5%、範囲で上げた（3 人）');
    expect(rows.find((r) => r.id === 'C-0006')!.reason).toBe('—');
  });

  it('counts dependsOn backwards, applies overrides, and keeps until only while it lasts', () => {
    const backlog: PriorityBacklogItem[] = [
      { name: 'a', section: '1.3', order: 1, cells: { 見たいこと: 'x' }, priority: { dependsOn: ['C-0001'] } },
      { name: 'b', section: '1.3', order: 2, cells: { 見たいこと: 'y' }, priority: { until: '2026-12-07' } },
      { name: 'c', section: '1.3', order: 3, cells: { 見たいこと: 'z' }, priority: { until: '2026-12-06' } },
      { name: 'd', section: '5', order: 1, text: '道具' },
    ];
    const rows = priorityRows(
      base({
        backlog,
        claims: [claim('C-0001'), claim('C-0002')],
        overrides: { 'C-0002': { tier: 'E', reason: 'r' } },
      }),
    );
    expect(tierOf(rows, 'C-0001')).toBe('B');
    expect(rows.find((r) => r.id === 'C-0002')).toMatchObject({ tier: 'E', reason: '上書き: r' });
    expect(rows.find((r) => r.id === 'b')!.until).toBe('2026-12-07');
    expect(rows.find((r) => r.id === 'c')!.until).toBeUndefined();
    expect(rows.some((r) => r.id === 'd')).toBe(false);
    expect(expiredUntilNotices(backlog, '2026-12-07')).toHaveLength(1);
  });
});

describe('sim の差（5 節・7.5 の 1）', () => {
  const input = (over: Partial<PriorityInput>): PriorityInput => ({
    backlog: [],
    claims: [],
    overrides: {},
    config: CONFIG,
    prerequisites: new Map(),
    damage: new Map(),
    characters: CHARACTERS,
    today: '2026-12-07',
    ...over,
  });
  const entry = (claim: string, ratio: number | null, unknown?: string) => ({
    claim,
    key: 'k',
    ratio,
    rid: ratio === null ? null : 1,
    ...(unknown === undefined ? {} : { unknown }),
  });

  it('uses the difference only as an upper bound unless alternative is minus', () => {
    const rows = priorityRows(
      input({
        claims: ['C-0001', 'C-0002', 'C-0003', 'C-0004', 'C-0005', 'C-0006'].map((id) => claim(id)),
        overrides: {
          'C-0003': { alternative: 'minus' },
          'C-0004': { alternative: 'minus' },
          'C-0006': { alternative: 'minus' },
        },
        impacts: new Map([
          ['C-0001', entry('C-0001', 0.004)],
          ['C-0002', entry('C-0002', 0.3)],
          ['C-0003', entry('C-0003', 0.03)],
          ['C-0004', entry('C-0004', 0.004)],
          ['C-0005', entry('C-0005', null, '代表の編成で効かない')],
          ['C-0006', entry('C-0006', null, '結果が古い')],
        ]),
      }),
    );
    const of = (id: string) => rows.find((r) => r.id === id)!;
    expect(of('C-0001')).toMatchObject({ tier: 'E', reason: '影響: sim の差の上限 0.40%（C-0001）（小さい）' });
    expect(of('C-0002')).toMatchObject({ tier: 'D', reason: '影響: sim の差の上限 30.0%（C-0002）（段は上げない）' });
    expect(of('C-0003')).toMatchObject({ tier: 'B', reason: '影響: sim の差 3.0%（C-0003）' });
    expect(of('C-0004').tier).toBe('E');
    expect(of('C-0005')).toMatchObject({ tier: 'D', reason: '影響: sim で測れない（代表の編成で効かない）' });
    // minus の行でも、使えなかった sim の理由を出す
    expect(of('C-0006')).toMatchObject({ tier: 'D', reason: '影響: sim で測れない（結果が古い）' });
  });

  it('needs every hypothesis of a row measured before calling it small', () => {
    const rows = priorityRows(
      input({
        backlog: [{ name: '2-1', section: '2', cells: { 課題: 'x', 次: 'C-0001 と C-0002' } }],
        claims: [claim('C-0001'), claim('C-0002')],
        impacts: new Map([
          ['C-0001', entry('C-0001', 0.004)],
          ['C-0002', entry('C-0002', null, '編成の条件を満たせない')],
        ]),
      }),
    );
    expect(rows[0]).toMatchObject({ tier: 'D', reason: '影響: sim で測れない（編成の条件を満たせない）' });
    // sim の対象でない仮説（機構など）が混ざる行も、上限にしない
    const mixed = priorityRows(
      input({
        backlog: [{ name: '2-1', section: '2', cells: { 課題: 'x', 次: 'C-0001 と C-0002' } }],
        claims: [claim('C-0001'), claim('C-0002')],
        impacts: new Map([['C-0001', entry('C-0001', 0.004)]]),
      }),
    );
    expect(mixed[0]).toMatchObject({ tier: 'D', reason: '影響: sim で測れない（sim の対象でない仮説がある）' });
  });

  it('checks alternative', () => {
    expect(validatePriority([], { 'C-0001': { alternative: 'plus' } }, [claim('C-0001')], CONFIG)).toEqual([
      'records/priority/claims.json の C-0001: alternative は minus（効果の有無が問いの行）だけ',
    ]);
  });
});

describe('renderPriority（4.5 節）', () => {
  it('puts timed rows first and groups the rest by tier', () => {
    const md = renderPriority(
      [
        { id: 'C-0001', kind: 'claim', title: 'a|b', claims: ['C-0001'], tier: 'B', reason: 'r', prerequisite: 1 },
        {
          id: 'x',
          kind: 'backlog',
          title: 't',
          claims: [],
          tier: 'D',
          reason: '—',
          until: '2026-12-24',
          prerequisite: 0,
        },
      ],
      [['0001-01', 0.023]],
    );
    expect(md).toContain(
      '## 期限のあるもの\n\n<!-- prettier-ignore -->\n| 行 | 段 | 終わりの日 | 理由 | まとめた仮説 | 題 |',
    );
    expect(md).toContain('| `x` | D | 2026-12-24 | — | — | t |');
    expect(md).toContain('## B: 中くらいと分かっている（1 行）');
    expect(md).toContain('| C-0001 | r | — | a\\|b |');
    expect(md).toContain('## D: 手がかりが無い（0 行）');
    expect(md).toContain('| `0001-01` | 2.3% |');
  });

  it('lists damage residuals linked to nothing', () => {
    const got = unlinkedDamageResiduals(
      new Map([
        ['0001-01', 0.1],
        ['0001-02', 0.1],
        ['0001-03', 0.1],
      ]),
      [{ name: 'a', section: '3', order: 1, cells: { 観測値: '`0001-01`' } }],
      [claim('C-0001', { observations: ['0001-02'] })],
    );
    expect(got).toEqual([['0001-03', 0.1]]);
  });
});

describe('validatePriority（3.1・3.2 節）', () => {
  const claims = [claim('C-0001'), claim('C-0002', { state: '確定' })];
  const config = { impact: { A: 0.05, B: 0.02, C: 0.01 }, prerequisite: { A: 3, B: 1 }, rangeCharacters: 5 };

  it('passes the valid forms', () => {
    const backlog: PriorityBacklogItem[] = [
      {
        name: 'a',
        section: '2',
        priority: { tier: 'E', reason: 'r', dependsOn: ['C-0001', 'b'], until: '2026-12-24' },
      },
      { name: 'b', section: '2' },
    ];
    expect(validatePriority(backlog, { 'C-0001': { dependsOn: ['b'] } }, claims, config)).toEqual([]);
  });

  it('stops wrong fields, targets, cycles and config', () => {
    const backlog = [
      { name: 'a', section: '2', priority: { tier: 'G', until: '12/24', extra: 1 } },
      { name: 'b', section: '2', priority: {} },
      { name: 'c', section: '2', priority: { dependsOn: ['c', 'C-0002', 'z', 'closed'] } },
      { name: 'closed', section: '8.2' },
      { name: 'd', section: '2', priority: { dependsOn: ['e'] } },
      { name: 'e', section: '2', priority: { dependsOn: ['d'] } },
    ] as unknown as PriorityBacklogItem[];
    const errors = validatePriority(
      backlog,
      { 'C-0002': { tier: 'A', reason: 'r' }, 'C-0001': { until: '2026-12-24' } },
      claims,
      {
        impact: { A: 0.01, B: 0.02, C: 0.01 },
        prerequisite: { A: 3, B: 1 },
        rangeCharacters: 5,
      },
    );
    expect(errors).toEqual([
      'records/backlog/a.json の priority: 知らない欄 extra（tier・reason・dependsOn・until・alternative）',
      'records/backlog/a.json の priority: tier は A・B・C・D・E・F のどれか',
      'records/backlog/a.json の priority: tier を書いたら reason（理由）も書く',
      'records/backlog/a.json の priority: until は YYYY-MM-DD の日付',
      'records/backlog/b.json の priority: 欄が 1 つも無い（空の {} は書かない）',
      'records/backlog/c.json の priority: dependsOn の c は自分自身',
      'records/backlog/c.json の priority: dependsOn の C-0002 は確定の結論（仮説でなくなった）。消す',
      'records/backlog/c.json の priority: dependsOn の z は無い課題',
      'records/backlog/c.json の priority: dependsOn の closed は閉じた課題（消す）',
      'records/priority/claims.json: C-0002 は確定の結論（仮説でなくなった）。行を消す',
      'records/priority/claims.json の C-0001: 知らない欄 until（tier・reason・dependsOn・alternative）',
      'priority の dependsOn が循環している: c → c',
      'priority の dependsOn が循環している: d → e → d',
      'records/priority/config.json: impact は A ≥ B ≥ C の比（0 より大きい数）',
    ]);
  });
});

describe('todayInJapan（4.4 節）', () => {
  it('is the date in UTC+9', () => {
    expect(todayInJapan(new Date('2026-12-06T15:00:00Z'))).toBe('2026-12-07');
    expect(todayInJapan(new Date('2026-12-06T14:59:59Z'))).toBe('2026-12-06');
  });
});

describe('見直しで足した検査', () => {
  const claims = [claim('C-0001'), claim('C-0002')];
  const config = { impact: { A: 0.05, B: 0.02, C: 0.01 }, prerequisite: { A: 3, B: 1 }, rangeCharacters: 5 };

  it('reads a name after the ・ separator', () => {
    expect([...charactersInText('レイヴン・クラウン', CHARACTERS.characters)].sort()).toEqual([4, 6]);
  });

  it('reports null fields instead of throwing', () => {
    const backlog = [{ name: 'a', section: '2', priority: null }] as unknown as PriorityBacklogItem[];
    expect(validatePriority(backlog, { 'C-0001': null }, claims, config)).toEqual([
      'records/backlog/a.json の priority: 欄の組（オブジェクト）にする',
      'records/priority/claims.json の C-0001: 欄の組（オブジェクト）にする',
    ]);
  });

  it('stops a tier override in the claims table for a hypothesis merged into a backlog row', () => {
    const backlog: PriorityBacklogItem[] = [{ name: '2-1', section: '2', cells: { 課題: 'C-0001 のこと' } }];
    expect(
      validatePriority(
        backlog,
        { 'C-0001': { tier: 'A', reason: 'r' }, 'C-0002': { dependsOn: ['2-1'] } },
        claims,
        config,
      ),
    ).toEqual([
      'records/priority/claims.json の C-0001: 課題 2-1 の行にまとまるので、段の上書きと alternative は records/backlog/2-1.json の priority に書く',
    ]);
  });

  it('stops dates that are not on the calendar and zero thresholds', () => {
    const backlog: PriorityBacklogItem[] = [{ name: 'a', section: '2', priority: { until: '2026-02-30' } }];
    expect(validatePriority(backlog, {}, claims, { ...config, prerequisite: { A: 3, B: 0 } })).toEqual([
      'records/backlog/a.json の priority: until は YYYY-MM-DD の日付',
      'records/priority/config.json: prerequisite は A ≥ B の件数（1 以上の整数）',
    ]);
  });

  it('does not report the until of a closed item', () => {
    const backlog: PriorityBacklogItem[] = [
      { name: 'a', section: '8.2', order: 1, text: 't', priority: { until: '2026-01-01' } },
    ];
    expect(expiredUntilNotices(backlog, '2026-12-07')).toEqual([]);
  });
});
