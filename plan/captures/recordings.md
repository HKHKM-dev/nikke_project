# 録画の一覧

- **このファイルは生成する（手で書かない）**。録画は `records/recordings/<録画 id>.json` に 1 本 1 ファイルで置き、`npm run records:check` で作り直す（[design-stage20.md](../design-stage20.md) 3.5 節）。素性（尺・フレーム数・fps・サイズ・sha256）は録画の JSON にだけある。
- 武器・属性・レアはキャラのデータから引く。`—` は記録が無い値。「スペック固定」の列の（育成 YYYY-MM-DD）は、読むのに使う育成のスナップショット（`buildSnapshot`。[../design-build-snapshot.md](../design-build-snapshot.md) 6 節）。編成の枠に出る（育成 YYYY-MM-DD）は、その枠だけの版（17 節）。
- 録画ごとの条件・写っているもの・注意（的・フレーム落ちなど）は、その録画の JSON の `conditionNote`（中身のファイルの表の「条件の補足」の列）。命名規約は [index.md](index.md)、撮影の手順は [protocol.md](protocol.md)、置き場所は [storage.md](storage.md)。

## ファイル

録画は番号の順に 300 本ずつのファイルに分けてある。

| ファイル | 範囲 | 本数 |
| --- | --- | --- |
| [01](recordings/01.md) | 0001〜0309 | 300 |
| [02](recordings/02.md) | 0310〜0621 | 300 |
| [03](recordings/03.md) | 0622〜0935 | 300 |
| [04](recordings/04.md) | 0936〜1239 | 300 |
| [05](recordings/05.md) | 1240〜1541 | 300 |
| [06](recordings/06.md) | 1542〜1753 | 212 |
| [legacy](recordings/legacy.md) | 旧プロジェクトの録画（参照のみ。移動しない） | 9 |
