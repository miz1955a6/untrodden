import { describe, expect, it } from 'vitest';
import type { SegmentProgress } from '../model';
import {
  crossedMilestone,
  firstNamedStreets,
  neighborhoodTotals,
  newSegmentsSince,
  outsideTotals,
  percentOf,
  startOfWeek,
} from './stats';

const segs = [
  { id: 'a', lengthM: 100, inRange: true, excluded: false, name: '一番通り' },
  { id: 'b', lengthM: 300, inRange: true, excluded: false, name: '一番通り' },
  { id: 'c', lengthM: 100, inRange: true, excluded: true },
  { id: 'd', lengthM: 50, inRange: false, excluded: false, name: '二番通り' },
];
const walked = (id: string, firstWalkId: string, at = 0): SegmentProgress => ({
  segmentId: id,
  covered: [],
  coverage: 1,
  walked: true,
  firstWalkId,
  firstWalkedAt: at,
  passCount: 1,
});
const progress = new Map([
  ['a', walked('a', 'w1', 10)],
  ['b', walked('b', 'w2', 20)],
  ['c', walked('c', 'w2', 30)],
  ['d', walked('d', 'w2', 40)],
]);

describe('踏破率', () => {
  it('近所の切れ端でない区間の長さで測る', () => {
    const t = neighborhoodTotals(segs, (id) => progress.get(id));
    expect(t).toEqual({ segmentCount: 2, totalLengthM: 400, walkedLengthM: 400 });
    expect(percentOf(t)).toBe(100);
  });

  it('散歩の前の値は、その散歩が初めて塗った区間を除く', () => {
    const t = neighborhoodTotals(segs, (id) => progress.get(id), 'w2');
    expect(percentOf(t)).toBe(25);
  });

  it('分母が 0 なら 0、小数第 1 位で丸める', () => {
    expect(percentOf({ totalLengthM: 0, walkedLengthM: 0 })).toBe(0);
    expect(percentOf({ totalLengthM: 3, walkedLengthM: 1 })).toBe(33.3);
  });

  it('近所の外は区間の数と長さを数える', () => {
    expect(outsideTotals(segs, (id) => progress.get(id))).toEqual({
      walkedSegments: 1,
      walkedLengthM: 50,
    });
  });
});

describe('節目と初踏破の通り', () => {
  it('5% 刻みを初めて超えたときだけ返す', () => {
    expect(crossedMilestone(9.9, 10)).toBe(10);
    expect(crossedMilestone(3, 16)).toBe(15);
    expect(crossedMilestone(10, 14.9)).toBeUndefined();
    expect(crossedMilestone(0, 4)).toBeUndefined();
  });

  it('同じ名前をほかの散歩で塗っていなければ初踏破', () => {
    expect(firstNamedStreets(['b', 'd'], segs, (id) => progress.get(id), 'w2')).toEqual([
      '二番通り',
    ]);
    expect(firstNamedStreets(['a'], segs, (id) => progress.get(id), 'w1')).toEqual([]);
    const only = new Map([
      ['b', walked('b', 'w2')],
      ['a', walked('a', 'w2')],
    ]);
    expect(firstNamedStreets(['a', 'b'], segs, (id) => only.get(id), 'w2')).toEqual(['一番通り']);
  });
});

describe('今週の新規区間', () => {
  it('週の始まりは月曜 0 時', () => {
    // 2026-11-25(水)12:00 の週は 2026-11-23(月)0:00 から
    const wed = new Date(2026, 10, 25, 12).getTime();
    expect(startOfWeek(wed)).toBe(new Date(2026, 10, 23).getTime());
    const sun = new Date(2026, 10, 29, 23).getTime();
    expect(startOfWeek(sun)).toBe(new Date(2026, 10, 23).getTime());
    const mon = new Date(2026, 10, 30, 0, 0, 1).getTime();
    expect(startOfWeek(mon)).toBe(new Date(2026, 10, 30).getTime());
  });

  it('その時刻以降に初めて塗った区間を数える', () => {
    expect(newSegmentsSince(progress.values(), 20)).toBe(3);
  });
});
