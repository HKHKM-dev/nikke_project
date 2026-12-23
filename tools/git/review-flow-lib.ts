// 見直しから自動マージの予約までを止めずに進めるフックと、見直しを呼んだかの確認（pr-prep.ts）の判定（plan/design-review-steps.md 3 節・6.3 節）。
// 入出力は review-flow.ts。
import { parseJson } from './sync-after-merge-lib.ts';

/** フックが受け取る JSON（Claude Code のフックの入力のうち、使う欄だけ） */
export type HookInput = {
  tool_name?: string;
  tool_input?: { skill?: unknown; args?: unknown; command?: unknown };
  /** セッションの今のディレクトリ（worktree に入っていればその中） */
  cwd?: string;
  /** ほかの Stop のフックが止めた後の終わり */
  stop_hook_active?: boolean;
};

/** 見直しの印のファイルの名前（git のディレクトリに置く） */
export const FLOW_FILE = 'claude-review-flow.json';

/**
 * 見直しを始めた印。blocked は、この印で応答の終わりを一度止めたこと。done は、もう応答の終わりを止めないこと（自動マージを予約したか、
 * 一度止めた後の終わりを通した）
 */
export type FlowState = { branch: string; startedAt: number; blocked?: boolean; done?: boolean };

/** 印を無視する古さ（見直しを始めてからこれだけたったら、別の作業とみる） */
export const FLOW_EXPIRY_MS = 6 * 60 * 60 * 1000;

/** 見直しのスキル（プラグインの名前が前に付いた `ponytail:ponytail-review` も受ける） */
const isReviewSkill = (skill: string): boolean => /^(?:[^:\s]+:)?ponytail-review$/.test(skill);

/** 見直しのスキルの引数が PR（番号か https://github.com/<owner>/<repo>/pull/<番号>）を指しているか（今のブランチの差分でなく、その PR を見直す） */
function targetsPr(args: unknown): boolean {
  return (
    typeof args === 'string' && /(^|\s)(#?\d+|https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/\d+\S*)(\s|$)/.test(args)
  );
}

/** コマンドの 1 行が自動マージを予約するか（予約を外す DELETE は数えない。PR の番号はシェルの変数で書くこともある） */
function reservesAutoMerge(line: string): boolean {
  if (/\bgh\s+pr\s+merge\b.*--auto\b/.test(line)) return true;
  return (
    /\bgh\s+api\b/.test(line) &&
    /\/pulls\/[^/\s]+\/ccr\/auto_merge\b/.test(line) &&
    /(?:-X\s*|--method[\s=]+)['"]?PUT\b/i.test(line)
  );
}

/**
 * ツールを使った後の出来事: 今のブランチの差分の見直しのスキルを呼んだら start、自動マージを予約したら done、ほかは null。
 * PR を対象にした見直し（`/ponytail-review <PR のリンク>`）は今のブランチの作業ではないので数えない。自動マージの予約は Bash の
 * `gh pr merge --auto`・クラウドの REST（`gh api` で `pulls/<番号>/ccr/auto_merge` を PUT）・GitHub の MCP の enable_pr_auto_merge
 */
export function flowEvent(input: HookInput): 'start' | 'done' | null {
  const { skill, args, command } = input.tool_input ?? {};
  if (input.tool_name === 'Skill' && typeof skill === 'string' && isReviewSkill(skill))
    return targetsPr(args) ? null : 'start';
  if (input.tool_name === 'mcp__github__enable_pr_auto_merge') return 'done';
  if (
    input.tool_name === 'Bash' &&
    typeof command === 'string' &&
    command
      .replace(/\\\r?\n/g, ' ')
      .split('\n')
      .some(reservesAutoMerge)
  )
    return 'done';
  return null;
}

export const BLOCK_REASON =
  '見直しを始めた後、自動マージを予約する前に応答を終えようとしている。AGENTS.md「コミット手順」のとおり、オーナーに確かめずに' +
  'PR を出して自動マージを予約するまで続け、見直しの結果は PR の後にまとめて報告する。オーナーの判断がどうしても要るなら、' +
  'その理由を書いてもう一度終えれば通す。';

export const PR_PREP_REASON =
  'npm run pr:prep が裏で動いている。終わりを待ってから次へ進む（Bash の timeout を 600000 にして前で回すと、待たずに済む。' +
  'pgrep と sleep で待たない）。';

type FlowContext = { branch: string | null; now: number };

/** 今のブランチの差分の見直しを呼んだ、古くない印か（済みの印も数える。pr:prep が見る） */
export const isReviewed = (state: FlowState | null, ctx: FlowContext): state is FlowState =>
  state !== null && state.branch === ctx.branch && ctx.now - state.startedAt <= FLOW_EXPIRY_MS;

/**
 * 応答を終えるときの判定: 今のブランチで見直しを始めて自動マージをまだ予約していなければ止める（block。Claude Code の Stop の
 * フックの decision: block）。この印で一度止めた後の終わりは通して印を済みにする（release。オーナーの判断が要るとき）。ほかの Stop の
 * フックが止めた後の終わり（stop_hook_active）は数えない。印が無い・別のブランチの印・古い印・済みの印は何もしない（null）
 */
export function stopDecision(state: FlowState | null, ctx: FlowContext): 'block' | 'release' | null {
  if (!isReviewed(state, ctx) || state.done === true) return null;
  return state.blocked === true ? 'release' : 'block';
}

/** 印のファイルの中身を読む（壊れていれば null） */
export function parseFlowState(text: string): FlowState | null {
  const v = parseJson<Partial<FlowState>>(text);
  return typeof v?.branch === 'string' && typeof v.startedAt === 'number'
    ? {
        branch: v.branch,
        startedAt: v.startedAt,
        ...(v.blocked === true ? { blocked: true } : {}),
        ...(v.done === true ? { done: true } : {}),
      }
    : null;
}
