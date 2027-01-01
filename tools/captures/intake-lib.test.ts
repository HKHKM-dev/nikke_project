import { parseArgs } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  batchNamesAndNotes,
  childArgs,
  INTAKE_OPTIONS,
  isRecordingName,
  moveSameVersion,
  nextRecordingIds,
  parseControlledArg,
  parseOnOff,
  parseRidArg,
  parseTreasureArg,
  perRecording,
  reservedLabel,
  sequentialRecordingIds,
  UPLOAD_POLL_LIMIT,
  UPLOAD_POLL_MS,
  waitFinished,
} from './intake-lib.ts';

describe('番号の割り当て', () => {
  it('takes the numbers after the largest used one, comparing old 3-digit numbers as numbers', () => {
    expect(nextRecordingIds(3, ['0640', '0702', '700', 'L-AN'])).toEqual(['0703', '0704', '0705']);
    // ブランチの歴史に残る 3 桁の番号のほうが大きくても、数として比べる
    expect(nextRecordingIds(1, ['0099', '120'])).toEqual(['0121']);
    expect(nextRecordingIds(2, [])).toEqual(['0001', '0002']);
    expect(() => nextRecordingIds(2, ['9999'])).toThrow(/9999 を超える/);
  });

  it('numbers from --id in order and refuses a bad --id or going past 9999', () => {
    expect(sequentialRecordingIds('0640', 3)).toEqual(['0640', '0641', '0642']);
    expect(() => sequentialRecordingIds('640', 1)).toThrow(/4 桁の数字/);
    expect(() => sequentialRecordingIds('0000', 1)).toThrow(/4 桁の数字/);
    expect(sequentialRecordingIds('9998', 2)).toEqual(['9998', '9999']);
    expect(() => sequentialRecordingIds('9998', 3)).toThrow('録画の番号が 9999 を超える（9998 から 3 本）');
  });

  it('labels the reserved numbers', () => {
    expect(reservedLabel(['0640'])).toBe('録画 0640');
    expect(reservedLabel(['0640', '0641', '0642'])).toBe('録画 0640〜0642');
  });
});

describe('まとめて取り込むときの識別子と注記', () => {
  it('splits --name to one per source and spreads --note', () => {
    expect(batchNamesAndNotes(2, 'helm-s1, helm-s2', [])).toEqual({
      names: ['helm-s1', 'helm-s2'],
      notes: [undefined, undefined],
    });
    expect(batchNamesAndNotes(2, 'a,b', ['同じ'])).toEqual({ names: ['a', 'b'], notes: ['同じ', '同じ'] });
    expect(batchNamesAndNotes(2, 'a,b', ['1 本目', '2 本目'])).toEqual({
      names: ['a', 'b'],
      notes: ['1 本目', '2 本目'],
    });
  });

  it('refuses counts that do not match the sources', () => {
    expect(() => batchNamesAndNotes(3, 'a,b', [])).toThrow(
      '--name は元ファイルと同じ数（3）を , で並べる（2 個あった）',
    );
    expect(() => batchNamesAndNotes(3, 'a,b,c', ['x', 'y'])).toThrow(
      '--note は 1 つか、元ファイルと同じ数（3）を繰り返す（2 個あった）',
    );
  });
});

describe('録画ごとの値（--rid・--controlled・--treasure）', () => {
  it('splits by ; per recording, or gives every recording the same value', () => {
    expect(perRecording('--rid', '271,-,870;300', 2)).toEqual(['271,-,870', '300']);
    expect(perRecording('--rid', '271,-,870', 2)).toEqual(['271,-,870', '271,-,870']);
    expect(perRecording('--treasure', '2:3; ', 2)).toEqual(['2:3', undefined]);
    expect(perRecording('--controlled', undefined, 2)).toEqual([undefined, undefined]);
  });

  it('refuses a count that does not match the sources', () => {
    expect(() => perRecording('--rid', '1;2;3', 2)).toThrow(
      '--rid を ; で区切るときは元ファイルと同じ数（2）を並べる（3 個あった）',
    );
  });
});

