# untrodden

歩いた道を地図上で塗り、近所のまだ歩いていない道を見えるようにする、自分用の散歩 Web アプリ(iPhone 向け PWA)。

**公開先**: [https://miz1955a6.github.io/untrodden/](https://miz1955a6.github.io/untrodden/)(iPhone の Safari で開き、ホーム画面に追加して使います)

<p align="center">
  <img src="docs/images/demo.gif" width="300" alt="散歩を記録すると歩いた道が塗られ、終了すると結果画面でマスの制覇が出る">
</p>

- 散歩を記録すると、歩いた道が交差点ごとの区間単位で塗られる
- 近所(自宅から 500m / 1km / 2km)の踏破率と、まだ歩いていない道が分かる
- 約 250m 四方のマスの道をすべて歩くと「制覇」。あと少しのマスへの道案内もある
- サーバーなし。歩いた記録は端末の外に出ない

上の動きと下の画面は、海の上に置いた架空の碁盤の町で、偽の位置情報を流して撮ったものです(背景地図は表示していません)。実在の場所や軌跡は使っていません。

## 画面

|                                                                                            |                                                                                         |                                                                                                |
| :----------------------------------------------------------------------------------------: | :-------------------------------------------------------------------------------------: | :--------------------------------------------------------------------------------------------: |
|      <img src="docs/images/setup.webp" width="240" alt="初回設定の道路データの取得">       | <img src="docs/images/recording.webp" width="240" alt="記録中。歩いた道が塗られていく"> | <img src="docs/images/result.webp" width="240" alt="散歩の結果。新しく塗った区間とマスの制覇"> |
|                  **初回設定**<br>自宅と近所の範囲を決め、道路データを取る                  |              **記録中**<br>画面をつけたまま記録し、通った道をその場で塗る               |              **散歩の結果**<br>塗れた区間、踏破率の伸び、初踏破の通り、マスの制覇              |
| <img src="docs/images/guide.webp" width="240" alt="あと 3 区間で制覇できるマスへの道案内"> |  <img src="docs/images/cell.webp" width="240" alt="制覇したマスをタップした吹き出し">   |    <img src="docs/images/history.webp" width="240" alt="履歴の詳細。その散歩の軌跡を強調">     |
|              **未踏へ**<br>最寄りの未踏、またはあと少しで制覇できるマスへ案内              |                  **区画の制覇**<br>マスや区間をタップすると状態が出る                   |                     **履歴**<br>散歩ごとの距離と新規区間。GPX で書き出せる                     |

暗い画面にも対応しています(端末の設定に合わせて切り替わります)。

<p align="center"><img src="docs/images/result-dark.webp" width="240" alt="暗い画面の結果画面"></p>

## 使い方

1. iPhone の Safari で公開先を開き、共有ボタン →「ホーム画面に追加」で追加する(iOS 18.4 以上)
2. ホーム画面のアイコンから開き、位置情報を許可して、自宅の位置と近所の範囲を決める
3. 「散歩をはじめる」で記録を始める。歩いている間は画面をつけたままにする(アプリが画面を消さないようにします)
4. 終わったら「終了」を長押しする。結果画面で塗れた道を確かめる

ほかのアプリで記録した軌跡は、設定の「GPX を取り込む」で追加できます。データは端末の中だけにあるので、ときどき設定からバックアップを書き出してください。

ホーム画面版と Safari 版は保存領域が別です。どちらか一方で使い続けてください。

## 主な機能

| 機能                 | 内容                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------- |
| 道路データ           | OpenStreetMap の歩ける道を約 1km 四方のタイル単位で、歩いた場所の分だけ取得する        |
| 位置の記録           | 画面をつけたまま記録する。裏に回った・落ちたときは、戻ったところから続きとして記録する |
| 塗り判定             | 軌跡を道に当てはめ、区間ごとに通った部分を積み上げて、ほぼ全部を通ったら塗る           |
| 踏破率と集計         | 近所の踏破率、今週の新規区間、初踏破の通り、5% 刻みの節目。近所の外は区間数と距離      |
| 最寄りの未踏への案内 | 現在地から一番近い未踏の区間、または少しの遠回りで制覇に近づくマスまでの経路           |
| 区画の制覇           | 近所を約 250m 四方のマスに区切り、道をすべて歩いたマスを制覇とする                     |
| 履歴と GPX           | 散歩の一覧と削除、GPX の書き出しと取り込み                                             |
| バックアップ         | すべての散歩と設定を 1 つのファイルに書き出し、読み込んで戻す                          |
| オフライン           | アプリ本体と一度見た背景地図を保存し、圏外でも記録できる                               |

機能ごとの振る舞いは [機能設計書](docs/design/functional-spec.md)、画面と文言は [画面設計書](docs/design/screens.md) にあります。

## 技術構成

- TypeScript、React、Vite、vite-plugin-pwa(GitHub Pages に置く PWA)
- 地図: MapLibre GL JS、背景地図は [OpenFreeMap](https://openfreemap.org/)
- 道路データ: [Overpass API](https://overpass-api.de/)(© OpenStreetMap contributors)
- 塗り判定・集計・経路は Web Worker で動かす(Comlink)。保存は IndexedDB(Dexie)
- 空間索引は Flatbush、経路探索の優先度付きキューは flatqueue
- テストは Vitest(Worker の結合テストは fake-indexeddb)

### 構成

依存は `ui → app → infra / worker → core` の一方向だけで、ESLint が守らせます。

| 層           | 役割                                                                        |
| ------------ | --------------------------------------------------------------------------- |
| `src/core`   | 塗り判定・集計・経路など。React・DOM・保存に依存しない純粋な TypeScript     |
| `src/infra`  | Overpass の取得、位置の入力、ファイル変換、Dexie のテーブル定義(`infra/db`) |
| `src/worker` | engine。core を Web Worker で動かす。IndexedDB に書き込むのはここだけ       |
| `src/app`    | 記録の状態と手順。保存は engine の関数を呼ぶだけ                            |
| `src/ui`     | 画面と地図。保存データは読むだけ                                            |

## 開発

```sh
npm ci
npm run dev        # 開発サーバー
npm run typecheck  # 型の確認
npm run lint       # ESLint(層の依存方向を含む)
npm test           # 単体・結合テスト
npm run coverage   # テスト + core の網羅率(行 90% 以上)
npm run build      # 本番ビルド(dist/)
npm run preview    # ビルドしたものを手元で開く
```

Node.js は `.nvmrc` の版(22)を使います。

`main` に入ると GitHub Actions が GitHub Pages に公開します。CI とテストの仕組みは [docs/quality.md](docs/quality.md)、iPhone 実機での確認手順は [docs/device-check.md](docs/device-check.md) にあります。

## 文書

設計書は [docs/design/](docs/design/) にあります。一覧と、話題ごとにどの文書を正とするかは [docs/README.md](docs/README.md) を見てください。ブランチ名やコミットの決まりは [CONTRIBUTING.md](CONTRIBUTING.md) にあります。

## データの扱い

公開リポジトリなので、自宅の座標や実際の軌跡はコードやテストデータ、画像に入れません。
テストの座標は経度 0・緯度 0 付近の架空のもの、README の画面は海上の架空の町を使い、実データの検証用ファイルは `fixtures/walks/`(git の対象外)に置きます。

アイコンは `public/favicon.svg` から作った PNG です。
