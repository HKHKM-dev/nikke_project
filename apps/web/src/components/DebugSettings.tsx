// 右上の設定のメニュー（SettingsMenu.tsx）の「デバッグ」の欄。不具合を調べるための道具をここに並べる。
// いまは「操作ログ」（operationLog.ts）だけ: 入れると記録を始め、記録があれば「画面に出す」「コピー」「消去」を出す。
// 道具を足すときは、この欄に 1 つずつ足す
import { useState, useSyncExternalStore } from 'react';
import {
  clearOperationLog,
  copyOperationLog,
  getOperationLogState,
  operationLogText,
  setOperationLogOverlay,
  setOperationLogRecording,
  subscribeOperationLog,
} from '../operationLog.ts';

export function DebugSettings() {
  const log = useSyncExternalStore(subscribeOperationLog, getOperationLogState);
  /** 直前のコピーの結果。写せなかったときは、記録を欄に出して手で選んで写してもらう */
  const [copyResult, setCopyResult] = useState<'copied' | 'failed' | null>(null);
  const copy = async () => setCopyResult((await copyOperationLog()) ? 'copied' : 'failed');
  const clear = () => {
    clearOperationLog();
    setCopyResult(null);
  };
  return (
    <fieldset className="popover-group">
      <legend>デバッグ</legend>
      <label className="popover-option">
        <input
          type="checkbox"
          checked={log.recording}
          onChange={(e) => setOperationLogRecording(e.currentTarget.checked)}
        />
        <span>操作ログ</span>
      </label>
      {(log.recording || log.count > 0) && (
        <div className="debug-tool">
          <label className="popover-option">
            <input
              type="checkbox"
              checked={log.overlay}
              onChange={(e) => setOperationLogOverlay(e.currentTarget.checked)}
            />
            <span>画面に出す</span>
          </label>
          <div className="debug-tool-actions">
            <span>{log.count} 行</span>
            <button type="button" onClick={copy} disabled={log.count === 0}>
              コピー
            </button>
            <button type="button" onClick={clear} disabled={log.count === 0}>
              消去
            </button>
          </div>
          {copyResult === 'copied' && <p className="debug-tool-note">コピーしました</p>}
          {copyResult === 'failed' && (
            <>
              <p className="debug-tool-note">コピーできませんでした。下の欄から選んで写してください</p>
              <textarea className="debug-tool-text" readOnly rows={6} value={operationLogText()} />
            </>
          )}
        </div>
      )}
    </fieldset>
  );
}
