// ボタンで開くポップアップ（右上の設定・チームとスロットの詳細設定）。開いている間は画面を暗くする幕を出し、幕を押すか Esc で閉じる
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** ポップアップと画面の端の間をあける幅（px。body の左右の余白と同じ） */
const VIEWPORT_MARGIN = 16;

/** ポップアップが画面の左右からはみ出すとき、はみ出さない位置へ横にずらす。両方はみ出すときは左端をそろえる */
function keepInViewport(panel: HTMLElement) {
  panel.style.translate = '';
  const rect = panel.getBoundingClientRect();
  const right = document.documentElement.clientWidth - VIEWPORT_MARGIN;
  let shift = 0;
  if (rect.right > right) shift = right - rect.right;
  if (rect.left + shift < VIEWPORT_MARGIN) shift = VIEWPORT_MARGIN - rect.left;
  if (shift !== 0) panel.style.translate = `${shift}px 0`;
}

type Props = {
  /** ボタンの中身 */
  button: ReactNode;
  buttonClassName: string;
  /** ボタンとポップアップの読み上げの名前 */
  label: string;
  /** ポップアップをボタンのどちらの端にそろえるか。center は画面の中央に出す（中身が大きいとき） */
  align: 'left' | 'right' | 'center';
  /** ポップアップの枠に足すクラス（出す位置を変えるときなど） */
  panelClassName?: string;
  /** 中身。関数なら、ポップアップを閉じる関数を受ける（中のボタンを押したら閉じるとき） */
  children: ReactNode | ((close: () => void) => ReactNode);
  /** 外から開け閉めするとき（開いているかと、変えるときに呼ぶ関数。両方渡す）。渡さなければ、ここで持つ */
  open?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
};

export function Popover({
  button,
  buttonClassName,
  label,
  align,
  panelClassName,
  children,
  open: openProp,
  onOpenChange,
}: Props) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = openProp ?? ownOpen;
  // 外へ知らせ、ここの値も変える（片方だけ渡されても、開け閉めできる）
  const setOpen = useCallback(
    (next: boolean) => {
      setOwnOpen(next);
      onOpenChange?.(next);
    },
    [onOpenChange],
  );
  const panelRef = useRef<HTMLDivElement>(null);

  // 幅が狭いと、ボタンが画面の端に寄ってポップアップがはみ出すので、開いたときと画面の幅が変わったときに位置を直す
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!open || panel === null || align === 'center') return;
    keepInViewport(panel);
    const onResize = () => keepInViewport(panel);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [open, align]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  return (
    <div className="popover">
      <button
        type="button"
        className={`popover-button ${buttonClassName}`}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {button}
      </button>
      {open && (
        <>
          {/* 幕は click で閉じる。押した瞬間（pointerdown）に閉じると、タッチでは離した後のクリックが、幕の消えた下の部品（編成の番号など）に届く。
              ポップアップの中で押して幕の上で離したときは、click が幕に届かない（押した所と離した所の共通の親に届く）ので閉じない */}
          <div className="popover-backdrop" aria-hidden="true" onClick={() => setOpen(false)} />
          <div
            ref={panelRef}
            className={['popover-panel', `popover-panel-${align}`, panelClassName].filter(Boolean).join(' ')}
            role="dialog"
            aria-label={label}
          >
            {typeof children === 'function' ? children(() => setOpen(false)) : children}
          </div>
        </>
      )}
    </div>
  );
}
