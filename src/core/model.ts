// 保存データの型(機能設計書「データ設計」が正)。座標は [経度, 緯度]、距離は m、時刻は UTC のミリ秒
import type { LngLat } from './geo/haversine';

export type { LngLat };

/** 区間上の範囲 [開始 m, 終了 m] */
export type Interval = [start: number, end: number];

export interface Walk {
  id: string;
  source: 'live' | 'gpx';
  status: 'recording' | 'done';
  startedAt: number;
  endedAt?: number;
  /** 途切れをまたぐ距離は含めない */
  distanceM: number;
  /** 途切れていた時間の合計 */
  gapMs: number;
  pointCount: number;
  /** この散歩で初めて塗った区間(塗った順) */
  newSegmentIds: string[];
  gpxName?: string;
  updatedAt: number;
  /** GPX の二重取り込み防止 */
  sourceHash?: string;
  /** 削除の印。行は残し、点は消す */
  deletedAt?: number;
}

export interface TrackPoint {
  walkId: string;
  /** 散歩内の通し番号 */
  seq: number;
  /** 続き番号(途切れたら +1) */
  part: number;
  t: number;
  lngLat: LngLat;
  /** GPX には無いことが多い */
  accuracyM?: number;
}

export interface Settings {
  home: LngLat;
  radiusM: 500 | 1000 | 2000;
  /** 塗る通過率(20m 以上の区間)。初期値 0.7 */
  walkedThreshold: number;
  schemaVersion: number;
  lastExportedAt?: number;
  /** 区間の ID や形が変わるたびに +1(派生値。書き出さない) */
  roadsRevision: number;
  /** 塗りの前提(roadsRevision・matchVersion・しきい値)。食い違えば塗り直す(派生値。書き出さない) */
  progressKey: string;
}

/** 道路データを取得する単位。縮尺 15 のタイル(機能設計書 F-01) */
export interface Tile {
  /** `15/${x}/${y}` */
  id: string;
  /** wanted = 要るがまだ取れていない */
  status: 'wanted' | 'ready';
  fetchedAt?: number;
  lastTriedAt?: number;
  /** このタイルの応答に含まれた区間の数 */
  segmentCount: number;
}

export interface Segment {
  /** `${wayId}:${fromNodeId}-${toNodeId}`(重複時は末尾に #2, #3)。どのタイルから取っても同じ */
  id: string;
  wayId: number;
  fromNodeId: number;
  toNodeId: number;
  coords: LngLat[];
  lengthM: number;
  highway: string;
  name?: string;
  /** 中点が近所の円の内側(自宅や半径を変えたら求め直す) */
  inRange: boolean;
  /** 孤立した切れ端 */
  excluded: boolean;
}

export interface SegmentProgress {
  segmentId: string;
  /** 通った部分。重なりは合併済み、開始の昇順 */
  covered: Interval[];
  /** 0〜1 */
  coverage: number;
  walked: boolean;
  firstWalkId?: string;
  firstWalkedAt?: number;
  passCount: number;
}
