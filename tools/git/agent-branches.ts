// npm ci の前・無しで回る auto-rebase-lib.ts も読むので、このファイルには import を置かない。

/** エージェントのブランチの名前の頭（AGENTS.md「併用ルール」）。衝突の直し（auto-rebase-lib.ts）と、マージ済みの掃除（sync-after-merge-lib.ts）が使う */
export const AGENT_BRANCH_PREFIXES = ['claude/', 'antigrav/', 'codex/', 'cursor/'] as const;
