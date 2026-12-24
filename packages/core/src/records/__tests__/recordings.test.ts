// Stage 19-A: 録画の台帳の検証と、台帳の表の組み立て。
// Stage 20-A: 件数や ID の一覧は直書きしない。Stage 20-C: 録画は records/recordings/ に 1 本 1 ファイル、
// 表は plan/captures/recordings.md に丸ごと生成する（plan/design-stage20.md 3.5・3.6 節）。
import { docText } from '../split.ts';
import { describe, expect, it } from 'vitest';
import {
  knownRids as loadKnownRids,
  loadRecordingsFile,
  loadRecordsData,
  misplacedRecordings,
} from '../../../scripts/records-data.ts';
import {
  isLegacy,
  renderRecordingsDoc,
  replaceGeneratedSection,
  sortRecordings,
  validateRecordings,
  type ProjectRecording,
  type RecordingBuild,
  type RecordingEntry,
} from '../recordings.ts';

const file = loadRecordingsFile();
const knownRids = loadKnownRids();
const { characters } = loadRecordsData(file);
const first = file.recordings[0] as ProjectRecording;
const numbered = (id: string): ProjectRecording => ({
  ...first,
  id,
  file: first.file.replace(/^(\d{8})-\d+_/, `$1-${id}_`),
});

