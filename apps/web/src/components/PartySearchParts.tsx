// 最適編成計算の 2 つの探索の欄（PartySearchPanel.tsx・PartyBuildPanel.tsx）で同じ部品
import { InertButton } from './InertButton.tsx';

/** 「止める」（探索の間）か、始めるボタン。始められないときは、その訳（blocked）を添える */
export function SearchControls({
  running,
  label,
  blocked,
  onStart,
  onStop,
}: {
  running: boolean;
  /** 始めるボタンの名前 */
  label: string;
  /** 始められない訳（始められるなら null） */
  blocked: string | null;
  onStart: () => void;
  onStop: () => void;
}) {
  return (
    <div className="optimal-party-controls">
      {running ? (
        <button type="button" className="party-optimize-run" onClick={onStop}>
          止める
        </button>
      ) : (
        <InertButton className="party-optimize-run" enabled={blocked === null} onPress={onStart}>
          {label}
        </InertButton>
      )}
      {!running && blocked !== null && (
        <span className="optimal-party-status" role="status">
          {blocked}
        </span>
      )}
    </div>
  );
}

/** 結果の末尾: 計算した編成の数と、添える文 */
export function SearchNotes({ evaluated, texts }: { evaluated: number; texts: readonly string[] }) {
  return (
    <>
      <p className="optimal-party-note">計算した編成: {evaluated} 通り</p>
      {texts.map((text) => (
        <p key={text} className="optimal-party-note">
          {text}
        </p>
      ))}
    </>
  );
}
