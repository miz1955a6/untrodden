# Worker メッセージ仕様書

## 概要と方針

メインスレッドと Web Worker(engine)の間は、Comlink で公開する型付きの関数呼び出しだけでやり取りします。生の postMessage は使いません。型は src/worker/engine.api.ts に置き、両側が同じ型を import します。

| 方針                 | 内容                                                                                                                                                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 小さく渡す           | 境界を越えるのは点のまとまり、区間 ID、集計値、経路の形だけ。区間の形や塗りの全体は両側が IndexedDB から読む                                                                                                       |
| 保存は Worker が行う | IndexedDB への書き込みは軌跡の点も含めてすべて Worker だけが行い、メイン側は読むだけ(書き手が 1 つなので食い違いが起きない)。メイン側は返事が来るまで点をメモリに残し、Worker が落ちたら送り直す                   |
| すべて非同期         | 関数はすべて Promise を返す。メイン側は待つ間も画面を止めない                                                                                                                                                      |
| 無状態に近づける     | Worker がメモリに持つのはグラフ、索引、記録中の散歩の作業中の並びだけ。Worker が落ちても IndexedDB から復元できる                                                                                                  |
| 版を合わせる         | 最初の呼び出し hello() で API の版を確かめる。不一致なら再読み込みを促す(PWA の更新直後の食い違い対策)。版を上げるのは既存の関数の引数・戻り値・意味を変えたときだけで、関数や省略可能な項目を足すだけなら上げない |

## 共通の型

保存データの型(Walk、TrackPoint など)は[機能設計書の「データ設計」](./functional-spec.md)のものをそのまま使います。ここでは境界を越えるための型だけを定めます。

```ts
export const ENGINE_API_VERSION = 2;

type LngLat = [number, number]; // [経度, 緯度]

// メイン → Worker に渡す点(保存する TrackPoint から walkId を除いた形)
interface PointIn {
  seq: number; // 散歩内の通し番号。再送の判定に使う
  part: number;
  t: number; // UTC ミリ秒
  lngLat: LngLat;
  accuracyM?: number;
}

// GPX とバックアップの読み込みで渡す 1 件(infra/gpx、infra/backup が作る)
interface ImportedWalk {
  id?: string; // バックアップなら元の UUID。GPX は無し(engine が振る)
  source: 'live' | 'gpx';
  sourceHash?: string; // GPX の指紋
  gpxName?: string;
  startedAt: number;
  endedAt?: number;
  gapMs?: number;
  updatedAt?: number; // バックアップのみ。同じ UUID のどちらを残すかの判定に使う
  deletedAt?: number; // バックアップのみ。削除の印(points は空)
  points: PointIn[];
}

interface OpenResult {
  apiVersion: number;
  area: AreaSummary | null; // null なら道路データ未取得(S-06 へ)
  recording: {
    // 記録中のまま残った散歩(D-01 の対象)。無ければ null
    walkId: string;
    lastSeq: number; // 「続ける」なら seq はこの次から
    lastPart: number; // 「続ける」なら part はこの +1
  } | null;
  fixed: string[]; // 起動時点検で直したこと
  recomputed: boolean; // progressKey の不一致で塗り直したか
}

interface AreaSummary {
  areaId: string;
  segmentCount: number;
  totalLengthM: number; // 踏破率の分母
}

interface AppendResult {
  newlyWalked: string[]; // この呼び出しで初めて塗った区間
  painted: boolean; // false = 点は保存したが、塗りは道路データ待ち
}

interface ImportResult {
  added: number;
  skipped: number; // UUID または sourceHash が重複
  recomputed: boolean; // 既存より古い散歩を含み、全体を塗り直した
  result?: WalkResult; // 1 件だけ加えたとき(S-03 用)
}

interface Stats {
  percent: number; // 小数第 1 位まで
  walkedLengthM: number;
  totalLengthM: number;
  newSegmentsThisWeek: number;
}

interface WalkResult {
  walkId: string;
  newSegmentIds: string[]; // 歩いた順
  percentBefore: number; // この散歩が初めて塗った区間を除いた踏破率
  percentAfter: number;
  firstNamedStreets: string[];
  milestone?: number; // 超えた節目(5 の倍数)
}

interface Route {
  coords: LngLat[];
  lengthM: number;
  targetSegmentId: string;
}

type OnProgress = (done: number, total: number) => void; // Comlink.proxy で渡す

class EngineError extends Error {
  code: 'NO_AREA' | 'BUSY' | 'INVALID_INPUT' | 'DB_FAILED' | 'VERSION_MISMATCH';
}
```

## 関数一覧

公開する関数は 12 個です。IndexedDB への書き込みはすべてこの関数を通り、メイン側は読むだけです。

