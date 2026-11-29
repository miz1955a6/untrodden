import Flatbush from 'flatbush';
import type { Projection, XY } from '../geo/projection';
import type { LngLat } from '../geo/haversine';

/** 当てはめ用の区間。形は局所平面(m) */
export interface LocalSegment {
  id: string;
  points: XY[];
  /** points[i] までの形に沿った距離 */
  cum: number[];
  /** 局所平面での長さ。通った部分の位置 s はこの長さで測る */
  lengthM: number;
}

export interface SegmentIndex {
  readonly segments: readonly LocalSegment[];
  /** (x, y) から r 以内に外接矩形が掛かる区間 */
  search(x: number, y: number, r: number): LocalSegment[];
  get(id: string): LocalSegment | undefined;
}

export function toLocalSegment(
  id: string,
  coords: readonly LngLat[],
  proj: Projection,
): LocalSegment {
  const points = coords.map((c) => proj.toXY(c));
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    cum.push(cum[i - 1]! + Math.hypot(b.x - a.x, b.y - a.y));
  }
  return { id, points, cum, lengthM: cum[cum.length - 1]! };
}

/** 区間の外接矩形の索引(Flatbush)を作る */
export function buildSegmentIndex(segments: readonly LocalSegment[]): SegmentIndex {
  const byId = new Map(segments.map((s) => [s.id, s]));
  if (segments.length === 0) {
    return { segments, search: () => [], get: (id) => byId.get(id) };
  }
  const fb = new Flatbush(segments.length);
  for (const s of segments) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of s.points) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
    fb.add(minX, minY, maxX, maxY);
  }
  fb.finish();
  return {
    segments,
    search: (x, y, r) => fb.search(x - r, y - r, x + r, y + r).map((i) => segments[i]!),
    get: (id) => byId.get(id),
  };
}