describe('子のプロセスへ渡す引数', () => {
  /** 子が読むのと同じ形で読み直す */
  const reparse = (args: string[]) => parseArgs({ args, allowPositionals: true, options: INTAKE_OPTIONS });

  it('passes values starting with - to the child as values, not as option names', () => {
    const args = childArgs({
      src: 'C:/videos/a.mp4',
      id: '0640',
      name: 'helm-s1',
      note: '-1 段目の注記',
      shared: [
        ['--rid', '-,-,300'],
        ['--date', undefined],
        ['--build-snapshot', '-'],
      ],
      flags: ['--copy'],
    });
    const { values, positionals } = reparse(args);
    expect(positionals).toEqual(['C:/videos/a.mp4']);
    expect(values).toMatchObject({
      child: true,
      id: '0640',
      name: 'helm-s1',
      note: ['-1 段目の注記'],
      rid: '-,-,300',
      'build-snapshot': '-',
      copy: true,
    });
    // 値の無いキーは渡さない（子では既定値になる）
    expect(values.date).toBeUndefined();
    expect(args.some((a) => a.startsWith('--date'))).toBe(false);
  });

  it('keeps a source path starting with - as the source', () => {
    const args = childArgs({ src: '-take2.mp4', id: '0641', name: 'a', note: undefined, shared: [], flags: [] });
    const { values, positionals } = reparse(args);
    expect(positionals).toEqual(['-take2.mp4']);
    expect(values.note).toEqual([]);
  });
});

describe('引数の検査', () => {
  it('accepts only names under the naming rule', () => {
    expect(isRecordingName('scarlet-bs_solo+1')).toBe(true);
    expect(isRecordingName('0abc')).toBe(true);
    for (const bad of ['Helm', '-helm', '_helm', 'helm s1', 'ヘルム', ''])
      expect(isRecordingName(bad), bad).toBe(false);
  });

  it('reads on and off', () => {
    expect(parseOnOff(undefined, '--auto-fire')).toBeNull();
    expect(parseOnOff('on', '--auto-fire')).toBe(true);
    expect(parseOnOff('off', '--auto-fire')).toBe(false);
    expect(() => parseOnOff('yes', '--auto-fire')).toThrow('--auto-fire は on か off');
  });

  it('reads --treasure as slot to phase for slots whose character has a treasure', () => {
    const rids = [271, 870, 10];
    const hasTreasure = (rid: number) => rid !== 10;
    expect(parseTreasureArg(undefined, rids, hasTreasure)).toEqual(new Map());
    expect(parseTreasureArg('1:3, 2:0', rids, hasTreasure)).toEqual(
      new Map([
        [1, 3],
        [2, 0],
      ]),
    );
    expect(() => parseTreasureArg('1:4', rids, hasTreasure)).toThrow(/<枠>:<段階/);
    expect(() => parseTreasureArg('1', rids, hasTreasure)).toThrow(/<枠>:<段階/);
    expect(() => parseTreasureArg('4:1', rids, hasTreasure)).toThrow('--treasure の枠 4 が --rid に無い');
    expect(() => parseTreasureArg('0:1', rids, hasTreasure)).toThrow('--treasure の枠 0 が --rid に無い');
    expect(() => parseTreasureArg('3:1', rids, hasTreasure)).toThrow(
      '--treasure の枠 3（rid 10）のキャラは宝物を持たない',
    );
    // 空枠は --rid に無い枠として止める
    const gapped = [271, null, 870];
    expect(parseTreasureArg('3:2', gapped, hasTreasure)).toEqual(new Map([[3, 2]]));
    expect(() => parseTreasureArg('2:1', gapped, hasTreasure)).toThrow('--treasure の枠 2 が --rid に無い');
  });
});

