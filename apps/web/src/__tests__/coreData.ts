// テストの fetch の代わり: packages/core/data のファイルを読む（キャラ・スキル定義・育成のデータ・敵のデータ）
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** baseUrl から始まる URL を、packages/core/data の下のファイルとして読む fetch（無いファイルは 404） */
export function coreDataFetch(baseUrl: string): (url: string | URL | Request) => Promise<Response> {
  return (url) => {
    const path = String(url).replace(baseUrl, '');
    try {
      // DOM のテスト環境では import.meta.url がファイルの URL でないので、フォルダのパスから引く
      const text = readFileSync(join(import.meta.dirname, '../../../../packages/core/data', path), 'utf8');
      return Promise.resolve(new Response(text, { status: 200 }));
    } catch {
      return Promise.resolve(new Response('', { status: 404 }));
    }
  };
}
