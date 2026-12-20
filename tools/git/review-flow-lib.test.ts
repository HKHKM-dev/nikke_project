// 見直しから自動マージの予約までを止めずに進めるフックの判定（plan/design-review-steps.md 3 節）。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BLOCK_REASON, FLOW_EXPIRY_MS, flowEvent, parseFlowState, stopDecision } from './review-flow-lib.ts';

describe('flowEvent', () => {
  it('starts on reviewing the branch and ends on reserving the auto-merge', () => {
    const skill = (name: string, args?: string) => flowEvent({ tool_name: 'Skill', tool_input: { skill: name, args } });
    expect(skill('ponytail-review', 'branch')).toBe('start');
    expect(skill('ponytail:ponytail-review', 'branch')).toBe('start');
    expect(skill('ponytail:ponytail-review')).toBe('start');
    // PR を対象にした見直しは今のブランチの作業ではない
    expect(skill('ponytail-review', 'https://github.com/o/r/pull/123')).toBeNull();
    expect(skill('ponytail:ponytail-review', 'https://github.com/o/r/pull/123/files')).toBeNull();
    expect(skill('ponytail-review', '#123')).toBeNull();
    // 前の見直しのスキルとほかのスキルは数えない
    expect(skill('simplify')).toBeNull();
    expect(skill('code-review', 'medium')).toBeNull();
    expect(skill('ponytail-audit')).toBeNull();
    expect(skill('run')).toBeNull();
    expect(flowEvent({ tool_name: 'Bash', tool_input: { command: 'gh pr merge --auto --squash' } })).toBe('done');
    expect(flowEvent({ tool_name: 'Bash', tool_input: { command: 'gh pr create --fill' } })).toBeNull();
    const bash = (command: string) => flowEvent({ tool_name: 'Bash', tool_input: { command } });
    // クラウドの REST の予約（plan/design-workflow-simplification-22.md 1 節）
    expect(bash('gh api -X PUT repos/{owner}/{repo}/pulls/12/ccr/auto_merge -f merge_method=squash')).toBe('done');
    expect(bash("gh api --method PUT 'repos/o/r/pulls/12/ccr/auto_merge' -f merge_method=squash")).toBe('done');
    expect(bash('git push -q\ngh api -XPUT repos/o/r/pulls/12/ccr/auto_merge')).toBe('done');
    expect(bash('gh api -X put repos/o/r/pulls/12/ccr/auto_merge')).toBe('done');
    expect(bash('gh api -X PUT \\\n  repos/o/r/pulls/12/ccr/auto_merge -f merge_method=squash')).toBe('done');
    expect(bash('gh api -X PUT "repos/{owner}/{repo}/pulls/$n/ccr/auto_merge" -f merge_method=squash')).toBe('done');
    expect(bash('gh api -X DELETE repos/o/r/pulls/12/ccr/auto_merge')).toBeNull();
    expect(bash('gh api repos/o/r/pulls/12 --jq .auto_merge')).toBeNull();
    expect(bash('gh api repos/o/r/pulls -f title=x -f head=claude/x -f base=main')).toBeNull();
    expect(flowEvent({ tool_name: 'mcp__github__enable_pr_auto_merge', tool_input: {} })).toBe('done');
    expect(flowEvent({})).toBeNull();
  });
});

describe('stopDecision', () => {
  const state = { branch: 'claude/x', startedAt: 1_000 };
  const ctx = { branch: 'claude/x', now: 2_000 };

  it('blocks the end of a response between the review and the auto-merge on the same branch, once', () => {
    expect(stopDecision(state, ctx)).toBe('block');
    expect(stopDecision({ ...state, blocked: true }, ctx)).toBe('release');
  });

  it('does nothing without a mark, on another branch, or with a stale mark', () => {
    expect(stopDecision(null, ctx)).toBeNull();
    expect(stopDecision(state, { ...ctx, branch: 'claude/y' })).toBeNull();
    expect(stopDecision(state, { ...ctx, branch: null })).toBeNull();
    expect(stopDecision(state, { ...ctx, now: 1_000 + FLOW_EXPIRY_MS + 1 })).toBeNull();
  });
});

describe('parseFlowState', () => {
  it('reads a mark and ignores broken ones', () => {
    expect(parseFlowState('{"branch":"b","startedAt":5}')).toEqual({ branch: 'b', startedAt: 5 });
    expect(parseFlowState('{"branch":"b","startedAt":5,"blocked":true}')).toEqual({
      branch: 'b',
      startedAt: 5,
      blocked: true,
    });
    expect(parseFlowState('{"branch":"b"}')).toBeNull();
    expect(parseFlowState('nope')).toBeNull();
  });
});

describe('the line in AGENTS.md', () => {
  it('holds the rule the block reason cites (the rule text and the hook move together)', () => {
    const rule = readFileSync(new URL('../../AGENTS.md', import.meta.url), 'utf8');
    expect(BLOCK_REASON).toContain('AGENTS.md「コミット手順」');
    expect(rule).toContain(
      '見直しから、PR を出して自動マージを予約するまでは、途中でオーナーに確かめずに続けて進める。',
    );
  });
});