describe('records/recordings', () => {
  it('passes validation and each file holds the recording of its name', () => {
    expect(misplacedRecordings()).toEqual([]);
    expect(validateRecordings(file, knownRids)).toEqual([]);
  });

  it('allows gaps but not other than 4 digits nor duplicates (Stage 20-A・plan/design-recording-id-4digit.md)', () => {
    expect(validateRecordings({ recordings: [first, numbered('0003'), numbered('9999')] }, knownRids)).toEqual([]);
    expect(validateRecordings({ recordings: [numbered('123')] }, knownRids)).toContainEqual(
      '123: id は 4 桁の数字（0001〜9999）',
    );
    expect(validateRecordings({ recordings: [numbered('10000')] }, knownRids)).toContainEqual(
      '10000: id は 4 桁の数字（0001〜9999）',
    );
    expect(validateRecordings({ recordings: [first, numbered('0001')] }, knownRids)).toContainEqual(
      '0001: id が重複している',
    );
  });

  it('sorts the project recordings by number and then the legacy ones by id (Stage 20-C)', () => {
    const legacy = file.recordings.filter(isLegacy);
    const shuffled: RecordingEntry[] = [numbered('1000'), ...[...legacy].reverse(), numbered('0003'), first];
    expect(sortRecordings(shuffled).map((e) => e.id)).toEqual([
      first.id,
      '0003',
      '1000',
      ...legacy.map((e) => e.id).sort((a, b) => a.localeCompare(b)),
    ]);
  });

  it('reports broken entries', () => {
    const errors = validateRecordings(
      {
        recordings: [
          { ...(file.recordings[1] as RecordingEntry) },
          {
            ...first,
            team: [
              { slot: 3, rid: 20, name: 'デルタ', controlled: true },
              { slot: 1, rid: 999999, name: '?', controlled: true },
            ],
          },
        ],
      },
      knownRids,
    );
    expect(errors.filter((e) => e.startsWith('0002:'))).toEqual([]);
    expect(errors).toContainEqual('0001: 枠は 1〜5 の整数で、小さい順に並べる（2 番目が 1）');
    expect(errors).toContainEqual('0001: rid 999999 のキャラのデータが無い');
    expect(errors).toContainEqual('0001: 操作した枠が 2 つ以上ある');
  });

  it('accepts a build unless fixed-spec ON and checks its shape (Stage 13 の残り)', () => {
    const member = { slot: 1, rid: 290, name: 'マナ', controlled: true };
    const off = {
      ...first,
      fixedSpec: false,
      team: [{ ...member, build: { attack: 400000, skillLevels: { skill1: 7 } } }],
    };
    expect(validateRecordings({ recordings: [off] }, knownRids)).toEqual([]);
    // fixedSpec が true でなければ通す（buildSnapshot と同じ。plan/design-build-snapshot.md 15 節）
    expect(validateRecordings({ recordings: [{ ...off, fixedSpec: null }] }, knownRids)).toEqual([]);
    const errors = validateRecordings(
      {
        recordings: [
          { ...first, fixedSpec: true, team: [{ ...member, build: { attack: 400000 } }] },
          {
            ...first,
            id: '0002',
            fixedSpec: false,
            // 型の外の値（JSON から読んだ壊れた育成）
            team: [{ ...member, build: { attack: 0.5, skillLevels: { skill3: 1 } } as unknown as RecordingBuild }],
          },
        ],
      },
      knownRids,
    );
    expect(errors).toContainEqual('0001: 育成（build）はスペック固定 OFF の録画にだけ書く');
    expect(errors).toContainEqual('0002 枠 1: build.attack は正の整数');
    expect(errors).toContainEqual('0002 枠 1: build.skillLevels の skill3 はスロットでない');
  });

  it('checks only the shape of buildSnapshot and accepts it unless fixed-spec ON (plan/design-build-snapshot.md 6 節)', () => {
    const at = (fixedSpec: boolean | null, buildSnapshot: string) => ({ ...first, fixedSpec, buildSnapshot });
    // 実体（private/builds/）の有無は見ない
    for (const ok of [at(false, '2026-10-24'), at(null, '2099-01-01-2')])
      expect(validateRecordings({ recordings: [ok] }, knownRids)).toEqual([]);
    expect(validateRecordings({ recordings: [at(true, '2026-10-24')] }, knownRids)).toEqual([
      `${first.id}: buildSnapshot はスペック固定 OFF の録画にだけ書く`,
    ]);
    for (const bad of ['2026-10-24-', '20261024', '2026-10-24.json', 'latest'])
      expect(validateRecordings({ recordings: [at(false, bad)] }, knownRids)).toEqual([
        `${first.id}: buildSnapshot は YYYY-MM-DD か YYYY-MM-DD-<枝番>: ${bad}`,
      ]);
    expect(docText(renderRecordingsDoc({ recordings: [at(false, '2026-10-24-2')] }, characters))).toContain(
      '| OFF（育成 2026-10-24-2） |',
    );
  });

  it('lets a slot override the recording buildSnapshot (plan/design-build-snapshot.md 17 節)', () => {
    const at = (member: string, recording?: string, fixedSpec = false) => ({
      ...first,
      fixedSpec,
      ...(recording === undefined ? {} : { buildSnapshot: recording }),
      team: [{ slot: 1, rid: 290, name: 'マナ', controlled: true, buildSnapshot: member }],
    });
    const errorsOf = (entry: ReturnType<typeof at>) => validateRecordings({ recordings: [entry] }, knownRids);
    const ok = at('2026-12-15-2', '2026-12-15');
    expect(errorsOf(ok)).toEqual([]);
    expect(docText(renderRecordingsDoc({ recordings: [ok] }, characters))).toMatch(
      /マナ（290、[^|]*、育成 2026-12-15-2）.*\| OFF（育成 2026-12-15） \|/,
    );
    const slot = `${first.id} 枠 1`;
    expect(errorsOf(at('latest', '2026-12-15'))).toEqual([
      `${slot}: buildSnapshot は YYYY-MM-DD か YYYY-MM-DD-<枝番>: latest`,
    ]);
    expect(errorsOf(at('2026-12-15-2', '2026-12-15', true))).toContain(
      `${slot}: buildSnapshot はスペック固定 OFF の録画にだけ書く`,
    );
    expect(errorsOf(at('2026-12-15'))).toEqual([expect.stringContaining('録画の側が無い')]);
    expect(errorsOf(at('2026-12-15', '2026-12-15'))).toEqual([expect.stringContaining('と同じ（書かない）')]);
  });

  it('checks the shape of the Drive backup record (plan/design-workflow-simplification.md 2 節)', () => {
    const placed = {
      ...first,
      backup: { at: '2026-10-25T00:31+09:00', via: 'cloud-move', matched: 'sha256' } as const,
    };
    expect(validateRecordings({ recordings: [placed] }, knownRids)).toEqual([]);
    // 型の外の値（JSON から読んだ壊れた記録）
    const broken = {
      ...first,
      backup: { at: '2026-10-25 00:31', via: 'rclone', matched: 'crc' },
    } as unknown as ProjectRecording;
    expect(validateRecordings({ recordings: [broken] }, knownRids)).toEqual([
      `${first.id}: backup.at は日本の時刻（YYYY-MM-DDTHH:MM+09:00）`,
      `${first.id}: backup.via が語彙に無い: rclone`,
      `${first.id}: backup.matched は sha256 か md5: crc`,
    ]);
  });
});

describe('plan/captures/recordings.md', () => {
  it('replaces only the marked section', () => {
    const doc = 'a\n<!-- records:legacy:start -->\nold\n<!-- records:legacy:end -->\nb';
    expect(replaceGeneratedSection(doc, 'legacy', '| x |')).toBe(
      'a\n<!-- records:legacy:start -->\n\n| x |\n\n<!-- records:legacy:end -->\nb',
    );
  });
});
