// 結合テスト用の架空の道路網と軌跡。経度 0・緯度 0 のすぐ北東(タイル 15/16384/16383)で、実在の場所ではない
import type { LngLat } from '../../core/geo/haversine';
import { haversineM } from '../../core/geo/haversine';
import type { OsmNode, OsmWay, OverpassResponse } from '../../core/road/split';
import { expandBounds, parseTileId, QUERY_MARGIN_M, tileBounds } from '../../core/tiles/tiles';
import type { PointIn, TileData } from '../engine.api';

/** 主に使うタイル(経度・緯度とも 0〜約 0.011°)と、その東どなり */
export const T0 = '15/16384/16383';
export const T1 = '15/16385/16383';

/** T0 の真ん中。自宅に使う */
export const CENTER: LngLat = [0.0055, 0.0055];

export interface World {
  nodes: Map<number, LngLat>;
  ways: OsmWay[];
}

const residential = { highway: 'residential' };

/**
 * - 十字路: 東西の道 101(点 1-2-3)と南北の道 102(点 4-2-5)が真ん中の点 2 で交わる。区間は 4 本、各約 278m
 * - タイルの境目をまたぐ道: 東西の道 201(点 11-12-13-14)が T0 から T1 へ延び、点 13 で T1 の南北の道 202(点 21-13-22)と交わる
 */
export function baseWorld(): World {
  const nodes = new Map<number, LngLat>([
    [1, [0.003, 0.0055]],
    [2, [0.0055, 0.0055]],
    [3, [0.008, 0.0055]],
    [4, [0.0055, 0.003]],
    [5, [0.0055, 0.008]],
    [11, [0.009, 0.0055]],
    [12, [0.01, 0.0055]],
    [13, [0.012, 0.0055]],
    [14, [0.013, 0.0055]],
    [21, [0.012, 0.004]],
    [22, [0.012, 0.007]],
  ]);
  const ways: OsmWay[] = [
    { type: 'way', id: 101, nodes: [1, 2, 3], tags: { ...residential, name: '一番通り' } },
    { type: 'way', id: 102, nodes: [4, 2, 5], tags: residential },
    { type: 'way', id: 201, nodes: [11, 12, 13, 14], tags: { ...residential, name: '境目通り' } },
    { type: 'way', id: 202, nodes: [21, 13, 22], tags: residential },
  ];
  return { nodes, ways };
}

/** 道 101 の途中(点 1 と 2 の間)に点 6 を足し、そこから北へ道 103 を延ばす(地図の編集) */
export function editedWorld(): World {
  const w = baseWorld();
  w.nodes.set(6, [0.00425, 0.0055]);
  w.nodes.set(7, [0.00425, 0.0075]);
  w.ways = w.ways.map((way) => (way.id === 101 ? { ...way, nodes: [1, 6, 2, 3] } : way));
  w.ways.push({ type: 'way', id: 103, nodes: [6, 7], tags: residential });
  return w;
}

/**
 * Overpass の応答をまねる: タイルの範囲(+50m)に点がある道と、その道と点を共有する道(タグなし)。
 * 応答に含めた道の点はすべて返す
 */
export function responseFor(world: World, id: string): OverpassResponse {
  const b = expandBounds(tileBounds(parseTileId(id)), QUERY_MARGIN_M);
  const inside = ([lng, lat]: LngLat) =>
    lng >= b.west && lng <= b.east && lat >= b.south && lat <= b.north;
  const main = world.ways.filter((w) => w.nodes.some((n) => inside(world.nodes.get(n)!)));
  const mainIds = new Set(main.map((w) => w.id));
  const mainNodes = new Set(main.flatMap((w) => w.nodes));
  const others = world.ways
    .filter((w) => !mainIds.has(w.id) && w.nodes.some((n) => mainNodes.has(n)))
    .map(({ type, id: wid, nodes }) => ({ type, id: wid, nodes }));
  const nodeIds = new Set([...main, ...others].flatMap((w) => w.nodes));
  const nodes: OsmNode[] = [...nodeIds].map((n) => {
    const [lon, lat] = world.nodes.get(n)!;
    return { type: 'node', id: n, lat, lon };
  });
  return { elements: [...nodes, ...main, ...others] };
}

export function tileData(world: World, id: string): TileData {
  const osm = new TextEncoder().encode(JSON.stringify(responseFor(world, id)))
    .buffer as ArrayBuffer;
  return { tileId: id, osm };
}

export interface WalkOpt {
  t0?: number;
  seq0?: number;
  part?: number;
  /** 秒速(m) */
  speed?: number;
  stepM?: number;
  accuracyM?: number;
}

/** 折れ線(経度緯度)に沿って一定の速さで歩いた点 */
export function walkPoints(path: LngLat[], opt: WalkOpt = {}): PointIn[] {
  const { t0 = 0, seq0 = 0, part = 0, speed = 1.2, stepM = 6, accuracyM = 8 } = opt;
  const out: PointIn[] = [];
  let travelled = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i]!;
    const b = path[i + 1]!;
    const len = haversineM(a, b);
    const n = Math.max(1, Math.round(len / stepM));
    for (let k = i === 0 ? 0 : 1; k <= n; k++) {
      const f = k / n;
      out.push({
        seq: seq0 + out.length,
        part,
        t: t0 + ((travelled + len * f) / speed) * 1000,
        lngLat: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f],
        accuracyM,
      });
    }
    travelled += len;
  }
  return out;
}

/** 道 101 を西の端から東の端まで歩く */
export const alongFirstStreet = (opt?: WalkOpt) =>
  walkPoints(
    [
      [0.003, 0.0055],
      [0.008, 0.0055],
    ],
    opt,
  );
/** 道 102 を南の端から北の端まで歩く */
export const alongSecondStreet = (opt?: WalkOpt) =>
  walkPoints(
    [
      [0.0055, 0.003],
      [0.0055, 0.008],
    ],
    opt,
  );
/** 道 201 を西の端から東の端まで歩く(T0 から T1 へ境目をまたぐ) */
export const acrossBorder = (opt?: WalkOpt) =>
  walkPoints(
    [
      [0.009, 0.0055],
      [0.013, 0.0055],
    ],
    opt,
  );

export const DAY = 86_400_000;
