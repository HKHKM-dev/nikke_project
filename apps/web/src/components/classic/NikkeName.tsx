import { Fragment } from 'react';

/** ニケの名前。長い名前は「：」「・」の後ろで折り返す（classic.css の word-break: keep-all と組で使う） */
export function NikkeName({ name }: { name: string }) {
  return name.split(/(?<=[：・])/).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {part}
    </Fragment>
  ));
}
