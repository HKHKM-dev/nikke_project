// 操作ログ: ページの操作（クリック・入力の変更・キー・タッチ）と、ほかの処理（タッチのセンサーなど）が知らせる出来事を記録する。
// 実機でしか起きない不具合を調べるため。右上の設定の「デバッグ」で入り切りし（DebugSettings.tsx）、入り切りはブラウザに保存する
// （入れたまま読み込み直すと、読み込んだときから記録する）。URL に ?touchlog を付けたとき（か VITE_TOUCHLOG=1 で作ったとき）は、保存に関係なく初めから記録して画面に出す。
// 記録は新しい MAX_ENTRIES 行まで持ち、設定の「コピー」で、端末と版の見出しを付けて書き出す。「画面に出す」を入れると、
// 新しい OVERLAY_LINES 行を画面の左下に重ねて出す。記録はその画面の間だけで、読み込み直すと消える。
// タッチの 1 行は「経過秒 知らせ 変わった指[identifier] 触れている指[identifier] c=cancelable P=preventDefault 済み 触れた要素」。
// 続けて届いた同じ形の touchmove は 1 行にまとめて回数を付ける。触れている指は、ページの処理の前（window の capture）の値を書く
// （タッチのセンサーは持ち上げを始める知らせの touches を書き換える。touchSensor.ts）。c と P は、処理が終わった後（window の bubble）の値。
// window の bubble まで届かなかった知らせ（触れた要素が消えたか、途中で伝わるのを止めた）は「window の bubble に届かず」と書く
import { readStorage, removeStorage, writeStorage } from './storage.ts';

const RECORDING_KEY = 'nikke-calc.debug.operationLog';
const OVERLAY_KEY = 'nikke-calc.debug.operationLogOverlay';
/** 持っておく行の数。超えたら古い行から捨てる */
const MAX_ENTRIES = 2000;
/** 画面に出す行の数 */
const OVERLAY_LINES = 40;
/** 要素の名前（aria-label か中の文字）を書く長さ */
const NAME_LENGTH = 24;

export type OperationLogState = {
  /** 記録しているか */
  recording: boolean;
  /** 新しい行を画面に重ねて出すか */
  overlay: boolean;
  /** 持っている行の数 */
  count: number;
};

const lines: string[] = [];
let state: OperationLogState = { recording: false, overlay: false, count: 0 };
const listeners = new Set<() => void>();
/** 記録を止めるときに、付けた知らせの受け手をまとめて外す */
let stopListening: AbortController | null = null;
let box: HTMLElement | null = null;
let lastMoveKey: string | null = null;
let lastMoveCount = 0;
/** 描き直しと行の数の知らせを 1 フレームに 1 回にまとめる（touchmove は 1 フレームに何度も届く） */
let flushQueued = false;

