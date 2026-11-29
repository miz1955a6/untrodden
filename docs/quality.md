# 品質保証のパイプライン

この文書は、untrodden の品質をどの道具とテストで守っているかをまとめたものです。
テストの種類と合格基準の正は[テスト方針書](design/test-policy.md)で、ここではそれを実際の仕組みにどう落としたかと、まだ足りないものを書きます。

## 全体の流れ

| 段階                 | いつ                     | 何が動くか                                                    | 止まる条件                 |
| -------------------- | ------------------------ | ------------------------------------------------------------- | -------------------------- |
| 1. 手元              | 開発中                   | エディタの型・lint、`npm test`(必要なら `npm run test:watch`) | 開発者が直す               |
| 2. PR の CI          | PR を作る・push するたび | `.github/workflows/ci.yml`(下の 6 手順)                       | どれか 1 つでも失敗        |
| 3. main への取り込み | PR をマージするとき      | CI が緑であることを確認してからマージ                         | CI が赤なら入れない        |
| 4. 公開              | main に入ったとき        | `.github/workflows/deploy.yml` が同じ検査をしてから Pages へ  | 検査が失敗すれば公開しない |
| 5. 実機の確認        | 公開の前と大きな変更の後 | iPhone で確認表 R-01〜R-16 を通す(手作業)                     | 不合格の項目があれば直す   |

## 使う道具

| 道具                       | 版(package-lock.json) | 役割                                                 |
| -------------------------- | --------------------- | ---------------------------------------------------- |
| TypeScript                 | 6.0                   | 型の確認(`strict`、`noUncheckedIndexedAccess`)       |
| ESLint + typescript-eslint | 10 / 8.74             | 書き方の誤りの検出と、層の依存方向の検査             |
| eslint-plugin-react-hooks  | 7.1                   | React のフックの使い方の検査                         |
| Prettier                   | 3.10                  | 整形のぶれをなくす(CI では確認だけ)                  |
| Vitest                     | 5.1                   | 単体テストと結合テスト                               |
| @vitest/coverage-v8        | 5.1                   | 画面以外の層の網羅率の計測としきい値                 |
| Vite + vite-plugin-pwa     | 8.4 / 2.0             | 本番ビルド。ビルドが通ることも検査の一部             |
| GitHub Actions             | —                     | CI と GitHub Pages への公開                          |
| fake-indexeddb             | 6.2                   | Worker と保存の結合テストで IndexedDB の代わりに使う |
| Playwright(予定)           | —                     | 画面テスト(MVP の後、必要になったら)                 |

Node.js の版は `.nvmrc`(22)で固定し、CI も同じ版を使います。依存は `npm ci` で `package-lock.json` のとおりに入れます。

## CI の手順(`ci.yml`)

PR と main への push のたびに、次を上から順に実行します。

| 順  | コマンド               | 確かめること                                    |
| --- | ---------------------- | ----------------------------------------------- |
| 1   | `npm ci`               | 依存が lock ファイルのとおりに入る              |
| 2   | `npm run typecheck`    | 型の誤りがない(`tsc -b`)                        |
| 3   | `npm run lint`         | ESLint の誤りがなく、層の依存方向が守られている |
| 4   | `npm run format:check` | すべてのファイルが Prettier の整形どおり        |
| 5   | `npm run coverage`     | テストがすべて通り、網羅率が行 90% 以上         |
| 6   | `npm run build`        | 本番ビルドと Service Worker の生成が通る        |

公開の `deploy.yml` も、ビルドの前に 2〜5 を同じように実行します。

### 層の依存方向の検査

