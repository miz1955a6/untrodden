import { describe, expect, it } from 'vitest';
import type { RawPoint } from './filter';
import { GPX_FILTER, RECORDING_FILTER, filterPoints, judgePoint } from './filter';

const pt = (x: number, t: number, accuracyM?: number, part = 0): RawPoint => ({
  x,
  y: 0,
  t: t * 1000,
  part,
  accuracyM,
});

describe('filterPoints(記録時)', () => {
  it('精度 30m 超の点を捨てる', () => {
    const out = filterPoints([pt(0, 0, 5), pt(10, 5, 40), pt(20, 10, 5)], RECORDING_FILTER);
    expect(out.map((p) => p.x)).toEqual([0, 20]);
  });

  it('秒速 4m を超える点を捨てる', () => {
    const out = filterPoints([pt(0, 0, 5), pt(100, 5, 5), pt(10, 10, 5)], RECORDING_FILTER);
    expect(out.map((p) => p.x)).toEqual([0, 10]);
  });

  it('5m 未満の点は間引く', () => {
    const out = filterPoints([pt(0, 0, 5), pt(3, 2, 5), pt(6, 4, 5)], RECORDING_FILTER);
    expect(out.map((p) => p.x)).toEqual([0, 6]);
  });

  it('同じ時刻なら精度の良い 1 つを残す', () => {
    const out = filterPoints([pt(0, 0, 10), pt(1, 0, 5), pt(2, 0, 8)], RECORDING_FILTER);
    expect(out).toEqual([pt(1, 0, 5)]);
  });

  it('続き番号が変われば速さと間引きを見ない', () => {
    const out = filterPoints([pt(0, 0, 5, 0), pt(200, 1, 5, 1)], RECORDING_FILTER);
    expect(out).toHaveLength(2);
  });

  it('時刻が戻った点は捨てる', () => {
    expect(judgePoint(pt(10, 1), pt(0, 5), RECORDING_FILTER)).toBe('drop');
  });
});

describe('filterPoints(GPX)', () => {
  it('精度では捨てない', () => {
    const out = filterPoints([pt(0, 0, 50), pt(10, 5, 50)], GPX_FILTER);
    expect(out).toHaveLength(2);
  });
});