function setState(next: Partial<OperationLogState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

/** 設定の欄が、入り切りと行の数を読む（useSyncExternalStore） */
export function subscribeOperationLog(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getOperationLogState(): OperationLogState {
  return state;
}

function queueFlush() {
  if (flushQueued) return;
  flushQueued = true;
  requestAnimationFrame(flush);
}

function flush() {
  flushQueued = false;
  if (state.count !== lines.length) setState({ count: lines.length });
  drawOverlay();
}

function drawOverlay() {
  if (!(state.recording && state.overlay)) {
    box?.remove();
    box = null;
    return;
  }
  if (!box) {
    box = document.createElement('div');
    box.setAttribute('aria-hidden', 'true');
    Object.assign(box.style, {
      position: 'fixed',
      left: '0',
      bottom: '0',
      zIndex: '2147483647',
      maxWidth: '100vw',
      maxHeight: '45vh',
      overflow: 'hidden',
      padding: '2px 4px',
      font: '10px/1.25 monospace',
      whiteSpace: 'pre',
      color: '#fff',
      background: 'rgba(0, 0, 0, 0.75)',
      pointerEvents: 'none',
    });
    document.body.appendChild(box);
  }
  box.textContent = lines.slice(-OVERLAY_LINES).join('\n');
}

function push(line: string) {
  const seconds = (performance.now() / 1000).toFixed(2);
  lines.push(`${seconds} ${line}`);
  if (lines.length > MAX_ENTRIES) lines.splice(0, lines.length - MAX_ENTRIES);
  lastMoveKey = null;
  queueFlush();
}

/** ほかの処理（タッチのセンサーなど）の出来事を書く。記録していないときは何もしない */
export function logOperation(message: string) {
  if (state.recording) push(`  ${message}`);
}

function ids(list: TouchList) {
  return Array.from(list, (t) => t.identifier).join(',');
}

function tagName(element: Element) {
  const cls = typeof element.className === 'string' ? element.className.split(' ')[0] : '';
  return `${element.tagName.toLowerCase()}${cls ? `.${cls}` : ''}`;
}

function targetName(target: EventTarget | null) {
  return target instanceof Element ? tagName(target) : '-';
}

/** 入力欄の名前: 囲むか for で指すラベルの文字、無ければ name。入力欄でなければ null */
function fieldLabel(element: Element): string | null {
  if (!(
    element instanceof HTMLInputElement ||
    element instanceof HTMLSelectElement ||
    element instanceof HTMLTextAreaElement
  )) {
    return null;
  }
  return element.labels?.[0]?.textContent ?? element.name;
}

/** 押した部品の名前（aria-label・入力欄のラベル・中の文字）。中の絵や文字を押したときは、押せる部品（ボタン・ラベルなど）まで上がる */
function controlName(target: EventTarget | null) {
  if (!(target instanceof Element)) return '-';
  const control = target.closest('button, a, label, input, select, textarea, summary, [role]') ?? target;
  const name = (control.getAttribute('aria-label') ?? fieldLabel(control) ?? control.textContent ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return `${tagName(control)}${name ? `「${name.slice(0, NAME_LENGTH)}」` : ''}`;
}

/**
 * 変わった入力欄の値。チェックとラジオは入り切り（どの選択肢かは名前のラベルで分かる）、選択と数・範囲の欄は値。
 * 文字を書く欄（メモなど）は、書いた中身をコピーで人に渡さないように、文字の数だけ
 */
function controlValue(target: EventTarget | null) {
  if (target instanceof HTMLInputElement && (target.type === 'checkbox' || target.type === 'radio')) {
    return target.checked ? 'on' : 'off';
  }
  if (
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLInputElement && ['number', 'range'].includes(target.type))
  ) {
    return target.value.slice(0, NAME_LENGTH);
  }
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)
    return `（${target.value.length} 文字）`;
  return '';
}

/** touches は capture で写した、触れている指の identifier */
function describeTouch(event: TouchEvent, touches: string, note = '') {
  const name = event.type.replace('touch', '');
  const flags = `${event.cancelable ? 'c' : '-'}${event.defaultPrevented ? 'P' : '-'}`;
  const key = `${name} [${ids(event.changedTouches)}] [${touches}] ${flags}`;
  if (name === 'move' && !note) {
    if (key === lastMoveKey) {
      lastMoveCount++;
      lines[lines.length - 1] = lines[lines.length - 1]!.replace(/ ×\d+$/, '') + ` ×${lastMoveCount}`;
      queueFlush();
      return;
    }
    push(key);
    lastMoveKey = key;
    lastMoveCount = 1;
    return;
  }
  push(`${key}${name === 'start' ? ` ${targetName(event.target)}` : ''}${note}`);
}

function listen() {
  stopListening = new AbortController();
  const { signal } = stopListening;
  // capture で受けた知らせが bubble で window まで届いたかを見る
  let pending: TouchEvent | null = null;
  let pendingTouches = '';
  const flushPending = () => {
    if (pending) describeTouch(pending, pendingTouches, ' window の bubble に届かず');
    pending = null;
  };
  for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const) {
    window.addEventListener(
      type,
      (event) => {
        flushPending();
        pending = event;
        pendingTouches = ids(event.touches);
      },
      { capture: true, passive: true, signal },
    );
    window.addEventListener(
      type,
      (event) => {
        if (pending !== event) return;
        pending = null;
        describeTouch(event, pendingTouches);
      },
      { passive: true, signal },
    );
  }
  const capture = { capture: true, signal };
  window.addEventListener('click', (event) => push(`クリック ${controlName(event.target)}`), capture);
  window.addEventListener(
    'change',
    (event) => push(`変更 ${controlName(event.target)} = ${controlValue(event.target)}`),
    capture,
  );
  // 文字の入力は書かず、Enter・Esc・矢印などのキーと、Ctrl・⌘ との組み合わせだけを書く
  window.addEventListener(
    'keydown',
    (event) => {
      // 自動入力などで key の無い keydown も届く
      const key: string = event.key ?? '';
      const isNamedKey = key.length > 1 && !['Shift', 'Control', 'Alt', 'Meta'].includes(key);
      if (!isNamedKey && !event.ctrlKey && !event.metaKey) return;
      const mods = `${event.ctrlKey ? 'Ctrl+' : ''}${event.metaKey ? 'Meta+' : ''}${event.altKey ? 'Alt+' : ''}`;
      push(`キー ${mods}${key} ${targetName(event.target)}`);
    },
    capture,
  );
  window.addEventListener(
    'pointercancel',
    (event) => push(`pointercancel ${event.pointerType} ${event.pointerId}`),
    capture,
  );
  window.addEventListener('contextmenu', () => push('contextmenu'), capture);
  window.addEventListener('error', (event) => push(`エラー ${event.message}`), { signal });
  window.addEventListener('unhandledrejection', (event) => push(`エラー（Promise） ${String(event.reason)}`), {
    signal,
  });
  document.addEventListener('visibilitychange', () => push(`visibility ${document.visibilityState}`), { signal });
  let scale = window.visualViewport?.scale ?? 1;
  window.visualViewport?.addEventListener(
    'resize',
    () => {
      const next = window.visualViewport!.scale;
      if (Math.abs(next - scale) > 0.01) push(`ズーム ${scale.toFixed(2)} → ${next.toFixed(2)}`);
      scale = next;
    },
    { signal },
  );
}

