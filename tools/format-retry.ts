// prettier --write を、失敗したら 1 秒おいて 3 回まで繰り返す（中身と理由は format-retry-lib.ts）。出力の先のパイプが閉じていても
// 整え終えるよう、prettier の出力は受け取ってから書く（pipeOutput）。
//   node tools/format-retry.ts <ファイルやフォルダ>...
import { formatRetry } from './format-retry-lib.ts';

process.exit(formatRetry(process.argv.slice(2), { pipeOutput: true }));
