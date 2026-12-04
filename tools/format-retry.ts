// prettier --write を、失敗したら 1 秒おいて 3 回まで繰り返す（中身と理由は format-retry-lib.ts）。
//   node tools/format-retry.ts <ファイルやフォルダ>...
import { formatRetry } from './format-retry-lib.ts';

process.exit(formatRetry(process.argv.slice(2)));
