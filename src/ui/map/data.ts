// 地図に出すデータを IndexedDB から読む(読むだけ)
import type { LngLat } from '../../core/geo/haversine';
import { EARTH_RADIUS_M } from '../../core/geo/haversine';
import type { UntroddenDB } from '../../infra/db/db';

type Position = [number, number];

export interface SegmentFeature {
  type: 'Feature';
  id: string;
  properties: { id: string; inRange: boolean; name: string | null; lengthM: number };
  geometry: { type: 'LineString'; coordinates: Position[] };
}

export async function readSegments(db: UntroddenDB) {
  const rows = await db.segments.toArray();
  const features: SegmentFeature[] = rows.map((s) => ({
    type: 'Feature',
    id: s.id,
    properties: { id: s.id, inRange: s.inRange, name: s.name ?? null, lengthM: s.lengthM },
    geometry: { type: 'LineString', coordinates: s.coords.map(([x, y]) => [x, y]) },
  }));
  return { type: 'FeatureCollection' as const, features };
}

export async function readWalked(db: UntroddenDB): Promise<Set<string>> {
  const rows = await db.segmentProgress.toArray();
  return new Set(rows.filter((p) => p.walked).map((p) => p.segmentId));
}

/** 近所の円(地図の境界の線) */
export function circleRing(center: LngLat, radiusM: number, steps = 96): Position[] {
  const [lng, lat] = center;
  const dLat = (radiusM / EARTH_RADIUS_M) * (180 / Math.PI);
  const dLng = dLat / Math.cos((lat * Math.PI) / 180);
  const ring: Position[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    ring.push([lng + dLng * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return ring;
}

/** 円が収まる範囲 [[西, 南], [東, 北]] */
export function circleBounds(center: LngLat, radiusM: number): [Position, Position] {
  const ring = circleRing(center, radiusM, 4);
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  return [
    [Math.min(...xs), Math.min(...ys)],
    [Math.max(...xs), Math.max(...ys)],
  ];
}