/** 記録を始める・止める。save は入り切りをブラウザに保存するか */
function applyRecording(on: boolean, save: boolean) {
  if (save) {
    if (on) writeStorage(RECORDING_KEY, '1');
    else removeStorage(RECORDING_KEY);
  }
  if (on === state.recording) return;
  if (on) {
    setState({ recording: true });
    listen();
    push(`操作ログ 開始 ${navigator.userAgent.replace(/^.*?(Chrome\/[\d.]+).*$/, '$1')}`);
  } else {
    push('操作ログ 終わり');
    stopListening?.abort();
    stopListening = null;
    setState({ recording: false });
  }
  queueFlush();
}

export function setOperationLogRecording(on: boolean) {
  applyRecording(on, true);
}

export function setOperationLogOverlay(on: boolean) {
  if (on) writeStorage(OVERLAY_KEY, '1');
  else removeStorage(OVERLAY_KEY);
  setState({ overlay: on });
  queueFlush();
}

export function clearOperationLog() {
  lines.length = 0;
  lastMoveKey = null;
  queueFlush();
}

/** コピーで書き出す文。見出し（版・記録を始めた時刻・端末・画面の大きさ）の後に行を並べる。行の先頭の秒は、ページを開いてからの経過 */
export function operationLogText(): string {
  const label = import.meta.env.VITE_BUILD_LABEL ?? '';
  const opened = new Date(performance.timeOrigin).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
  const header = [
    `操作ログ${label ? `（${label}）` : ''}`,
    `ページを開いた時刻 ${opened}（日本時間）`,
    navigator.userAgent,
    `画面 ${window.innerWidth}×${window.innerHeight} devicePixelRatio ${window.devicePixelRatio}`,
  ];
  return `${header.join('\n')}\n\n${lines.join('\n')}`;
}

/** クリップボードに写す。写せたか。claude.ai の表示枠の中などで navigator.clipboard が使えないときは execCommand で写す */
export async function copyOperationLog(): Promise<boolean> {
  const text = operationLogText();
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 下の execCommand で写す
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  Object.assign(area.style, { position: 'fixed', top: '0', left: '0', opacity: '0' });
  document.body.appendChild(area);
  area.select();
  let copied: boolean;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  area.remove();
  return copied;
}

/**
 * 読み込んだときに、保存してある入り切りで記録を始める。?touchlog が付いているか、VITE_TOUCHLOG=1 で作ったとき（確かめ用のアーティファクト。
 * claude.ai の中に埋め込まれ、URL の ?touchlog が届かない）は、初めから記録して画面に出す（保存はしない）
 */
export function installOperationLog() {
  const forced = import.meta.env.VITE_TOUCHLOG === '1' || new URLSearchParams(location.search).has('touchlog');
  setState({ overlay: forced || readStorage(OVERLAY_KEY) === '1' });
  applyRecording(forced || readStorage(RECORDING_KEY) === '1', false);
}
