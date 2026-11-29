// 地図のソースに入れる GeoJSON を作る
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl';
import type { LngLat } from '../../core/geo/haversine';
import { circleRing } from './data';

type Position = [number, number];
type Geometry =
  | { type: 'Point'; coordinates: Position }
  | { type: 'LineString'; coordinates: Position[] }
  | { type: 'MultiLineString'; coordinates: Position[][] }
  | { type: 'Polygon'; coordinates: Position[][] };

export const collection = (...geoms: Geometry[]) => ({
  type: 'FeatureCollection' as const,
  features: geoms.map((geometry) => ({ type: 'Feature' as const, properties: {}, geometry })),
});

export const EMPTY = collection();

export const homeBoundary = (home: LngLat, radiusM: number) =>
  collection({ type: 'LineString', coordinates: circleRing(home, radiusM) });

/** 近所の外を覆う(世界全体から近所の円をくり抜く) */
export const outsideMask = (home: LngLat, radiusM: number) =>
  collection({
    type: 'Polygon',
    coordinates: [
      [
        [-180, -85],
        [180, -85],
        [180, 85],
        [-180, 85],
        [-180, -85],
      ],
      circleRing(home, radiusM).reverse(),
    ],
  });

export const trackLines = (track: LngLat[][]) =>
  collection({
    type: 'MultiLineString',
    coordinates: track.filter((p) => p.length > 1).map((p) => p.map(([x, y]) => [x, y])),
  });

/** 経路の線(現在地から始まる) */
export const routeLine = (coords: LngLat[]) =>
  collection({ type: 'LineString', coordinates: coords.map(([x, y]) => [x, y]) });

export const mePoint = (at: LngLat) => collection({ type: 'Point', coordinates: [at[0], at[1]] });

export const meAccuracy = (at: LngLat, accuracyM: number) =>
  collection({ type: 'Polygon', coordinates: [circleRing(at, accuracyM, 48)] });

/** ソースの中身を差し替える(ソースがまだ無ければ何もしない) */
export function setSource(map: MlMap, id: string, data: unknown): void {
  const src = map.getSource(id) as GeoJSONSource | undefined;
  src?.setData(data as Parameters<GeoJSONSource['setData']>[0]);
}

/** 点の集まりが収まる範囲 */
export function boundsOf(points: LngLat[]): [Position, Position] | null {
  if (points.length === 0) return null;
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return [
    [Math.min(...xs), Math.min(...ys)],
    [Math.max(...xs), Math.max(...ys)],
  ];
}