describe('--rid と --controlled（空枠は -）', () => {
  it('reads rids in slot order with - for an empty slot', () => {
    expect(parseRidArg(undefined)).toEqual([]);
    expect(parseRidArg('271, 870')).toEqual([271, 870]);
    expect(parseRidArg('271,-,870')).toEqual([271, null, 870]);
    expect(parseRidArg('-,272')).toEqual([null, 272]);
  });

  it('rejects non-rids, more than 5 slots and a trailing empty slot', () => {
    expect(() => parseRidArg('271,abc')).toThrow('--rid は rid（正の整数）か空枠の - を , で並べる（abc）');
    expect(() => parseRidArg('271,,870')).toThrow(/--rid は rid/);
    expect(() => parseRidArg('0')).toThrow(/--rid は rid/);
    expect(() => parseRidArg('1,2,3,4,5,6')).toThrow('--rid は 5 枠まで（6 枠）');
    expect(() => parseRidArg('271,-')).toThrow('--rid の最後の枠が空枠');
  });

  it('takes the controlled slot only on a filled slot', () => {
    const gapped = [271, null, 870];
    expect(parseControlledArg(undefined, gapped)).toBeNull();
    expect(parseControlledArg('3', gapped)).toBe(3);
    expect(parseControlledArg('2', [])).toBe(2);
    for (const bad of ['2', '4', '0', 'x'])
      expect(() => parseControlledArg(bad, gapped)).toThrow(`--controlled の枠 ${bad} が --rid の埋まった枠でない`);
  });
});

describe('drive: の取り込み元が撮影を終えた版になるまで待つか', () => {
  /** version の列（Drive のいまの版。Error なら読めない）で waitFinished を回す。終えた版は full だけ。sleep は待たずに数える */
  const run = async (versions: (string | Error)[]) => {
    let at = 0;
    const now = () => versions[Math.min(at, versions.length - 1)]!;
    const fetched: string[] = [];
    let slept = 0;
    const read = async () => {
      const v = now();
      if (v instanceof Error) throw v;
      return v;
    };
    const result = await waitFinished(
      async () => {
        const version = await read();
        fetched.push(version);
        return { version, finished: version === 'full' };
      },
      read,
      {
        sleep: async (ms) => {
          expect(ms).toBe(UPLOAD_POLL_MS);
          slept++;
          at++;
        },
        retryable: (e) => e instanceof TypeError,
        log: () => undefined,
      },
    );
    return { result, fetched, slept };
  };

  it('takes a finished recording at once', async () => {
    expect(await run(['full'])).toEqual({ result: { version: 'full', finished: true }, fetched: ['full'], slept: 0 });
  });

  it('keeps waiting while the partial version stays, and fetches again only when the version changes', async () => {
    const { result, fetched, slept } = await run(['part1', 'part1', 'part1', 'part2', 'part2', 'full']);
    expect(result).toEqual({ version: 'full', finished: true });
    expect(fetched).toEqual(['part1', 'part2', 'full']);
    expect(slept).toBe(5);
  });

  it('gives null at the limit when the finished version never comes', async () => {
    expect(await run(['part1'])).toEqual({ result: null, fetched: ['part1'], slept: UPLOAD_POLL_LIMIT });
  });

  it('counts a network failure as one poll and throws other failures', async () => {
    const offline = new TypeError('fetch failed');
    expect((await run(['part1', offline, 'full'])).result).toEqual({ version: 'full', finished: true });
    expect(await run(['part1', offline])).toEqual({ result: null, fetched: ['part1'], slept: UPLOAD_POLL_LIMIT });
    const denied = new Error('denied');
    await expect(run(['part1', denied])).rejects.toBe(denied);
  });
});

describe('移す前後で Drive の版が替わっていないか', () => {
  const run = async (before: string, after: string) => {
    let moves = 0;
    const r = await moveSameVersion(
      'a',
      async () => before,
      async () => {
        moves++;
        return 'move';
      },
      async () => after,
    );
    return { ...r, moves };
  };

  it('moves when the version is the same before and after', async () => {
    expect(await run('a', 'a')).toEqual({ moved: 'move', other: null, moves: 1 });
  });

  it('does not move when the version changed before the move', async () => {
    expect(await run('b', 'b')).toEqual({ moved: null, other: 'b', moves: 0 });
  });

  it('reports a version that changed after the move', async () => {
    expect(await run('a', 'b')).toEqual({ moved: 'move', other: 'b', moves: 1 });
  });
});
