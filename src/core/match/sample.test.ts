import { describe, expect, it } from 'vitest';
import type { RawPoint } from '../track/filter';
import { DEFAULT_MATCH_CONFIG } from './config';
import { makeSamples } from './sample';

const p = (x: number, y: number, t: number, part = 0, accuracyM?: number): RawPoint => ({
  x,
  y,
  t,
  part,
  accuracyM,
});

describe('makeSamples', () => {
  it('隣り合う点の間を 5m 以下の間隔で補う', () => {
    const s = makeSamples([p(0, 0, 0), p(12, 0, 12_000)], DEFAULT_MATCH_CONFIG);
    expect(s.map((q) => q.x)).toEqual([0, 4, 8, 12]);
    expect(s[1]!.t).toBe(4000);
  });

  it('精度は両端の点の悪いほう。精度が無ければ 15m とみなす', () => {
    const s = makeSamples([p(0, 0, 0, 0, 5), p(8, 0, 8000, 0, 12)], DEFAULT_MATCH_CONFIG);
    expect(s[0]!.accuracyM).toBe(12);
    const g = makeSamples([p(0, 0, 0), p(8, 0, 8000)], DEFAULT_MATCH_CONFIG);
    expect(g[0]!.accuracyM).toBe(15);
  });

  it('60m を超える間は補わず、別のまとまりにする', () => {
    const s = makeSamples(
      [p(0, 0, 0), p(10, 0, 10_000), p(80, 0, 70_000), p(90, 0, 80_000)],
      DEFAULT_MATCH_CONFIG,
    );
    expect(s.filter((q) => q.x > 10 && q.x < 80)).toEqual([]);
    expect(new Set(s.map((q) => q.chain)).size).toBe(2);
  });

  it('続き番号が変わったら別のまとまりにする', () => {
    const s = makeSamples(
      [p(0, 0, 0, 0), p(10, 0, 10_000, 0), p(20, 0, 20_000, 1), p(30, 0, 30_000, 1)],
      DEFAULT_MATCH_CONFIG,
    );
    expect(s.filter((q) => q.x > 10 && q.x < 20)).toEqual([]);
    expect(s[s.length - 1]!.chain).toBe(1);
  });

  it('進行方向は 8m 以上離れた点の対から取る', () => {
    // 3m 間隔で東へ。隣同士では 8m に届かないので前後に広げる
    const s = makeSamples(
      [p(0, 0, 0), p(3, 0, 3000), p(6, 0, 6000), p(9, 0, 9000)],
      DEFAULT_MATCH_CONFIG,
    );
    for (const q of s) {
      expect(q.heading!.x).toBeCloseTo(1, 9);
      expect(q.heading!.y).toBeCloseTo(0, 9);
    }
  });

  it('8m に届かない(立ち止まっている)ときは進行方向を決めない', () => {
    const s = makeSamples([p(0, 0, 0), p(2, 0, 5000), p(1, 1, 10_000)], DEFAULT_MATCH_CONFIG);
    expect(s.every((q) => q.heading === null)).toBe(true);
  });

  it('点が 1 つだけなら進行方向は無い', () => {
    expect(makeSamples([p(0, 0, 0)], DEFAULT_MATCH_CONFIG)).toEqual([
      { x: 0, y: 0, t: 0, accuracyM: 15, heading: null, chain: 0 },
    ]);
  });
});
