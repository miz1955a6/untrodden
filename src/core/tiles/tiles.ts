// 道路データを取得するタイルの計算(機能設計書 F-01)。Web メルカトルの XYZ タイル
import type { LngLat } from '../geo/haversine';
import { EARTH_RADIUS_M } from '../geo/haversine';

/** 道路データのタイルの縮尺。1 辺は緯度 35° で約 1.0km */
export const ROAD_TILE_ZOOM = 15;

/** Web メルカトルで表せる緯度の上限 */
const MAX_LAT = 85.05112878;

/** 点の周りで取るタイルの余裕(m)。探索半径 25m とはみ出し 5m に余裕を足した値 */
export const POINT_TILE_MARGIN_M = 50;

/** 近所の円に足す余白(m)。境界付近の道の連結を判定するため */
export const NEIGHBORHOOD_MARGIN_M = 200;

/** Overpass に問い合わせる範囲をタイルから広げる幅(m) */
export const QUERY_MARGIN_M = 50;

export interface TileXY {
  z: number;
  x: number;
  y: number;
}

/** 緯度経度の範囲(度) */
export interface Bounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

const RAD = Math.PI / 180;
const clampLat = (lat: number) => Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
const n = (z: number) => 2 ** z;
/** 経度方向のタイル番号を 0〜2^z−1 に折り返す(日付変更線をまたぐため) */
const wrapX = (x: number, z: number) => ((x % n(z)) + n(z)) % n(z);

export function tileId(t: TileXY): string {
  return `${t.z}/${t.x}/${t.y}`;
}

export function parseTileId(id: string): TileXY {
  const m = /^(\d+)\/(\d+)\/(\d+)$/.exec(id);
  if (!m) throw new Error(`タイル ID の形が違います: ${id}`);
  return { z: Number(m[1]), x: Number(m[2]), y: Number(m[3]) };
}

/** 経度緯度 → タイル番号の実数(整数部がタイル番号) */
function toTileFloat([lng, lat]: LngLat, z: number): { fx: number; fy: number } {
  const phi = clampLat(lat) * RAD;
  const fx = ((lng + 180) / 360) * n(z);
  const fy = ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * n(z);
  return { fx, fy };
}

/** その点が入っているタイル */
export function tileOf(p: LngLat, z = ROAD_TILE_ZOOM): TileXY {
  const { fx, fy } = toTileFloat(p, z);
  return { z, x: wrapX(Math.floor(fx), z), y: Math.min(n(z) - 1, Math.max(0, Math.floor(fy))) };
}

const tileLng = (x: number, z: number) => (x / n(z)) * 360 - 180;
const tileLat = (y: number, z: number) =>
  Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n(z)))) / RAD;

export function tileBounds(t: TileXY): Bounds {
  return {
    west: tileLng(t.x, t.z),
    east: tileLng(t.x + 1, t.z),
    north: tileLat(t.y, t.z),
    south: tileLat(t.y + 1, t.z),
  };
}

/** タイルの中心(平面の原点に使う。塗り判定アルゴリズム仕様書「入力と前処理」) */
export function tileCenter(t: TileXY): LngLat {
  const b = tileBounds(t);
  return [(b.west + b.east) / 2, (b.south + b.north) / 2];
}

/** 範囲を四方に m だけ広げる(Overpass に問い合わせる範囲) */
export function expandBounds(b: Bounds, m: number): Bounds {
  const dLat = m / (EARTH_RADIUS_M * RAD);
  const midLat = (b.south + b.north) / 2;
  const dLng = dLat / Math.cos(midLat * RAD);
  return {
    south: clampLat(b.south - dLat),
    north: clampLat(b.north + dLat),
    west: b.west - dLng,
    east: b.east + dLng,
  };
}

/** タイル番号の矩形 [x0..x1] × [y0..y1] に入るタイルを並べる(x は折り返す) */
function tilesInRange(z: number, x0: number, x1: number, y0: number, y1: number): TileXY[] {
  const out: TileXY[] = [];
  const seen = new Set<string>();
  const yMin = Math.max(0, y0);
  const yMax = Math.min(n(z) - 1, y1);
  for (let x = x0; x <= x1; x++) {
    for (let y = yMin; y <= yMax; y++) {
      const t = { z, x: wrapX(x, z), y };
      const id = tileId(t);
      if (!seen.has(id)) {
        seen.add(id);
        out.push(t);
      }
    }
  }
  return out;
}

/** 範囲(度)に掛かるタイル。west > east のときは日付変更線をまたぐ範囲とみなす */
export function tilesForBounds(b: Bounds, z = ROAD_TILE_ZOOM): TileXY[] {
  const east = b.east < b.west ? b.east + 360 : b.east;
  const nw = toTileFloat([b.west, b.north], z);
  const se = toTileFloat([east, b.south], z);
  return tilesInRange(
    z,
    Math.floor(nw.fx),
    Math.floor(se.fx),
    Math.floor(nw.fy),
    Math.floor(se.fy),
  );
}

/**
 * 点の周りで要るタイル: 点が入っているタイルと、点から marginM 以内に辺があるとなりのタイル
 * (機能設計書 F-01「どのタイルが要るか」)
 */
export function tilesForPoint(p: LngLat, marginM = POINT_TILE_MARGIN_M, z = ROAD_TILE_ZOOM) {
  const b = expandBounds({ south: p[1], north: p[1], west: p[0], east: p[0] }, marginM);
  return tilesForBounds(b, z);
}

/**
 * 近所に要るタイル: 中心から radiusM の円に掛かるタイル。
 * 円の外接矩形のタイルのうち、円と重なるものだけを残す
 */
export function tilesForCircle(center: LngLat, radiusM: number, z = ROAD_TILE_ZOOM): TileXY[] {
  const box = expandBounds(
    { south: center[1], north: center[1], west: center[0], east: center[0] },
    radiusM,
  );
  const kx = EARTH_RADIUS_M * RAD * Math.cos(center[1] * RAD);
  const ky = EARTH_RADIUS_M * RAD;
  return tilesForBounds(box, z).filter((t) => {
    const tb = tileBounds(t);
    // 中心からタイルの矩形までの最短距離(局所平面で近似)
    let west = tb.west;
    let east = tb.east;
    // 中心と同じ側に経度をそろえる(日付変更線の近く)
    if (west - center[0] > 180) {
      west -= 360;
      east -= 360;
    } else if (center[0] - east > 180) {
      west += 360;
      east += 360;
    }
    const dx = Math.max(west - center[0], 0, center[0] - east) * kx;
    const dy = Math.max(tb.south - center[1], 0, center[1] - tb.north) * ky;
    return Math.hypot(dx, dy) <= radiusM;
  });
}
