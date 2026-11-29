/**
 * 塗り判定のパラメータ(塗り判定アルゴリズム仕様書「パラメータ一覧」が正)。
 * しきい値以外の数値や手順を変えたら MATCH_VERSION を 1 上げる。起動時に全体が塗り直される
 */
export const MATCH_VERSION = 1;

export interface MatchConfig {
  /** これより精度の悪い点を除く */
  maxAccuracyM: number;
  /** 精度のない点(GPX)に仮定する精度 */
  defaultAccuracyM: number;
  /** これより速い移動の点を除く */
  maxSpeedMps: number;
  /** 測点の間隔 */
  sampleSpacingM: number;
  /** これより離れた 2 点は補間しない */
  maxInterpolateGapM: number;
  /** 探索半径 r の下限と上限 */
  searchRadiusMinM: number;
  searchRadiusMaxM: number;
  /** 進行方向と道の向きの差の上限 */
  maxAngleDeg: number;
  /** 進行方向を取る点の最小距離 */
  headingBaseM: number;
  /** 足が区間の端からはみ出してよい距離 */
  endOvershootM: number;
  /** この差以内の候補には両方当てる */
  tieMarginM: number;
  /** 並びを切る、当てはまらない測点の連続数 */
  runBreakMisses: number;
  /** 並びを切る s の飛び */
  runBreakJumpM: number;
  /** 有効な並びの最少の測点数 */
  minRunSamples: number;
  /** 区間がこれより短ければ、有効な並びの最少の測点数を minRunSamplesShort にする */
  shortRunSegmentM: number;
  minRunSamplesShort: number;
  /** この距離まで端に近づいたら端まで延ばす */
  endSnapM: number;
  /** 塗る通過率(20m 以上の区間)。利用者が変えられる */
  walkedThreshold: number;
  /** 短い区間の長さと塗る通過率 */
  shortSegmentM: number;
  shortSegmentThreshold: number;
  /** passCount を増やす 1 回あたりの通過率 */
  passThreshold: number;
}

export const DEFAULT_MATCH_CONFIG: Readonly<MatchConfig> = Object.freeze({
  maxAccuracyM: 30,
  defaultAccuracyM: 15,
  maxSpeedMps: 4,
  sampleSpacingM: 5,
  maxInterpolateGapM: 60,
  searchRadiusMinM: 15,
  searchRadiusMaxM: 25,
  maxAngleDeg: 45,
  headingBaseM: 8,
  endOvershootM: 5,
  tieMarginM: 3,
  runBreakMisses: 3,
  runBreakJumpM: 15,
  minRunSamples: 3,
  shortRunSegmentM: 15,
  minRunSamplesShort: 2,
  endSnapM: 8,
  walkedThreshold: 0.7,
  shortSegmentM: 20,
  shortSegmentThreshold: 0.5,
  passThreshold: 0.5,
});

/** 塗りの前提を表す文字列(settings.progressKey)。どれかが変われば塗り直す */
export function progressKey(roadsRevision: number, walkedThreshold: number): string {
  return `r${roadsRevision}:m${MATCH_VERSION}:t${walkedThreshold}`;
}
