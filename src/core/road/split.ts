// Overpass の応答から区間を作る(機能設計書 F-01 の手順 2〜4、外部データ仕様書「取り込みの手順」)
import type { LngLat } from '../geo/haversine';
import { lineLengthM } from '../geo/haversine';

export interface OsmNode {
  type: 'node';
  id: number;
  lat: number;
  lon: number;
}

export interface OsmWay {
  type: 'way';
  id: number;
  nodes: number[];
  /** タグが無いのは、交差点を決めるためだけにもらった道(問い合わせの .o) */
  tags?: Record<string, string>;
}

export interface OverpassResponse {
  elements: Array<OsmNode | OsmWay | { type: string }>;
}

/** 道路データの区間(保存する Segment から、近所の判定を除いたもの) */
export interface RoadSegment {
  id: string;
  wayId: number;
  fromNodeId: number;
  toNodeId: number;
  coords: LngLat[];
  lengthM: number;
  highway: string;
  name?: string;
}

const INCLUDED_HIGHWAYS = new Set([
  'residential',
  'living_street',
  'unclassified',
  'tertiary',
  'tertiary_link',
  'secondary',
  'secondary_link',
  'primary',
  'primary_link',
  'service',
  'pedestrian',
  'footway',
  'path',
  'steps',
  'track',
  'cycleway',
]);

/**
 * 歩ける道かどうか(機能設計書 F-01「対象にする道」)。
 * Overpass の問い合わせと同じ条件で、受け取った後にも確かめる
 */
export function isWalkable(tags: Record<string, string>): boolean {
  const highway = tags['highway'];
  if (!highway || !INCLUDED_HIGHWAYS.has(highway)) return false;
  if (tags['area'] === 'yes') return false;
  if (tags['access'] === 'private' || tags['access'] === 'no') return false;
  if (tags['foot'] === 'no') return false;
  if (tags['service'] === 'parking_aisle' || tags['service'] === 'driveway') return false;
  if (tags['footway'] === 'sidewalk' || tags['footway'] === 'crossing') return false;
  return true;
}

export interface SplitResult {
  segments: RoadSegment[];
  /** 区間にした道の ID(保存のとき、この道の古い区間を置き換える) */
  wayIds: number[];
}

/**
 * 応答の道を交差点と端点で区切って区間にする。
 * 交差点 = 2 本以上の歩ける道(タグなしの道も含む)で使われる点、または同じ道に 2 回現れる点。
 * 区切り方は応答に含まれる道の組だけで決まるので、同じ道をどのタイルから取っても同じ区間になる
 */
export function splitWays(res: OverpassResponse): SplitResult {
  const coords = new Map<number, LngLat>();
  const ways = new Map<number, OsmWay>();
  for (const el of res.elements) {
    if (el.type === 'node') {
      const n = el as OsmNode;
      coords.set(n.id, [n.lon, n.lat]);
    } else if (el.type === 'way') {
      const w = el as OsmWay;
      const prev = ways.get(w.id);
      // 同じ道が .w と .o の両方に入っていたら、タグのある方を使う
      if (!prev || (!prev.tags && w.tags)) ways.set(w.id, w);
    }
  }

  // 各点が何回使われているか(道をまたいでも、同じ道の中でも数える)
  const uses = new Map<number, number>();
  for (const w of ways.values()) {
    // 除いた道(高速道路など)とだけ共有する点は交差点にしない
    if (w.tags && !isWalkable(w.tags)) continue;
    const seen = new Set<number>();
    for (let i = 0; i < w.nodes.length; i++) {
      const id = w.nodes[i]!;
      // 閉じた道の始点と終点は同じ点なので、自分自身との交わりとしては数えない
      const closingEnd = i === w.nodes.length - 1 && id === w.nodes[0] && w.nodes.length > 1;
      if (seen.has(id) && closingEnd) continue;
      seen.add(id);
      uses.set(id, (uses.get(id) ?? 0) + 1);
    }
  }

  const segments: RoadSegment[] = [];
  const wayIds: number[] = [];
  const sortedWays = [...ways.values()].sort((a, b) => a.id - b.id);
  for (const w of sortedWays) {
    if (!w.tags || !isWalkable(w.tags)) continue;
    if (w.nodes.length < 2 || w.nodes.some((id) => !coords.has(id))) continue;
    wayIds.push(w.id);
    const usedIds = new Map<string, number>();
    let start = 0;
    for (let i = 1; i < w.nodes.length; i++) {
      const last = i === w.nodes.length - 1;
      if (!last && (uses.get(w.nodes[i]!) ?? 0) < 2) continue;
      const nodeIds = w.nodes.slice(start, i + 1);
      const from = nodeIds[0]!;
      const to = nodeIds[nodeIds.length - 1]!;
      const base = `${w.id}:${from}-${to}`;
      const count = (usedIds.get(base) ?? 0) + 1;
      usedIds.set(base, count);
      const line = nodeIds.map((id) => coords.get(id)!);
      segments.push({
        id: count === 1 ? base : `${base}#${count}`,
        wayId: w.id,
        fromNodeId: from,
        toNodeId: to,
        coords: line,
        lengthM: lineLengthM(line),
        highway: w.tags['highway']!,
        ...(w.tags['name'] ? { name: w.tags['name'] } : {}),
      });
      start = i;
    }
  }
  return { segments, wayIds };
}
