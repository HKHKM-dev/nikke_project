// 見直しから自動マージの予約までを止めずに進めるフック。Claude Code のフック（.claude/settings.json）から呼ぶ。
//   node tools/git/review-flow.ts --post   PostToolUse（Skill・Bash・GitHub の MCP の enable_pr_auto_merge）
//   node tools/git/review-flow.ts --stop   Stop
// --post: 見直しのスキル（/ponytail-review）を呼んだら、git のディレクトリに印（今のブランチと時刻）を置き、自動マージを
// 予約したら済みにする（消さない。印は pr:prep が、見直しを呼んだかの確認に使う。plan/design-review-steps.md 6.3 節）。
// --stop: pr:prep が裏で動いていれば、応答の終わりを止めて終わりを待つよう返す（ほかの Stop のフックが止めた後の終わりは通す）。
// 印があれば、応答の終わりを止めて、自動マージの予約まで続けるよう返す（判定は review-flow-lib.ts の stopDecision）。
// この印で一度止めた後の終わり（オーナーの判断が要るとき）は通して印を済みにする（plan/design-review-steps.md 3 節）。
// フックの入力は標準入力の JSON。何が起きてもフックを壊さない（常に終了コード 0。止めるときだけ標準出力に JSON）。
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BLOCK_REASON,
  FLOW_FILE,
  PR_PREP_REASON,
  flowEvent,
  type HookInput,
  parseFlowState,
  stopDecision,
} from './review-flow-lib.ts';
import { prPrepRunning } from './pr-prep-lock.ts';
import { parseJson } from './sync-after-merge-lib.ts';

let cwd: string | undefined;

function git(args: readonly string[]): string | null {
  try {
    return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10_000,
    }).trim();
  } catch {
    return null;
  }
}

const gitDir = (): string | null => git(['rev-parse', '--absolute-git-dir']);
const flowFile = (dir = gitDir()): string | null => (dir === null ? null : join(dir, FLOW_FILE));
const currentBranch = (): string | null => git(['branch', '--show-current']) || null;

function main(): void {
  const mode = process.argv[2];
  const input = parseJson<HookInput>(readFileSync(0, 'utf8')) ?? {};
  if (typeof input.cwd === 'string') cwd = input.cwd;
  if (mode === '--post') {
    const event = flowEvent(input);
    if (event === null) return;
    const file = flowFile();
    if (file === null) return;
    if (event === 'done') {
      const state = parseFlowState(readFileSync(file, 'utf8')); // 印が無ければ外の catch で終わる
      if (state !== null) writeFileSync(file, JSON.stringify({ ...state, done: true }));
      return;
    }
    const branch = currentBranch();
    if (branch !== null) writeFileSync(file, JSON.stringify({ branch, startedAt: Date.now() }));
    return;
  }
  if (mode === '--stop') {
    const dir = gitDir();
    if (dir === null) return;
    if (input.stop_hook_active !== true && prPrepRunning(dir)) {
      process.stdout.write(JSON.stringify({ decision: 'block', reason: PR_PREP_REASON }));
      return;
    }
    const file = flowFile(dir)!;
    const state = parseFlowState(readFileSync(file, 'utf8')); // 印が無ければ外の catch で終わる
    const decision = stopDecision(state, { branch: currentBranch(), now: Date.now() });
    if (decision === 'release') writeFileSync(file, JSON.stringify({ ...state, done: true }));
    if (decision === 'block') {
      writeFileSync(file, JSON.stringify({ ...state, blocked: true }));
      process.stdout.write(JSON.stringify({ decision: 'block', reason: BLOCK_REASON }));
    }
  }
}

try {
  main();
} catch {
  // フックを壊さない
}
