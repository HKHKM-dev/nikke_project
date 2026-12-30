// 画面全体で 1 つに持つ読み込みの表（useCharacterCache・useSkillDefinitions）: 読み終えたものと読んでいる途中のものを鍵ごとに持ち、
// 同じ鍵を 2 回読まない。失敗したものは持たず、次に要るときに読み直す
export class SharedLoads<T> {
  readonly #loaded = new Map<string, T>();
  readonly #pending = new Map<string, Promise<T>>();
  readonly #listeners = new Set<() => void>();

  /** 何かを読み終えるたびに知らせる。返す関数でやめる */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /** 読み終えたもの（無ければ undefined） */
  get(key: string): T | undefined {
    return this.#loaded.get(key);
  }

  has(key: string): boolean {
    return this.#loaded.has(key);
  }

  /** 鍵の値。読み終えていればそれ、読んでいる途中ならその読み込み、どちらでもなければ load で読む */
  load(key: string, load: () => Promise<T>): Promise<T> {
    const done = this.#loaded.get(key);
    if (done !== undefined) return Promise.resolve(done);
    let p = this.#pending.get(key);
    if (!p) {
      p = load().then((value) => {
        this.#loaded.set(key, value);
        for (const listener of this.#listeners) listener();
        return value;
      });
      p.finally(() => this.#pending.delete(key)).catch(() => {});
      this.#pending.set(key, p);
    }
    return p;
  }
}

/** データの置き場所と resourceId の鍵 */
export const loadKey = (baseUrl: string, id: number) => `${baseUrl}\n${id}`;
