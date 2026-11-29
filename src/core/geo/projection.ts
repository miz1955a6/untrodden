import type { LngLat } from './haversine';
import { EARTH_RADIUS_M } from './haversine';

/** 自宅を原点とする平面座標(東向き x、北向き y、単位 m) */
export interface XY {
  x: number;
  y: number;
}

export interface Projection {
  readonly origin: LngLat;
  toXY(p: LngLat): XY;
  toLngLat(p: XY): LngLat;
}

const RAD = Math.PI / 180;

/**
 * 正距円筒図法による局所平面(塗り判定アルゴリズム仕様書「入力と前処理」)。
 * x = R(λ − λ0)cos φ0、y = R(φ − φ0)。半径 2km 以内なら誤差は 1m 未満
 */
export function createProjection(origin: LngLat): Projection {
  const [lng0, lat0] = origin;
  const kx = EARTH_RADIUS_M * RAD * Math.cos(lat0 * RAD);
  const ky = EARTH_RADIUS_M * RAD;
  return {
    origin,
    toXY: ([lng, lat]) => ({ x: (lng - lng0) * kx, y: (lat - lat0) * ky }),
    toLngLat: ({ x, y }) => [lng0 + x / kx, lat0 + y / ky],
  };
}

export const dist = (a: XY, b: XY) => Math.hypot(b.x - a.x, b.y - a.y);
