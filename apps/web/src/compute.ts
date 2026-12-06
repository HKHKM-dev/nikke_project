// 画面の計算（plan/design-unify-sim-calc.md 6.2 節）。Web Worker（worker.ts）とテストの両方がこれを呼ぶ。
// 使うのは core の関数だけ。入力（TeamInput）は構造化複製で Worker に渡り、返すのは画面が読むもの（ScreenResult）だけ
// （plan/design-ui-rebuild.md 5.1 節。内訳は CLI の npm run sim で見る）
import { runSimulation, simTeamResult, type ModelNote, type TeamInput, type TeamResult } from '@nikke/core';

/** スロットの結果のうち、画面が読むもの */
export type ScreenSlotResult = { resourceId: number; totalDamage: number; notes: ModelNote[] };

/** 計算の結果のうち、画面が読むもの（総ダメージ・スロットのダメージと注記・敵の出来事の注記） */
export type ScreenResult = {
  totalDamage: number;
  slots: (ScreenSlotResult | null)[];
  enemyNotes: ModelNote[];
};

export function screenResult(result: TeamResult): ScreenResult {
  return {
    totalDamage: result.totalDamage,
    slots: result.slots.map((s) =>
      s === null ? null : { resourceId: s.character.resourceId, totalDamage: s.totalDamage, notes: s.notes },
    ),
    enemyNotes: result.enemyNotes,
  };
}

export type Computed = { ok: true; result: ScreenResult } | { ok: false; error: string };

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * totalOnly: 総ダメージだけを出す（最適編成計算。plan/design-modern-ui.md の経過 2026-11-29）。simTeamResult（内訳のまとめ）を作らず、
 * スロットと注記は空にする。総ダメージは SimResult.totalDamage で、TeamResult.totalDamage と同じ足し方（枠 0 から順。空の枠は飛ばす）。
 * ComputeCache には、内訳のある結果と鍵を分けて覚える（get・set の totalOnly）
 */