依存は `ui → app → infra / worker → core` の一方向だけです([機能設計書「構成」](design/functional-spec.md#構成))。`eslint.config.js` の `no-restricted-imports` で、次の読み込みをエラーにしています。

| 層       | 読み込めないもの                                   |
| -------- | -------------------------------------------------- |
| `core`   | ほかのすべての層、React、Dexie、MapLibre、Comlink  |
| `infra`  | `worker`、`app`、`ui`、React                       |
| `worker` | `infra` のうち `infra/db` 以外、`app`、`ui`、React |
| `app`    | `ui`                                               |
| `ui`     | `worker`、`infra` のうち `infra/db` 以外           |

これで「IndexedDB に書き込むのは worker だけ」「core は純粋」という設計上の約束が、人の注意ではなく CI で守られます。

## テストの実施状況

テスト方針書の層ごとに、今入っているものと、これから足すものを分けて書きます。

### 単体テスト(core)— 実装済み

| 対象                       | テストファイル                      | 方針書との対応                     |
| -------------------------- | ----------------------------------- | ---------------------------------- |
| 距離(ハバーサイン)         | `core/geo/haversine.test.ts`        | —                                  |
| 局所平面への変換           | `core/geo/projection.test.ts`       | 「緯度経度への変換は専用のテスト」 |
| 点の整理                   | `core/track/filter.test.ts`         | U-08 の部品                        |
| 測点づくり                 | `core/match/sample.test.ts`         | U-09 の部品                        |
| 垂線の足、当てはめ、索引   | `core/match/matcher.test.ts` ほか   | U-02、U-03、U-10 の部品            |
| 塗り判定の確認項目         | `core/coverage/painting.test.ts`    | **U-01〜U-10**                     |
| 通過区間の統合             | `core/coverage/intervals.test.ts`   | 「通過区間の統合」                 |
| 再計算の決定性             | `core/coverage/determinism.test.ts` | 「再計算の決定性」                 |
| タイルの計算               | `core/tiles/tiles.test.ts`          | 「タイル(core/tiles)」             |
| 道路の分割と区間 ID        | `core/road/split.test.ts`           | 「道路の分割」「タイルの境目」     |
| 連結成分と近所の判定       | `core/road/neighborhood.test.ts`    | 「連結成分」                       |
| 踏破率・節目・初踏破の通り | `core/stats/stats.test.ts`          | F-04                               |
| 最短経路(ダイクストラ)     | `core/graph/route.test.ts`          | 「最短経路」                       |

### 単体テスト(infra、app)— 実装済み

| 対象                          | テストファイル                                                   | 方針書との対応                                                               |
| ----------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Overpass の問い合わせと再試行 | `infra/overpass/query.test.ts`、`client.test.ts`                 | 「429 や 504 を返す偽物で、再試行の回数と待ち時間」                          |
| 取得の順番、間隔、1 日の上限  | `app/roads/roadFetcher.test.ts`                                  | 機能設計書 F-01「取得の順番と回数」                                          |
| 記録の状態の reducer          | `app/recording/reducer.test.ts`                                  | 機能設計書「状態遷移」(散歩の図)と F-02 の点の整理・途切れ                   |
| 記録の進行役                  | `app/recording/recorder.test.ts`                                 | F-02(本物の engine につなぎ、裏に回る・送り直し・再開・破棄を確かめる)       |
| 位置の入力と画面の常時点灯    | `infra/location/watchPosition.test.ts`、`infra/wakeLock.test.ts` | F-02「開始」(偽の geolocation と wakeLock)                                   |
| engine の窓口(Comlink)        | `app/engineClient.test.ts`                                       | Worker メッセージ仕様書(MessageChannel 越しにエラーの code と転送を確かめる) |
| 画面の状態と手順              | `app/session.test.ts`                                            | 画面設計書「画面一覧と遷移」(本物の engine で起動・初回設定・記録・D-01)     |
| GPX の読み込み                | `infra/gpx/parse.test.ts`、`app/data/gpxImport.test.ts`          | F-05(trkseg の続き番号、時刻の無い軌跡、点の整理、B-03 の重なり)             |
| バックアップ                  | `app/data/backup.test.ts`                                        | F-07(書き出して別の端末で読むと同じ塗り、形式・版・件数・型の確認)           |
| 保存領域                      | `infra/storage.test.ts`                                          | S-05「使用容量」「保存の保護」                                               |
| GPX の書き出し                | `core/gpx/write.test.ts`                                         | S-04「GPX で書き出す」(続き番号ごとの trkseg、名前の逃がし)                  |
| 現在地を 1 回取る             | `infra/location/currentPosition.test.ts`                         | S-06「位置情報の許可」(偽の geolocation)                                     |

テストの座標は手作りの局所平面(m)か、経度 0・緯度 0 付近や海の上などの架空の点だけを使います。

### 結合テスト(Worker と保存)— 実装済み(I-09 を除く)

`worker/engine.test.ts` で、Worker の公開関数を fake-indexeddb の上で本物の Dexie と一緒に直接呼びます(Worker は立ち上げない)。道路データは `worker/testing/world.ts` の架空の道路網(経度 0・緯度 0 のすぐ北東)から、Overpass の応答と同じ形を作って渡します。

| 方針書の番号                    | 状態                                                                |
| ------------------------------- | ------------------------------------------------------------------- |
| I-01〜I-08、I-10〜I-21          | 実装済み                                                            |
| I-09(古い schemaVersion の移行) | テーブルの形がまだ 1 版だけなので、形を変える PR で移行と一緒に書く |

`app/roads/roadFetcher.test.ts` では、架空の道路網の応答を返す偽の Overpass と本物の engine をつなぎ、取得待ちのタイルが揃って記録中の散歩が塗られるところまで確かめます(方針書「Overpass の応答は保存した JSON を返す偽の fetch で置き換えます」)。

### 実データでの検証 — これから

方針書の手順で、自分の散歩の GPX・固定した道路データ・正解ラベルを 1 組にして `fixtures/walks/` に置き、`npm run verify:walks` で誤塗り率・取りこぼし率・処理時間を測ります。
自宅周辺の位置を含むため、このフォルダは `.gitignore` に入れてあり、**CI では動かさず手元だけで実行**します。

### 画面テスト — 手元で確認、CI への組み込みは MVP の後

最初の画面の PR では、Playwright で次の条件にして、初回設定 → 記録 → 結果 → 記録中に読み込み直して D-01、までを手元で通しました。履歴の PR では、履歴の一覧 → 詳細 → GPX の書き出し → D-02 で削除して踏破率が戻るところまで足しています。見た目の仕上げの PR では、区間のタップの吹き出し、結果の塗り演出、暗い画面での表示を足しています。設定の PR では、バックアップの書き出し → GPX の取り込み(S-03 まで)→ バックアップから置き換え(D-03)→ 自宅の変更を足しています。

- `navigator.geolocation` を時刻付きで位置を流し込める偽物に置き換える(実時間で歩くと秒速の上限で点が捨てられるため)
- Overpass への問い合わせを横取りし、架空の道路網(`worker/testing/world.ts`)から作った応答を返す
- 背景地図のスタイルは取れない状態にして、無地の背景への切り替えも確かめる

CI で毎回動かすテストにするのは MVP の後にします。

### 実機の確認 — 公開の前

位置情報、画面の常時点灯、ホーム画面への追加はパソコンで再現できないため、方針書の確認表 **R-01〜R-16** を iPhone で 1 回ずつ通し、日付と iOS の版と一緒に結果を [device-check.md](./device-check.md) に残します。

## 合格の基準

| 項目                   | 基準                               | 守る仕組み           | 状態     |
| ---------------------- | ---------------------------------- | -------------------- | -------- |
| 単体テストと結合テスト | すべて通る                         | CI 手順 5            | 実装済み |
| core の網羅率          | 行の 90% 以上(画面以外の層も同じ)  | CI 手順 5 のしきい値 | 実装済み |
| 型・lint・整形         | 誤りなし                           | CI 手順 2〜4         | 実装済み |
| 誤塗り率               | 全件の合計で 2% 以下               | `verify:walks`(手元) | これから |
| 取りこぼし率           | 全件の合計で 10% 以下              | `verify:walks`(手元) | これから |
| 成績の後退             | 保存した基準値より悪くならない     | `verify:walks`(手元) | これから |
| 処理時間               | 1 時間の散歩 1 件の判定が 1 秒以内 | 実機で計測           | これから |
| 実機の確認表           | 公開前にすべて合格                 | 手作業               | これから |

## まだ設定していないこと

- **main の保護**: 「CI が緑でないと main に入れない」を GitHub の設定で強制するには、リポジトリの Settings → Rules(または Branches)で main に「Require status checks to pass」(チェック名 `check`)を付ける必要があります。今は運用(マージ前に CI を確認)で守っています
- **依存の更新の自動化**(Dependabot など)は入れていません。必要になったら足します