| 関数            | 入力                                                                                                 | 出力                         | 書き込むテーブル                                              | 機能         |
| --------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------- | ------------ |
| hello           | —                                                                                                    | { apiVersion }               | —                                                             | 共通         |
| open            | —                                                                                                    | OpenResult                   | 点検で直したもの、塗り直し                                    | 起動、整合性 |
| setArea         | osm: ArrayBuffer(転送)、home: LngLat、radiusM                                                        | AreaSummary                  | areas、segments、settings(home、radiusM)、segmentProgress     | F-01         |
| startWalk       | startedAt: number                                                                                    | { walkId }                   | walks                                                         | F-02         |
| appendPoints    | walkId、points: PointIn\[\]                                                                          | AppendResult                 | trackPoints、walks、segmentProgress                           | F-02、F-03   |
| finishWalk      | walkId                                                                                               | WalkResult または null(破棄) | walks、segmentProgress                                        | F-02〜F-04   |
| importWalks     | items: ImportedWalk\[\]、mode: 'add' または 'replace'、settings?: Settings('replace' のときだけ使う) | ImportResult                 | walks、trackPoints、settings('replace' のみ)、segmentProgress | F-05、F-07   |
| deleteWalk      | walkId                                                                                               | void                         | walks、trackPoints、segmentProgress                           | F-06         |
| updateSettings  | patch: Partial\<Settings>                                                                            | void                         | settings(塗りに関わる値なら segmentProgress も)               | F-06         |
| recomputeAll    | onProgress                                                                                           | void                         | segmentProgress、walks                                        | F-06         |
| getStats        | —                                                                                                    | Stats                        | —                                                             | F-04         |
| nearestUnwalked | from: LngLat                                                                                         | Route または null            | —                                                             | F-08         |

**各関数の取り決め**

- **open**: 起動時に hello の次に 1 度呼ぶ。グラフと索引をメモリに載せ、起動時点検(機能設計書「データの整合性」)を行い、areas.progressKey が今の値と違えば塗り直す。道路データが無くてもエラーにしない
- **setArea**: Overpass の応答は app が取得し、本文を ArrayBuffer のまま Comlink.transfer で渡す。engine が解析・選別・分割(機能設計書 F-01 の手順 2〜7)し、home と radiusM を settings にも書き、続けて全散歩を塗り直してから返る
- **startWalk**: walks に status = recording の散歩を作る。recording の散歩が既にあれば INVALID\_INPUT
- **appendPoints**: 点の保存、walks の pointCount・distanceM・updatedAt の更新、塗りを 1 つのトランザクションで行う。道路データが無いときや setArea・recomputeAll の最中は、点だけを保存して painted = false を返し、終わった時点で engine が自分で追いつく。同じ seq の点は無視する(再送しても安全)。BUSY は返さない
- **finishWalk**: 塗りを確定し、distanceM、endedAt、newSegmentIds、status = done を同じトランザクションで書く。点が 2 つ未満なら散歩を消し、塗った区間も戻して null を返す
- **importWalks**: GPX とバックアップの共通の入口。sourceHash が同じ GPX は飛ばし、同じ UUID は updatedAt が新しい方を残して(削除の印も同じ扱い)、元データを保存する。加えた散歩が既存のどれよりも新しければ塗り足し、古いものを含めば全体を塗り直す(firstWalkId と newSegmentIds は処理の順番で決まるため)。'replace' は元データを丸ごと入れ替えてから塗り直す
- **deleteWalk**: 散歩に deletedAt を付け、点を消し、全体を塗り直す
- **updateSettings**: しきい値など塗りに関わる値が変わったら塗り直す。自宅と半径は updateSettings では変えず、app が新しい範囲で Overpass を取得して setArea に渡す(道路データと範囲が食い違わないよう、両方を setArea が同時に書く)
- **recomputeAll**: 結果をメモリで作り切ってから 1 つのトランザクションで書く。進捗は散歩 1 件ごとに知らせる
- **nearestUnwalked**: 現在地から 2km 以内で未踏に届かなければ null

## 進捗・エラー・同時実行の規則

**同時実行**

- 書き込みを伴う関数は Worker 内の 1 本の待ち行列で順番に処理する。読むだけの関数(hello、getStats、nearestUnwalked)はいつでも即座に返す
- setArea と recomputeAll の実行中に、appendPoints 以外の書き込みを伴う関数が呼ばれたら BUSY を返す。appendPoints は点だけを先に保存する
- 記録中は、範囲の変更・道路の取り直し・再計算・読み込みを画面側で押せなくする(S-05 の項目を無効化)

**進捗**: recomputeAll と setArea は onProgress(done, total) を呼ぶ。画面への反映は 200ms に 1 回までに間引く。

**エラーと画面側の対応**

| コード            | 意味                                                                       | 画面側の対応                                                 |
| ----------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------ |
| NO\_AREA          | 道路データが要る関数(nearestUnwalked など)を、道路データが無いときに呼んだ | S-06 または道路データの取得へ                                |
| BUSY              | 重い処理の最中                                                             | 終わるのを待ってからやり直す                                 |
| INVALID\_INPUT    | 入力の型や値が不正                                                         | 開発時の不具合として記録。利用者には「処理できませんでした」 |
| DB\_FAILED        | IndexedDB への書き込みに失敗(容量不足など)                                 | 何も変わっていない。容量を確かめるよう案内                   |
| VERSION\_MISMATCH | メインと Worker の版が食い違う                                             | B-05 で再読み込みを促す                                      |

**Worker が落ちたとき**

1. メイン側は Worker の error イベント、または hello が 10 秒返らないことで検知する
2. Worker を作り直し、hello → open を呼ぶ
3. 記録中なら、返事を受け取れなかった点のまとまりを appendPoints で送り直す。app は返事が来るまで点をメモリに残しておく。seq が重複しても無視されるので、取りこぼしも二重数えも起きない

**記録中のやり取りの順序**

1. app: startWalk(startedAt) → walkId
2. app: 5 秒ごと(または 20 点たまったら、画面が裏に回ったら)appendPoints(walkId, points) → newlyWalked を ui へ(地図の feature-state と T-01)
3. app: 終了時に残りの点を appendPoints → finishWalk(walkId) → WalkResult を S-03 へ
