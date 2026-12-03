// 見直しから自動マージの予約までを止めずに進めるフックの判定（plan/design-review-steps.md 3 節）。入出力は review-flow.ts。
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

/** 見直しを始めた印（git のディレクトリに置く）。blocked は、この印で応答の終わりを一度止めたこと */
export type FlowState = { branch: string; startedAt: number; blocked?: boolean };

/** 印を無視する古さ（見直しを始めてから自動マージを予約せずに、これだけたったら別の作業とみる） */
export const FLOW_EXPIRY_MS = 6 * 60 * 60 * 1000;

const REVIEW_SKILLS = new Set(['simplify', 'code-review']);

/** 見直しのスキルの引数が PR の番号を指しているか（今のブランチの差分でなく、その PR を見直す） */
function targetsPr(args: unknown): boolean {
  return typeof args === 'string' && /(^|\s)#?\d+(\s|$)/.test(args.replace(/--max-findings\s+\S+/g, ''));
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
 * PR の番号を対象にした見直し（`/code-review 123`）は今のブランチの作業ではないので数えない。自動マージの予約は Bash の
 * `gh pr merge --auto`・クラウドの REST（`gh api` で `pulls/<番号>/ccr/auto_merge` を PUT）・GitHub の MCP の enable_pr_auto_merge
 */
export function flowEvent(input: HookInput): 'start' | 'done' | null {
  const { skill, args, command } = input.tool_input ?? {};
  if (input.tool_name === 'Skill' && typeof skill === 'string' && REVIEW_SKILLS.has(skill))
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

/**
 * 応答を終えるときの判定: 今のブランチで見直しを始めて自動マージをまだ予約していなければ止める（block。Claude Code の Stop の
 * フックの decision: block）。この印で一度止めた後の終わりは通して印を消す（release。オーナーの判断が要るとき）。ほかの Stop の
 * フックが止めた後の終わり（stop_hook_active）は数えない。印が無い・別のブランチの印・古い印は何もしない（null）
 */
export function stopDecision(
  state: FlowState | null,
  ctx: { branch: string | null; now: number },
): 'block' | 'release' | null {
  if (state === null || state.branch !== ctx.branch || ctx.now - state.startedAt > FLOW_EXPIRY_MS) return null;
  return state.blocked === true ? 'release' : 'block';
}

/** 印のファイルの中身を読む（壊れていれば null） */
export function parseFlowState(text: string): FlowState | null {
  const v = parseJson<Partial<FlowState>>(text);
  return typeof v?.branch === 'string' && typeof v.startedAt === 'number'
    ? { branch: v.branch, startedAt: v.startedAt, ...(v.blocked === true ? { blocked: true } : {}) }
    : null;
}

/** 構造が変わる PR の線（AGENTS.md「コミット手順」の 1。文と同じ値にする） */
export const SIMPLIFY_MIN_ADDED = 100;

/** 見直しの規模に数えるコードのファイル（packages/・apps/・tools/ のスクリプトで、テストでないもの） */
export function isReviewedCode(path: string): boolean {
  return (
    /^(packages|apps|tools)\//.test(path) && /\.(?:[cm]?[jt]s|tsx)$/.test(path) && !/(\.test\.|__tests__\/)/.test(path)
  );
}

/**
 * /simplify を呼ぶ前の判定（plan/design-workflow-simplification-13.md 3 節）: ブランチの基からの差分に、コードの新しいファイルが無く、
 * コードの追加が SIMPLIFY_MIN_ADDED 行以下なら、構造が変わる PR ではないので止める理由を返す。要るなら null
 */
export function simplifyGate(files: readonly { path: string; added: number; isNew: boolean }[]): string | null {
  const code = files.filter((f) => isReviewedCode(f.path));
  const added = code.reduce((sum, f) => sum + f.added, 0);
  if (code.some((f) => f.isNew) || added > SIMPLIFY_MIN_ADDED) return null;
  return (
    `構造が変わる PR ではない（コードの新しいファイルが無く、追加は ${added} 行で ${SIMPLIFY_MIN_ADDED} 行以下。` +
    'AGENTS.md「コミット手順」の 1）ので、/simplify は回さない。/code-review へ進む。'
  );
}

/** /code-review を high で回す場所（AGENTS.md「コミット手順」の 2） */
export const HIGH_REVIEW_PATHS = ['packages/core/src/frame/', 'packages/core/src/sim/', 'tools/git/'] as const;

/**
 * /code-review を呼ぶ前の判定: 引数の段が low か medium で、ブランチの基からの差分が HIGH_REVIEW_PATHS に触れていれば、止める理由を
 * 返す。段を書かない呼び出し・high 以上・PR の番号を指す呼び出しは通す（null）
 */
export function reviewLevelGate(files: readonly { path: string }[], args: unknown): string | null {
  if (typeof args !== 'string' || targetsPr(args)) return null;
  const level = /(?:^|\s)(low|medium)(?=\s|$)/.exec(args)?.[1];
  if (level === undefined) return null;
  const touched = HIGH_REVIEW_PATHS.filter((dir) => files.some((f) => f.path.startsWith(dir)));
  if (touched.length === 0) return null;
  return (
    `${touched.join('・')} を変えた PR なので、/code-review は high で回す（AGENTS.md「コミット手順」の 2）。` +
    `同じ引数の ${level} を high にして呼び直す。`
  );
}

/** git diff --numstat の出力から、ファイルごとの追加の行数（バイナリは 0） */
export function parseNumstat(text: string): { path: string; added: number }[] {
  return text.split('\n').flatMap((line) => {
    const [add, , path] = line.split('\t');
    return path ? [{ path, added: Number(add) || 0 }] : [];
  });
}
