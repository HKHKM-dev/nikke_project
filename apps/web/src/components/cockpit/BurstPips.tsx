// 編成のバーストの段階（Ⅰ・Ⅱ・Ⅲ）のバッジ。足りない段階は枠線だけにする
import { BURST_STEP_KEYS, type BurstStepKey } from '@nikke/core';
import { BURST_STEP_LABEL } from '../../skillLabels.ts';

export const missingText = (missing: readonly BurstStepKey[]) =>
  `バースト ${missing.map((step) => BURST_STEP_LABEL[step]).join('・')} のニケがいません`;

/** missing が null（ニケがいない・読み込み中）なら、足りないとは出さず薄くする */
export function BurstPips({ missing }: { missing: readonly BurstStepKey[] | null }) {
  const label =
    missing === null ? undefined : missing.length > 0 ? missingText(missing) : 'バースト Ⅰ・Ⅱ・Ⅲ のニケがいます';
  return (
    <span
      className={`cockpit-pips ${missing === null ? 'cockpit-pips-unknown' : ''}`}
      role={label && 'img'}
      aria-label={label}
      aria-hidden={label === undefined}
    >
      {BURST_STEP_KEYS.map((step) => (
        <span key={step} className={missing?.includes(step) ? 'cockpit-pip cockpit-pip-missing' : 'cockpit-pip'}>
          {BURST_STEP_LABEL[step]}
        </span>
      ))}
    </span>
  );
}
