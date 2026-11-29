import { describe, expect, it } from 'vitest';
import type { LngLat } from '../geo/haversine';
import { lineLengthM } from '../geo/haversine';
import type { SegmentProgress } from '../model';
import { tileBounds, tileOf } from '../tiles/tiles';
import { CELL_ZOOM, cellOfSegment, cellStates, cellTotals, newlyConquered } from './cells';

// 赤道付近の 1 マス(縮尺 17 で約 305m 四方)の中に東西の道を並べる
const cell = tileBounds(tileOf([0.001, -0.001], CELL_ZOOM));
const W = cell.west;
const E = cell.east;
const row = (k: number): LngLat => [0, cell.north - ((cell.north - cell.south) * k) / 10];
const seg = (id: string, k: number, from = W + 0.0001, to = E - 0.0001, inRange = true) => {
  const coords: LngLat[] = [
    [from, row(k)[1]],
    [to, row(k)[1]],
  ];
  return { id, coords, lengthM: lineLengthM(coords), inRange, excluded: false };
};
const walked = (id: string, firstWalkId: string, at: number): SegmentProgress => ({
  segmentId: id,
  covered: [],
  coverage: 1,
  walked: true,
  firstWalkId,
  firstWalkedAt: at,
  passCount: 1,
});
const progressFrom = (list: SegmentProgress[]) => {
  const m = new Map(list.map((p) => [p.segmentId, p]));
  return (id: string) => m.get(id);
};

describe('区画の制覇', () => {
  const segs = [1, 2, 3, 4, 5].map((k) => seg(`s${k}`, k));
  const id = cellOfSegment(segs[0]!);

  it('区間は中点のマスに 1 つだけ属する。境目をまたぐ区間も中点の側に数える', () => {
    expect(id).toMatch(/^17\/\d+\/\d+$/);
    const across = seg('x', 5, W - 0.0005, W + 0.002); // 中点は東のマスの中
    expect(cellOfSegment(across)).toBe(id);
    const westward = seg('y', 5, W - 0.002, W + 0.0005); // 中点は西のとなりのマス
    expect(cellOfSegment(westward)).not.toBe(id);
  });

  it('全部塗ると制覇。制覇した日は一番遅い初塗り。残り 3 区間以下は「あと少し」', () => {
    const none = cellStates(segs, progressFrom([])).get(id)!;
    expect(none).toMatchObject({ total: 5, walked: 0, conquered: false, near: false });

    const two = cellStates(segs, progressFrom([walked('s1', 'w1', 10), walked('s2', 'w1', 10)]));
    expect(two.get(id)).toMatchObject({ walked: 2, conquered: false, near: true });

    const all = segs.map((s, i) => walked(s.id, i < 3 ? 'w1' : 'w2', i < 3 ? 10 : 30));
    const done = cellStates(segs, progressFrom(all)).get(id)!;
    expect(done).toMatchObject({ walked: 5, conquered: true, conqueredAt: 30, near: false });
    expect(cellTotals(cellStates(segs, progressFrom(all)))).toEqual({ conquered: 1, total: 1 });

    // w2 の前は制覇していないので、w2 が制覇した
    expect(newlyConquered(segs, progressFrom(all), 'w2')).toEqual([id]);
    expect(newlyConquered(segs, progressFrom(all), 'w1')).toEqual([id]);
    expect(newlyConquered(segs, progressFrom(all), 'w3')).toEqual([]);
  });

  it('合計 200m 未満のマスと、近所の外・切れ端の区間は数えない', () => {
    const short = [seg('a', 3, W + 0.0001, W + 0.001)]; // 約 100m
    expect(cellStates(short, progressFrom([])).size).toBe(0);
    const outside = segs.map((s) => ({ ...s, inRange: false }));
    expect(cellStates(outside, progressFrom([])).size).toBe(0);
    const cut = segs.map((s) => ({ ...s, excluded: true }));
    expect(cellTotals(cellStates(cut, progressFrom([])))).toEqual({ conquered: 0, total: 0 });
  });
});
