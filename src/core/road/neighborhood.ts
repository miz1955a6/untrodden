// 近所の判定(機能設計書 F-01 の手順 6): 中点が半径内か、孤立した切れ端か
import type { LngLat } from '../geo/haversine';
import { haversineM } from '../geo/haversine';
import type { RoadSegment } from './split';

/** これより短い孤立した小片は踏破率の対象外にする(m) */
export const MIN_COMPONENT_M = 200;

/** 折れ線に沿って半分の長さの位置 */
export function midpointAlong(coords: readonly LngLat[]): LngLat {
  if (coords.length === 1) return coords[0]!;
  const lens: number[] = [];
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const d = haversineM(coords[i - 1]!, coords[i]!);
    lens.push(d);
    total += d;
  }
  let rest = total / 2;
  for (let i = 0; i < lens.length; i++) {
    const d = lens[i]!;
    if (rest <= d || i === lens.length - 1) {
      const a = coords[i]!;
      const b = coords[i + 1]!;
      const f = d === 0 ? 0 : Math.min(1, rest / d);
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    }
    rest -= d;
  }
  return coords[coords.length - 1]!;
}

/**
 * 連結成分ごとの合計の長さが minM 未満の区間の ID。
 * 区間の両端の点 ID でつながりを見る(向きは持たない)
 */
export function smallComponents(
  segments: readonly Pick<RoadSegment, 'id' | 'fromNodeId' | 'toNodeId' | 'lengthM'>[],
  minM = MIN_COMPONENT_M,
): Set<string> {
  const parent = new Map<number, number>();
  const find = (x: number): number => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    // 経路の短縮
    let c = x;
    while (c !== r) {
      const next = parent.get(c)!;
      parent.set(c, r);
      c = next;
    }
    return r;
  };
  const add = (x: number) => {
    if (!parent.has(x)) parent.set(x, x);
  };
  for (const s of segments) {
    add(s.fromNodeId);
    add(s.toNodeId);
    const a = find(s.fromNodeId);
    const b = find(s.toNodeId);
    if (a !== b) parent.set(a, b);
  }
  const total = new Map<number, number>();
  for (const s of segments) {
    const r = find(s.fromNodeId);
    total.set(r, (total.get(r) ?? 0) + s.lengthM);
  }
  const out = new Set<string>();
  for (const s of segments) {
    if ((total.get(find(s.fromNodeId)) ?? 0) < minM) out.add(s.id);
  }
  return out;
}

export interface NeighborhoodFlags {
  inRange: boolean;
  excluded: boolean;
}

/**
 * 全区間について、近所の区間か(中点が半径内)と、切れ端か(連結成分が 200m 未満)を求める。
 * 連結成分は渡した全区間で求めるので、近所のタイルが揃ってから呼ぶ
 */
export function classifyNeighborhood(
  segments: readonly RoadSegment[],
  home: LngLat,
  radiusM: number,
): Map<string, NeighborhoodFlags> {
  const small = smallComponents(segments);
  const out = new Map<string, NeighborhoodFlags>();
  for (const s of segments) {
    out.set(s.id, {
      inRange: haversineM(home, midpointAlong(s.coords)) <= radiusM,
      excluded: small.has(s.id),
    });
  }
  return out;
}
