// 受け口の本体（gateway/Code.gs）を、偽の Drive と偽の鍵で動かす。書く操作が、確かめから書き終わりまで鍵の中で行われることを留める。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { beforeEach, describe, expect, it } from 'vitest';

const code = readFileSync(join(import.meta.dirname, 'gateway', 'Code.gs'), 'utf8');
const md5 = (text: string) => createHash('md5').update(text).digest('hex');

let held = false;
let releases = 0;
/** tryLock が返す値と、受けた待ちの長さ */
let free = true;
let waited: number[] = [];
/** 鍵を待っている間に、先に鍵を持っていたほかのセッションがすること（1 回だけ） */
let meanwhile: (() => void) | null = null;
/** 鍵の外で Drive に触った操作 */
let outside: string[] = [];
let failCreate = false;
let failMove = false;

const touch = (what: string) => {
  if (!held) outside.push(what);
};
const iterator = <T>(items: T[]) => {
  let i = 0;
  return { hasNext: () => i < items.length, next: () => items[i++]! };
};

class File {
  trashed = false;
  parent: Folder;
  name: string;
  text: string;
  constructor(parent: Folder, name: string, text: string) {
    this.parent = parent;
    this.name = name;
    this.text = text;
  }
  getName = () => this.name;
  getSize = () => Buffer.byteLength(this.text);
  getLastUpdated = () => new Date(0);
  isTrashed = () => this.trashed;
  getBlob() {
    touch('getBlob');
    return { getBytes: () => [...Buffer.from(this.text)] };
  }
  setTrashed(on: boolean) {
    touch('setTrashed');
    this.trashed = on;
  }
  setName(name: string) {
    touch('setName');
    this.name = name;
  }
  moveTo(to: Folder) {
    touch('moveTo');
    if (failMove) throw new Error('移せない');
    this.parent.files = this.parent.files.filter((f) => f !== this);
    to.files.push(this);
    this.parent = to;
  }
  makeCopy(name: string, to: Folder) {
    touch('makeCopy');
    to.files.push(new File(to, name, this.text));
  }
}

class Folder {
  files: File[] = [];
  folders: Folder[] = [];
  name: string;
  constructor(name: string) {
    this.name = name;
  }
  getName = () => this.name;
  isTrashed = () => false;
  getFiles = () => iterator(this.files.filter((f) => !f.trashed));
  getFolders = () => iterator(this.folders);
  getFilesByName(name: string) {
    touch('getFilesByName');
    return iterator(this.files.filter((f) => f.name === name));
  }
  getFoldersByName(name: string) {
    touch('getFoldersByName');
    return iterator(this.folders.filter((f) => f.name === name));
  }
  createFolder(name: string) {
    touch('createFolder');
    const f = new Folder(name);
    this.folders.push(f);
    return f;
  }
  createFile(blob: { name: string; bytes: number[] }) {
    touch('createFile');
    if (failCreate) throw new Error('Drive の失敗');
    this.files.push(new File(this, blob.name, Buffer.from(blob.bytes).toString()));
  }
}

let roots: Record<string, Folder>;
/** ごみ箱に無いファイル（パス = 中身） */
const live = (folder: Folder, rel = ''): string[] => [
  ...folder.files.filter((f) => !f.trashed).map((f) => `${rel}${f.name} = ${f.text}`),
  ...folder.folders.flatMap((d) => live(d, `${rel}${d.name}/`)),
];

const gs = runInNewContext(`${code}\n({ doPost })`, {
  PropertiesService: {
    getScriptProperties: () => ({ getProperty: (k: string) => (k === 'KEY' ? 'k' : k.replace('ROOT_', '')) }),
  },
  DriveApp: { getFolderById: (id: string) => roots[id] },
  LockService: {
    getScriptLock: () => ({
      tryLock(ms: number) {
        waited.push(ms);
        const other = meanwhile;
        meanwhile = null;
        other?.();
        if (free) held = true;
        return free;
      },
      releaseLock() {
        held = false;
        releases++;
      },
    }),
  },
  Utilities: {
    DigestAlgorithm: { MD5: 'md5' },
    // Apps Script のバイトは符号つき
    computeDigest: (_: string, bytes: number[]) => [
      ...new Int8Array(createHash('md5').update(Buffer.from(bytes)).digest()),
    ],
    base64Decode: (s: string) => [...Buffer.from(s, 'base64')],
    base64Encode: (b: number[]) => Buffer.from(b).toString('base64'),
    newBlob: (bytes: number[], _type: string, name: string) => ({
      bytes,
      name,
      setName(n: string) {
        this.name = n;
        return this;
      },
    }),
  },
  ContentService: {
    MimeType: { JSON: 'json' },
    createTextOutput: (text: string) => ({ setMimeType: () => text }),
  },
}) as { doPost: (e: unknown) => string };

const call = (body: Record<string, unknown>) =>
  JSON.parse(gs.doPost({ postData: { contents: JSON.stringify({ key: 'k', ...body }) } })) as Record<string, unknown>;
