// メインと Worker(engine)の間の型(Worker メッセージ仕様書が正)。両側が同じ型を import する
import type { LngLat } from '../core/geo/haversine';
import type { Settings } from '../core/model';

export const ENGINE_API_VERSION = 3; // 3: 道路データをタイル単位にした(setArea → setHome と addTiles)

export type { LngLat };

/** メイン → Worker に渡す点(保存する TrackPoint から walkId を除いた形) */
export interface PointIn {
  /** 散歩内の通し番号。再送の判定に使う */
  seq: number;
  part: number;
  /** UTC ミリ秒 */
  t: number;
  lngLat: LngLat;
  accuracyM?: number;
}

/** GPX とバックアップの読み込みで渡す 1 件 */
export interface ImportedWalk {
  /** バックアップなら元の UUID。GPX は無し(engine が振る) */
  id?: string;
  source: 'live' | 'gpx';
  /** GPX の指紋 */
  sourceHash?: string;
  gpxName?: string;
  startedAt: number;
  endedAt?: number;
  gapMs?: number;
  /** バックアップのみ。同じ UUID のどちらを残すかの判定に使う */
  updatedAt?: number;
  /** バックアップのみ。削除の印(points は空) */
  deletedAt?: number;
  points: PointIn[];
}

/** `15/${x}/${y}` */
export type TileId = string;

/** Overpass の応答 1 タイル分(app が取得し、本文を ArrayBuffer のまま転送する) */
export interface TileData {
  tileId: TileId;
  osm: ArrayBuffer;
}

export interface HomeSummary {
  home: LngLat;
  radiusM: number;
  /** 近所のタイルのうち取得済みの数 */
  tilesReady: number;
  tilesTotal: number;
  /** 近所の区間(揃っている分) */
  segmentCount: number;
  /** 踏破率の分母(揃っている分) */
  totalLengthM: number;
}

export interface OpenResult {
  apiVersion: number;
  /** null なら自宅が未設定(S-06 へ) */
  home: HomeSummary | null;
  /** 取得待ちのタイル。app が取りに行く */
  wantedTiles: TileId[];
  /** 記録中のまま残った散歩(D-01 の対象)。無ければ null */
  recording: {
    walkId: string;
    /** 「続ける」なら seq はこの次から */
    lastSeq: number;
    /** 「続ける」なら part はこの +1 */
    lastPart: number;
    /** 「続ける」で記録バーと地図の線を引き継ぐための、ここまでの値 */
    startedAt: number;
    distanceM: number;
    /** 続き番号ごとの軌跡 */
    track: LngLat[][];
    /** ここまでに初めて塗った区間(塗った順) */
    newSegmentIds: string[];
  } | null;
  /** 起動時点検で直したこと */
  fixed: string[];
  /** progressKey の不一致などで塗り直したか */
  recomputed: boolean;
}

export interface SetHomeResult {
  summary: HomeSummary;
  /** 近所に要るがまだ取っていないタイル */
  neededTiles: TileId[];
}

export interface AppendResult {
  /** この呼び出しで初めて塗った区間 */
  newlyWalked: string[];
  /** false = 点は保存したが、塗りの一部は道路データ待ち */
  painted: boolean;
  /** この点の周りで、まだ取っていないタイル */
  missingTiles: TileId[];
}

export interface AddTilesResult {
  added: TileId[];
  /** 完了した散歩に掛かるタイルだったか、区間が変わったので全体を塗り直した */
  recomputed: boolean;
  /** 記録中の散歩で、この追加により初めて塗った区間 */
  newlyWalked: string[];
}

export interface WalkResult {
  walkId: string;
  /** 歩いた順 */
  newSegmentIds: string[];
  /** この散歩が初めて塗った区間を除いた踏破率。自宅が未設定か近所のタイルが揃うまでは null */
  percentBefore: number | null;
  percentAfter: number | null;
  firstNamedStreets: string[];
  /** 超えた節目(5 の倍数) */
  milestone?: number;
  /** この散歩で初めて制覇したマスの ID(F-10)。近所のタイルが揃うまでは空 */
  newCells: string[];
}

export interface ImportResult {
  added: number;
  /** 取り込んだ軌跡が通る、まだ取っていないタイル */
  missingTiles: TileId[];
  /** UUID(手元の方が新しい)または sourceHash が重複 */
  skipped: number;
  /** 既存より古い散歩を含むなどで、全体を塗り直した */
  recomputed: boolean;
  /** 1 件だけ加えたとき(S-03 用) */
  result?: WalkResult;
}

export interface Stats {
  /** 小数第 1 位まで。近所のタイルが揃うまでは null(準備中) */
  percent: number | null;
  /** 近所 */
  walkedLengthM: number;
  /** 近所 */
  totalLengthM: number;
  /** 近所の外 */
  outside: { walkedSegments: number; walkedLengthM: number };
  newSegmentsThisWeek: number;
  /** 近所のマスの制覇(F-10)。近所のタイルが揃うまでは null */
  cells: { conquered: number; total: number } | null;
}

export interface Route {
  coords: LngLat[];
  lengthM: number;
  targetSegmentId: string;
  /** 行き先が「あと少し」のマスの中なら、そのマスと残りの区間数(F-10) */
  cell?: { id: string; remaining: number };
}

/** Comlink.proxy で渡す */
export type OnProgress = (done: number, total: number) => void;

export type EngineErrorCode =
  'NO_HOME' | 'NO_ROADS' | 'BUSY' | 'INVALID_INPUT' | 'DB_FAILED' | 'VERSION_MISMATCH';

export class EngineError extends Error {
  readonly code: EngineErrorCode;
  constructor(code: EngineErrorCode, message: string = code) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
  }
}

/** 利用者が updateSettings で変えられる値(自宅と半径は setHome、派生値は engine が持つ) */
export type SettingsPatch = Partial<Pick<Settings, 'walkedThreshold' | 'lastExportedAt'>>;

/** engine が公開する 13 の関数 */
export interface EngineApi {
  hello(expectedVersion?: number): Promise<{ apiVersion: number }>;
  open(): Promise<OpenResult>;
  setHome(home: LngLat, radiusM: Settings['radiusM']): Promise<SetHomeResult>;
  addTiles(tiles: TileData[], onProgress?: OnProgress): Promise<AddTilesResult>;
  startWalk(startedAt: number): Promise<{ walkId: string }>;
  appendPoints(walkId: string, points: PointIn[]): Promise<AppendResult>;
  finishWalk(walkId: string): Promise<WalkResult | null>;
  importWalks(
    items: ImportedWalk[],
    mode: 'add' | 'replace',
    settings?: Partial<Settings>,
  ): Promise<ImportResult>;
  deleteWalk(walkId: string): Promise<void>;
  updateSettings(patch: SettingsPatch): Promise<void>;
  recomputeAll(onProgress?: OnProgress): Promise<void>;
  getStats(): Promise<Stats>;
  nearestUnwalked(from: LngLat): Promise<Route | null>;
}
