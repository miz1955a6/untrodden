// 位置の入力の継ぎ目(機能設計書「拡張への備え」)。点の整理(core/track)はこの後ろで行う
import type { LngLat } from '../../core/geo/haversine';

/** 位置の 1 回分。緯度経度・精度・時刻だけを持つ */
export interface Fix {
  lngLat: LngLat;
  accuracyM: number;
  /** UTC ミリ秒 */
  t: number;
}

export type LocationErrorCode = 'denied' | 'unavailable' | 'timeout';

export interface LocationError {
  code: LocationErrorCode;
  message: string;
}

export interface LocationSource {
  start(onFix: (fix: Fix) => void, onError: (e: LocationError) => void): void;
  stop(): void;
}
