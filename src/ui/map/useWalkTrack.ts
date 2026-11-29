// 1 つの散歩を読み、その軌跡を地図に出して全体が収まるように寄せる(S-03 と S-04 の詳細)
import { useEffect, useState } from 'react';
import type { LngLat } from '../../core/geo/haversine';
import type { TrackPoint, Walk } from '../../core/model';
import { pointsOf } from '../../infra/db/db';
import { useDb } from '../session';
import { boundsOf, EMPTY, setSource, trackLines } from './geojson';
import { useMap } from './MapContext';

export function splitParts(points: readonly TrackPoint[]): LngLat[][] {
  const parts: LngLat[][] = [];
  let part: number | null = null;
  for (const p of points) {
    if (p.part !== part) parts.push([]);
    parts[parts.length - 1]!.push(p.lngLat);
    part = p.part;
  }
  return parts;
}

export function useWalkTrack(
  walkId: string | null | undefined,
  padding: { top: number; bottom: number; left: number; right: number },
): { walk: Walk | null; points: TrackPoint[] } {
  const db = useDb();
  const map = useMap();
  const [data, setData] = useState<{ walk: Walk | null; points: TrackPoint[] }>({
    walk: null,
    points: [],
  });
  const { top, bottom, left, right } = padding;

  useEffect(() => {
    if (!walkId) return;
    let alive = true;
    void (async () => {
      const [w, points] = await Promise.all([db.walks.get(walkId), pointsOf(db, walkId)]);
      if (!alive) return;
      setData({ walk: w ?? null, points });
      if (!map) return;
      setSource(map, 'track', trackLines(splitParts(points)));
      const b = boundsOf(points.map((p) => p.lngLat));
      if (b) map.fitBounds(b, { padding: { top, bottom, left, right }, maxZoom: 17 });
    })();
    return () => {
      alive = false;
      if (map) setSource(map, 'track', EMPTY);
    };
  }, [db, map, walkId, top, bottom, left, right]);

  return walkId && data.walk?.id === walkId ? data : { walk: null, points: [] };
}
