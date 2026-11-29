import { describe, expect, it } from 'vitest';
import { haversineM } from '../geo/haversine';
import { classifyNeighborhood, midpointAlong, smallComponents } from './neighborhood';
import type { RoadSegment } from './split';

// 架空の区間(経度 0・緯度 0 付近)。0.001° ≒ 111m
const s = (id: string, from: number, to: number, coords: [number, number][]): RoadSegment => {
  let lengthM = 0;
  for (let i = 1; i < coords.length; i++) lengthM += haversineM(coords[i - 1]!, coords[i]!);
  return { id, wayId: 1, fromNodeId: from, toNodeId: to, coords, lengthM, highway: 'residential' };
};

describe('折れ線の中点', () => {
  it('長さの半分の位置', () => {
    const m = midpointAlong([
      [0, 0],
      [0.001, 0],
      [0.001, 0.002],
    ]);
    expect(m[0]).toBeCloseTo(0.001, 6);
    expect(m[1]).toBeCloseTo(0.0005, 6);
  });

  it('点が 1 つならその点', () => {
    expect(midpointAlong([[1, 2]])).toEqual([1, 2]);
  });
});

describe('連結成分', () => {
  it('合計 200m 未満の孤立した小片だけを切れ端にする', () => {
    const main = [
      s('a', 1, 2, [
        [0, 0],
        [0.001, 0],
      ]),
      s('b', 2, 3, [
        [0.001, 0],
        [0.002, 0],
      ]),
    ];
    const island = [
      s('c', 10, 11, [
        [0.005, 0.005],
        [0.0055, 0.005],
      ]),
      s('d', 11, 12, [
        [0.0055, 0.005],
        [0.006, 0.005],
      ]),
    ];
    // 本体は約 222m、小片は約 111m
    expect([...smallComponents([...main, ...island])].sort()).toEqual(['c', 'd']);
  });
});

describe('近所の判定', () => {
  it('中点が半径内なら近所。端が外に出ていても中点で決める', () => {
    const segs = [
      s('in', 1, 2, [
        [0, 0],
        [0.004, 0],
      ]), // 中点は約 222m
      s('out', 2, 3, [
        [0.004, 0],
        [0.012, 0],
      ]), // 中点は約 890m
    ];
    const flags = classifyNeighborhood(segs, [0, 0], 500);
    expect(flags.get('in')).toEqual({ inRange: true, excluded: false });
    expect(flags.get('out')).toEqual({ inRange: false, excluded: false });
  });
});