export function compute(input: TeamInput, totalOnly = false): Computed {
  try {
    const sim = runSimulation(input);
    if (totalOnly) return { ok: true, result: { totalDamage: sim.totalDamage, slots: [], enemyNotes: [] } };
    return { ok: true, result: screenResult(simTeamResult(input, sim)) };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

/**
 * 計算の Worker が止まったとき（読み込みの失敗・異常終了・答えが来ない）に、作り直して送り直す回数の上限と、作り直す前に待つ長さ（ms。回数をかける）、
 * 答えが来ないと見なす長さ（ms）。上限を超えたら、止まったままにしてエラーを出す（LatestComputeQueue.stop）
 */
export const WORKER_MAX_RESTARTS = 3;
export const WORKER_RESTART_DELAY_MS = 300;
export const WORKER_HANG_MS = 30_000;

/**
 * 画面 → Worker。seq は要求の通し番号。totalOnly は compute の同じ名前の引数。delayMs: Worker が受けてから、この時間（ms）待って計算する
 * （まとめての計算で Worker を休ませる。useBatchComputation の schedule.duty。待つのを Worker の中でするのは、ページが隠れている間も
 * 画面のタイマーのように間引かれないため）
 */
export type ComputeRequest = { seq: number; input: TeamInput; totalOnly?: boolean; delayMs?: number };
/** 画面 → Worker の取り消し。待っている要求（delayMs）を全部捨てる。計算を始めた要求には効かない（batchWorkers.ts） */
export type ComputeCancel = { cancel: true };
/** Worker → 画面。seq は答えた要求の通し番号 */
export type ComputeResponse = { seq: number; computed: Computed };

/**
 * Worker が受けたものを捌く（worker.ts）。要求は handle に渡す（delayMs があれば、待ってから）。取り消しは、待っている要求を捨てる。
 * 取り消しの後に受けた要求は捨てない
 */
export function requestReceiver(
  handle: (request: ComputeRequest) => void,
): (message: ComputeRequest | ComputeCancel) => void {
  const waiting = new Set<ReturnType<typeof setTimeout>>();
  return (message) => {
    if ('cancel' in message) {
      for (const timer of waiting) clearTimeout(timer);
      waiting.clear();
      return;
    }
    if ((message.delayMs ?? 0) <= 0) {
      handle(message);
      return;
    }
    const timer = setTimeout(() => {
      waiting.delete(timer);
      handle(message);
    }, message.delayMs);
    waiting.add(timer);
  };
}

/**
 * Worker が 1 件の要求に答える（worker.ts）。結果を送れなかったとき（構造化複製できない結果など）は、その要求にエラーの答えを返す。
 * Worker の error にしないので、画面が error を受けるのは Worker が本当に止まったとき（読み込みの失敗など）だけになる（LatestComputeQueue.stop）
 */
export function respond(request: ComputeRequest, post: (response: ComputeResponse) => void): void {
  const computed = compute(request.input, request.totalOnly === true);
  try {
    post({ seq: request.seq, computed });
  } catch (e) {
    post({ seq: request.seq, computed: { ok: false, error: `計算の結果を送れませんでした: ${errorMessage(e)}` } });
  }
}

const identities = new WeakMap<object, number>();
let lastIdentity = 0;

/** オブジェクトの番号。同じオブジェクトはいつも同じ番号で、番号は使い回さない */
function identityOf(value: object): number {
  let id = identities.get(value);
  if (id === undefined) {
    id = ++lastIdentity;
    identities.set(value, id);
  }
  return id;
}

/**
 * 入力の鍵（ComputeCache）。枠のキャラのデータ（slots[i].character）とスキル定義（slots[i].skills.definition）と的の表（enemy.target）は、
 * 入力 1 件の大半を占めるので、中身でなくオブジェクトの番号で書き（置き換えるのはこの 3 つの位置だけ。ほかの深さの同じ名前の欄は中身で書く）、
 * ほかは中身で書く。読み込んだデータは書き換えず、画面はどの入力にも同じオブジェクトを入れるので（useCharacterCache・
 * useSkillDefinitions・敵のプリセットの表）、同じ番号なら中身も同じ。中身が同じで別のオブジェクトなら別の鍵になり、覚えに当たらないだけで値は変わらない。
 * 中身を JSON にすると 1 件 2 ms ほどかかり、最適編成計算（約 200 件）では Worker が動き出すまでの待ちになる（plan/design-modern-ui.md の経過 2026-11-29）。
 * JSON に無い値（Map・Set・NaN・Infinity・undefined）も
 * 取り違えないように印を付けて書く（JSON.stringify のままだと Map は {}、Infinity は null になり、違う入力が同じ鍵になる）
 */
export function inputKey(input: TeamInput): string {
  const slots = input.slots.map((slot) => {
    if (slot === null) return null;
    const { skills } = slot;
    return {
      ...slot,
      character: { $ref: identityOf(slot.character) },
      ...(skills === undefined
        ? {}
        : {
            skills: {
              ...skills,
              definition: skills.definition === null ? null : { $ref: identityOf(skills.definition) },
            },
          }),
    };
  });
  const { enemy } = input;
  const keyEnemy = enemy.target === undefined ? enemy : { ...enemy, target: { $ref: identityOf(enemy.target) } };
  return JSON.stringify({ ...input, slots, enemy: keyEnemy }, (_key, value: unknown) => {
    if (value instanceof Map) return { $map: [...value.entries()] };
    if (value instanceof Set) return { $set: [...value.values()] };
    if (typeof value === 'number' && !Number.isFinite(value)) return { $number: String(value) };
    if (value === undefined) return { $undefined: true };
    return value;
  });
}

/**
 * 計算の結果を入力の鍵で覚える（編成を切り替えたとき・ほかの編成だけ変えたときに、同じ入力を計算し直さない）。
 * 今の編成の計算（useTeamComputation）と全編成の合計（useBatchComputation）で 1 つを共有する。
 * 鍵は入力のオブジェクトごとに 1 回だけ作り、結果は新しく使った順に、内訳のある結果と totalOnly の結果でそれぞれ limit 件まで残す。
 * totalOnly（compute の同じ名前の引数）の結果はスロットと注記が空なので、別に覚え、内訳を読む画面の読みには当てない
 */
export class ComputeCache {
  readonly #results = new Map<string, Computed>();
  readonly #totals = new Map<string, Computed>();
  readonly #keys = new WeakMap<TeamInput, string>();
  readonly #limit: number;

  constructor(limit = 16) {
    this.#limit = limit;
  }

  #key(input: TeamInput): string {
    let key = this.#keys.get(input);
    if (key === undefined) {
      key = inputKey(input);
      this.#keys.set(input, key);
    }
    return key;
  }

  get(input: TeamInput, totalOnly = false): Computed | undefined {
    const results = totalOnly ? this.#totals : this.#results;
    const key = this.#key(input);
    const hit = results.get(key);
    if (hit !== undefined) {
      results.delete(key);
      results.set(key, hit);
    }
    return hit;
  }

  set(input: TeamInput, computed: Computed, totalOnly = false): void {
    const results = totalOnly ? this.#totals : this.#results;
    const key = this.#key(input);
    results.delete(key);
    results.set(key, computed);
    while (results.size > this.#limit) results.delete(results.keys().next().value!);
  }
}

/** 計算の要求の元。input を Worker に送り、結果はこの元と組にして返す（画面は、結果をその計算の入力と組で読む） */
export type ComputeSource = { readonly input: TeamInput };

/** 計算の結果と、その計算の元 */
export type Shown<T> = { computed: Computed; source: T };

/**
 * Worker に出す要求の順番を決める。Worker に渡すのは同時に 1 件だけで、計算中に来た入力は最後の 1 件だけを残す。
 * 計算中に新しい入力が来ていたら、届いた結果は古いので捨て、残した入力を出す（連打の間の値は計算しない）。
 * 結果は、その計算の元（source）と組にして渡す。エラーは、最後に受けた元と組にする（まだ何も受けていなければ渡さない）
 */
export class LatestComputeQueue<T extends ComputeSource = ComputeSource> {
  #seq = 0;
  /** stale: 計算中に resolve で答えを出した要求（届いた結果は捨てる） */
  #inFlight: { seq: number; source: T; stale: boolean } | null = null;
  #pending: T | null = null;
  /** 最後に受けた元。エラーと組にする（待ちのないときに Worker が止まっても、エラーを出すため） */
  #latest: T | null = null;
  #stopped: string | null = null;
  readonly #send: (request: ComputeRequest) => void;
  readonly #deliver: (computed: Computed, source: T) => void;

  constructor(send: (request: ComputeRequest) => void, deliver: (computed: Computed, source: T) => void) {
    this.#send = send;
    this.#deliver = deliver;
  }

  /** 計算中か（前の結果を出したまま「計算中」の印を出す） */
  get busy(): boolean {
    return this.#inFlight !== null && !this.#inFlight.stale;
  }

  request(source: T): void {
    if (this.#stopped !== null) {
      this.#deliver({ ok: false, error: this.#stopped }, source);
      return;
    }
    this.#latest = source;
    this.#pending = source;
    if (this.#inFlight === null) this.#flush();
  }

  /**
   * 計算せずに答えが分かった元（ComputeCache で覚えていた結果）。すぐ渡し、待っている入力は捨てる。計算中の要求の結果は、
   * 届いても古いので捨てる
   */
  resolve(source: T, computed: Computed): void {
    this.#latest = source;
    this.#pending = null;
    if (this.#inFlight !== null) this.#inFlight.stale = true;
    this.#deliver(computed, source);
  }

  receive(response: ComputeResponse): void {
    if (this.#inFlight === null || response.seq !== this.#inFlight.seq) return;
    const { source, stale } = this.#inFlight;
    this.#inFlight = null;
    if (stale && this.#pending === null) return;
    if (this.#pending !== null) {
      this.#flush();
      return;
    }
    this.#deliver(response.computed, source);
  }

  /** 計算中の要求に答えが届かないとき（結果を受け取れないなど）。待っている入力も捨てて、エラーを出す。次の入力はまた送る */
  fail(error: string): void {
    const stale = this.#inFlight?.stale === true && this.#pending === null;
    this.#inFlight = null;
    // resolve で答えを出した後の古い要求の失敗は、出した答えを上書きしない
    if (stale) return;
    this.#pending = null;
    if (this.#latest !== null) this.#deliver({ ok: false, error }, this.#latest);
  }

  /**
   * Worker が止まったとき（読み込みの失敗など）。止まった Worker に送っても答えは来ないので、後の入力にも同じエラーをすぐ返す
   * （送ると計算中のまま戻らない）
   */
  stop(error: string): void {
    this.#stopped = error;
    this.fail(error);
  }

  /**
   * Worker を作り直したとき。止まった Worker に送った要求は答えが来ないので、新しい Worker へ送り直す。待っている入力があれば（そちらが新しい）それを、
   * 無ければ計算中だった要求の元を送る。resolve で答えを出し済みの要求（stale）は送らない
   */
  resend(): void {
    const flight = this.#inFlight;
    this.#inFlight = null;
    if (flight !== null && !flight.stale) this.#pending ??= flight.source;
    if (this.#pending !== null) this.#flush();
  }

  #flush(): void {
    const source = this.#pending!;
    this.#pending = null;
    const seq = ++this.#seq;
    try {
      this.#send({ seq, input: source.input });
      this.#inFlight = { seq, source, stale: false };
    } catch (e) {
      // 構造化複製できない入力（DataCloneError）など
      this.#deliver({ ok: false, error: errorMessage(e) }, source);
    }
  }
}
