// 最寄りの未踏への経路(機能設計書 F-08)。向きを持たないグラフでダイクストラ法
import FlatQueue from 'flatqueue';
import type { LngLat } from '../geo/haversine';
import { createProjection } from '../geo/projection';
import { footOn } from '../match/matcher';
import type { LocalSegment } from '../match/segmentIndex';
import { toLocalSegment } from '../match/segmentIndex';
import type { Segment } from '../model';

export type GraphSegment = Pick<Segment, 'id' | 'fromNodeId' | 'toNodeId' | 'coords' | 'lengthM'>;

export interface Route {
  coords: LngLat[];
  lengthM: number;
  targetSegmentId: string;
  /** 行き先が「あと少し」のマスの中なら、そのマスと残りの区間数(F-10) */
  cell?: { id: string; remaining: number };
}

export type RouteSearch =
  { status: 'no-roads' } | { status: 'none' } | { status: 'found'; route: Route };

export interface RouteOptions {
  /** 現在地から一番近い区間がこれより遠ければ、周りに道が無いとみなす(m) */
  maxSnapM?: number;
  /** これより遠い未踏には案内しない(m) */
  maxRouteM?: number;
}

interface Edge {
  seg: GraphSegment;
  other: number;
  /** この点が区間の始点なら true(区間の向きのまま進む) */
  forward: boolean;
}

/** 区間の形のうち、頭からの位置 s0〜s1 の部分(s0 > s1 なら逆向き) */
function slice(
  local: LocalSegment,
  s0: number,
  s1: number,
  toLngLat: (p: { x: number; y: number }) => LngLat,
) {
  const at = (s: number) => {
    const { points, cum } = local;
    for (let i = 1; i < points.length; i++) {
      if (s <= cum[i]! || i === points.length - 1) {
        const a = points[i - 1]!;
        const b = points[i]!;
        const len = cum[i]! - cum[i - 1]!;
        const f = len === 0 ? 0 : Math.min(1, Math.max(0, (s - cum[i - 1]!) / len));
        return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
      }
    }
    return points[0]!;
  };
  const lo = Math.min(s0, s1);
  const hi = Math.max(s0, s1);
  const pts = [at(lo)];
  local.cum.forEach((c, i) => {
    if (c > lo && c < hi) pts.push(local.points[i]!);
  });
  pts.push(at(hi));
  if (s0 > s1) pts.reverse();
  return pts.map(toLngLat);
}

/**
 * 現在地に一番近い区間に仮の点を置き、そこから距離の近い順に広げて、
 * 未踏の区間(isTarget)の端に最初に届いたところまでの経路を返す
 */
export function nearestUnwalked(
  segments: readonly GraphSegment[],
  from: LngLat,
  isTarget: (segmentId: string) => boolean,
  opt: RouteOptions = {},
): RouteSearch {
  const { maxSnapM = 100, maxRouteM = 2000 } = opt;
  const proj = createProjection(from);
  let start: { seg: GraphSegment; local: LocalSegment; d: number; s: number } | undefined;
  for (const seg of segments) {
    const local = toLocalSegment(seg.id, seg.coords, proj);
    const foot = footOn(local, { x: 0, y: 0 }, 0);
    if (foot && (!start || foot.d < start.d)) start = { seg, local, d: foot.d, s: foot.s };
  }
  if (!start || start.d > maxSnapM) return { status: 'no-roads' };

  const footLngLat = slice(start.local, start.s, start.s, proj.toLngLat)[0]!;
  if (isTarget(start.seg.id)) {
    return {
      status: 'found',
      route: { coords: [from, footLngLat], lengthM: start.d, targetSegmentId: start.seg.id },
    };
  }

  const adj = new Map<number, Edge[]>();
  const link = (node: number, e: Edge) => {
    const list = adj.get(node);
    if (list) list.push(e);
    else adj.set(node, [e]);
  };
  for (const seg of segments) {
    link(seg.fromNodeId, { seg, other: seg.toNodeId, forward: true });
    link(seg.toNodeId, { seg, other: seg.fromNodeId, forward: false });
  }

  const dist = new Map<number, number>();
  const prev = new Map<number, { node: number | null; seg: GraphSegment; forward: boolean }>();
  const queue = new FlatQueue<number>();
  const relax = (
    node: number,
    d: number,
    p: { node: number | null; seg: GraphSegment; forward: boolean },
  ) => {
    if (d < (dist.get(node) ?? Infinity)) {
      dist.set(node, d);
      prev.set(node, p);
      queue.push(node, d);
    }
  };
  // 仮の点から区間の両端へ
  const k = start.seg.lengthM / (start.local.lengthM || 1);
  relax(start.seg.fromNodeId, start.s * k, { node: null, seg: start.seg, forward: false });
  relax(start.seg.toNodeId, (start.local.lengthM - start.s) * k, {
    node: null,
    seg: start.seg,
    forward: true,
  });

  const done = new Set<number>();
  while (queue.length > 0) {
    const u = queue.pop()!;
    if (done.has(u)) continue;
    done.add(u);
    const du = dist.get(u)!;
    if (du > maxRouteM) break;
    const edges = adj.get(u) ?? [];
    const targets = edges.filter((e) => isTarget(e.seg.id)).map((e) => e.seg.id);
    if (targets.length > 0) {
      targets.sort();
      return {
        status: 'found',
        route: { coords: buildCoords(u), lengthM: start.d + du, targetSegmentId: targets[0]! },
      };
    }
    for (const e of edges)
      if (!done.has(e.other))
        relax(e.other, du + e.seg.lengthM, { node: u, seg: e.seg, forward: e.forward });
  }
  return { status: 'none' };

  function buildCoords(end: number): LngLat[] {
    const legs: LngLat[][] = [];
    let node: number | null = end;
    while (node !== null) {
      const p: { node: number | null; seg: GraphSegment; forward: boolean } = prev.get(node)!;
      if (p.node === null) {
        // 仮の点から区間の端まで
        const s1 = p.forward ? start!.local.lengthM : 0;
        legs.push(slice(start!.local, start!.s, s1, proj.toLngLat));
      } else {
        legs.push(p.forward ? [...p.seg.coords] : [...p.seg.coords].reverse());
      }
      node = p.node;
    }
    legs.reverse();
    const out: LngLat[] = [from];
    for (const leg of legs) {
      for (const c of leg) {
        const last = out[out.length - 1]!;
        if (last[0] !== c[0] || last[1] !== c[1]) out.push(c);
      }
    }
    return out;
  }
}
