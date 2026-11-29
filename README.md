# untrodden

歩いた道を地図上で塗り、近所のまだ歩いていない道を見えるようにする、自分用の散歩 Web アプリ(iPhone 向け PWA)。

- サーバーなし。データはすべて端末内の IndexedDB に置く
- iPhone の Safari でホーム画面に追加して使う(iOS 18.4 以上)
- 公開先: https://miz1955a6.github.io/untrodden/

## 開発

```sh
npm ci
npm run dev        # 開発サーバー
npm run typecheck  # 型の確認
npm run lint       # ESLint(層の依存方向を含む)
npm test           # 単体・結合テスト
npm run coverage   # テスト + core の網羅率(行 90% 以上)
npm run build      # 本番ビルド(dist/)
```

Node.js は `.nvmrc` の版(22)を使います。

## 構成

依存は `ui → app → infra / worker → core` の一方向だけで、ESLint が守らせます。

| 層           | 役割                                                                        |
| ------------ | --------------------------------------------------------------------------- |
| `src/core`   | 塗り判定・集計・経路など。React・DOM・保存に依存しない純粋な TypeScript     |
| `src/infra`  | Overpass の取得、位置の入力、ファイル変換、Dexie のテーブル定義(`infra/db`) |
| `src/worker` | engine。core を Web Worker で動かす。IndexedDB に書き込むのはここだけ       |
| `src/app`    | 記録の状態と手順。保存は engine の関数を呼ぶだけ                            |
| `src/ui`     | 画面と地図。保存データは読むだけ                                            |

## 文書

設計書は [docs/design/](docs/design/) にあります。一覧と、話題ごとにどの文書を正とするかは [docs/README.md](docs/README.md) を見てください。

## 開発の決まり

ブランチ名やコミットの決まりは [CONTRIBUTING.md](CONTRIBUTING.md)、CI とテストの仕組みは [docs/quality.md](docs/quality.md) にあります。

## 公開

`main` に入ると GitHub Actions が GitHub Pages に公開します。

## データの扱い

公開リポジトリなので、自宅の座標や実際の軌跡はコードやテストデータに入れません。
テストの座標は経度 0・緯度 0 付近の架空のものを使い、実データの検証用ファイルは `fixtures/walks/`(git の対象外)に置きます。

アイコンは `public/favicon.svg` から作った PNG です。