const put = (path: string, text: string, baseMd5: string | null) =>
  call({ op: 'put', root: 'sync', path, content: Buffer.from(text).toString('base64'), baseMd5 });

beforeEach(() => {
  held = false;
  releases = 0;
  free = true;
  waited = [];
  meanwhile = null;
  failCreate = false;
  failMove = false;
  roots = { SYNC: new Folder('sync'), CAPTURES: new Folder('captures'), RECORD: new Folder('record') };
  roots['SYNC']!.files.push(new File(roots['SYNC']!, 'a.md', 'v1'));
  roots['RECORD']!.files.push(new File(roots['RECORD']!, 'r.mp4', 'rec'));
  outside = [];
});

const trashA = { op: 'trash', root: 'sync', path: 'a.md', baseMd5: md5('v1') };
const moveR = { op: 'move', root: 'record', from: 'r.mp4', toRoot: 'captures', to: 'range/x.mp4' };

describe('drive/gateway/Code.gs の鍵', () => {
  it('put・trash・move は、確かめも書き込みも鍵の中で行い、終わりに放す', () => {
    expect(put('a.md', 'v2', md5('v1'))).toEqual({ ok: true, md5: md5('v2'), path: 'a.md' });
    expect(put('a.md', 'v3', md5('v1'))).toMatchObject({ conflict: true, path: 'a.conflict-cloud.md' });
    expect(call({ ...trashA, baseMd5: md5('v2') })).toEqual({ ok: true });
    expect(call(moveR)).toEqual({ ok: true, how: 'move' });
    expect(live(roots['SYNC']!)).toEqual(['a.conflict-cloud.md = v3']);
    expect(live(roots['CAPTURES']!)).toEqual(['range/x.mp4 = rec']);
    expect(outside).toEqual([]);
    expect(releases).toBe(4);
    expect(held).toBe(false);
  });

  it('move がコピーで代えるときも、元をごみ箱へ移すまで鍵の中', () => {
    failMove = true;
    expect(call(moveR)).toMatchObject({ ok: true, how: 'copy' });
    expect(live(roots['RECORD']!)).toEqual([]);
    expect(outside).toEqual([]);
    expect(releases).toBe(1);
  });

  it('鍵を待つ間にほかのセッションが同じファイルを書いたら、上書きせず別名で置く', () => {
    meanwhile = () => void put('a.md', 'other', md5('v1'));
    expect(put('a.md', 'mine', md5('v1'))).toMatchObject({ ok: true, conflict: true });
    expect(live(roots['SYNC']!).sort()).toEqual(['a.conflict-cloud.md = mine', 'a.md = other']);
  });

  it('鍵を待つ間にほかのセッションが同じ新しいフォルダを作ったら、重ねて作らない', () => {
    meanwhile = () => void put('new/b.md', 'b', null);
    put('new/c.md', 'c', null);
    expect(roots['SYNC']!.folders.map((f) => f.name)).toEqual(['new']);
    expect(live(roots['SYNC']!)).toEqual(['a.md = v1', 'new/b.md = b', 'new/c.md = c']);
  });

  it('途中で失敗しても鍵を放す', () => {
    failCreate = true;
    expect(put('a.md', 'v2', md5('v1'))).toEqual({ ok: false, error: 'Drive の失敗' });
    expect(releases).toBe(1);
    expect(held).toBe(false);
    expect(live(roots['SYNC']!)).toEqual(['a.md = v1']);
  });

  it('鍵を取れなければ、Drive に触らずに断る', () => {
    free = false;
    for (const r of [put('new/a.md', 'v2', null), call(trashA), call(moveR)])
      expect(r).toEqual({ ok: false, error: 'ほかの書き込みが終わらないので、書かなかった' });
    expect(outside).toEqual([]);
    expect(live(roots['SYNC']!)).toEqual(['a.md = v1']);
    expect(roots['SYNC']!.folders).toEqual([]);
    expect(live(roots['RECORD']!)).toEqual(['r.mp4 = rec']);
  });

  it('待つのは 30 秒まで。呼ぶ側の打ち切りが近ければ、その 15 秒前までにする', () => {
    for (const timeoutMs of [undefined, 120_000, 45_000, 20_000, 5_000]) call({ ...trashA, timeoutMs });
    expect(waited).toEqual([30_000, 30_000, 30_000, 5_000, 0]);
  });

  it('snapshot・get と、合言葉の違う要求は、鍵を取らない', () => {
    expect(call({ op: 'snapshot', root: 'sync', prefix: '' })).toMatchObject({ ok: true });
    expect(call({ op: 'get', root: 'sync', path: 'a.md' })).toMatchObject({ ok: true, md5: md5('v1') });
    expect(call({ ...trashA, key: 'x' })).toEqual({ ok: false, error: '合言葉が違う' });
    expect(waited).toEqual([]);
  });
});
