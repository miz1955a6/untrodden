import { describe, expect, it } from 'vitest';
import { haversineM } from '../geo/haversine';
import type { LngLat } from '../geo/haversine';
import type { GraphSegment } from './route';
import { nearestUnwalked } from './route';

// 経度 0・緯度 0 付近の架空の格子。0.0009° は約 100m
const D = 0.0009;
const node = (i: number, j: number) => i * 10 + j;
const at = (i: number, j: number): LngLat => [i * D, j * D];
function edge(a: [number, number], b: [number, number]): GraphSegment {
  const coords = [at(...a), at(...b)];
  return {
    id: `${node(...a)}-${node(...b)}`,
    fromNodeId: node(...a),
    toNodeId: node(...b),
    coords,
    lengthM: haversineM(coords[0]!, coords[1]!),
  };
}
// 東西に 0→1→2→3、1 から北へ 1→(1,1)
const net = [
  edge([0, 0], [1, 0]),
  edge([1, 0], [2, 0]),
  edge([2, 0], [3, 0]),
  edge([1, 0], [1, 1]),
];

describe('最寄りの未踏', () => {
  it('いる区間が未踏なら、その区間への足までの経路', () => {
    const r = nearestUnwalked(net, [0.5 * D, 0.0001], () => true);
    expect(r.status).toBe('found');
    if (r.status !== 'found') return;
    expect(r.route.targetSegmentId).toBe('0-10');
    expect(r.route.lengthM).toBeCloseTo(11.1, 0);
  });

  it('近い順に広げ、未踏の区間の端に着いたら止まる', () => {
    // 0-10 の真ん中にいて、未踏は 20-30 と 10-11。10-11 の端(点 10)の方が近い
    const r = nearestUnwalked(net, [0.5 * D, 0], (id) => id === '20-30' || id === '10-11');
    expect(r.status).toBe('found');
    if (r.status !== 'found') return;
    expect(r.route.targetSegmentId).toBe('10-11');
    expect(r.route.lengthM).toBeCloseTo(50, 0);
    expect(r.route.coords[r.route.coords.length - 1]).toEqual(at(1, 0));
  });

  it('経路の形は区間をつないだもので、長さは区間の長さの合計', () => {
    const r = nearestUnwalked(net, [0.5 * D, 0], (id) => id === '20-30');
    expect(r.status).toBe('found');
    if (r.status !== 'found') return;
    expect(r.route.lengthM).toBeCloseTo(150, 0);
    expect(r.route.coords).toEqual([[0.5 * D, 0], at(1, 0), at(2, 0)]);
  });

  it('逆向きにも進める', () => {
    const r = nearestUnwalked(net, [2.5 * D, 0], (id) => id === '0-10');
    expect(r.status).toBe('found');
    if (r.status !== 'found') return;
    expect(r.route.lengthM).toBeCloseTo(150, 0);
    expect(r.route.coords).toEqual([[2.5 * D, 0], at(2, 0), at(1, 0)]);
  });

  it('上限の距離までに届かなければ none、道が遠ければ no-roads', () => {
    expect(
      nearestUnwalked(net, [0.5 * D, 0], (id) => id === '20-30', { maxRouteM: 100 }).status,
    ).toBe('none');
    expect(nearestUnwalked(net, [0.5 * D, 0], () => false).status).toBe('none');
    expect(nearestUnwalked(net, [0.5 * D, 0.01], () => true).status).toBe('no-roads');
    expect(nearestUnwalked([], [0, 0], () => true).status).toBe('no-roads');
  });
});
