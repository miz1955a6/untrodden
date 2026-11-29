import { describe, expect, it } from 'vitest';
import { seg } from '../testing/fixtures';
import { DEFAULT_MATCH_CONFIG, MATCH_VERSION, progressKey } from './config';
import { createGeometricMatcher, footOn } from './matcher';
import type { Sample } from './sample';
import { buildSegmentIndex } from './segmentIndex';

const east = { x: 1, y: 0 };
const sample = (x: number, y: number, heading = east, accuracyM = 10): Sample => ({
  x,
  y,
  t: 0,
  accuracyM,
  heading,
  chain: 0,
});

describe('footOn', () => {
  const L = seg('L', [
    [0, 0],
    [50, 0],
    [50, 50],
  ]);

  it('折れ線の一番近い辺に垂線を下ろし、始点からの位置を返す', () => {
    const f = footOn(L, { x: 55, y: 20 }, 5)!;
    expect(f.d).toBeCloseTo(5, 9);
    expect(f.s).toBeCloseTo(70, 9);
    expect(f.dirY).toBeCloseTo(1, 9);
  });

  it('端から 5m までのはみ出しは許し、位置は端に収める', () => {
    const f = footOn(L, { x: -4, y: 1 }, 5)!;
    expect(f.s).toBe(0);
    expect(f.d).toBeCloseTo(1, 9);
  });

  it('端から 5m を超えてはみ出す足は採らない', () => {
    expect(footOn(L, { x: -6, y: 0 }, 5)).toBeNull();
    expect(footOn(L, { x: 50, y: 56 }, 5)).toBeNull();
  });

  it('長さ 0 の辺は飛ばす', () => {
    const z = seg('Z', [
      [0, 0],
      [0, 0],
      [10, 0],
    ]);
    expect(footOn(z, { x: 5, y: 1 }, 5)!.s).toBeCloseTo(5, 9);
  });
});

describe('createGeometricMatcher', () => {
  const m = createGeometricMatcher(DEFAULT_MATCH_CONFIG);

  it('版は MATCH_VERSION', () => {
    expect(m.version).toBe(MATCH_VERSION);
  });

  it('d が最小の区間に当て、差 3m 以内の候補にも当てる', () => {
    const index = buildSegmentIndex([
      seg('A', [
        [0, 0],
        [100, 0],
      ]),
      seg('B', [
        [0, 4],
        [100, 4],
      ]),
      seg('C', [
        [0, 12],
        [100, 12],
      ]),
    ]);
    const hits = m.match([sample(50, 1)], index);
    expect(hits.map((h) => h.segmentId).sort()).toEqual(['A', 'B']);
  });

  it('進行方向の差が 45° を超える区間には当てない', () => {
    const index = buildSegmentIndex([
      seg('A', [
        [0, 0],
        [100, 0],
      ]),
    ]);
    const diag = { x: Math.SQRT1_2, y: Math.SQRT1_2 };
    const steep = { x: Math.cos(1), y: Math.sin(1) }; // 約 57°
    expect(m.match([sample(50, 1, diag)], index)).toHaveLength(1);
    expect(m.match([sample(50, 1, steep)], index)).toHaveLength(0);
  });

  it('逆向きに歩いても当てる', () => {
    const index = buildSegmentIndex([
      seg('A', [
        [0, 0],
        [100, 0],
      ]),
    ]);
    expect(m.match([sample(50, 1, { x: -1, y: 0 })], index)).toHaveLength(1);
  });

  it('進行方向の無い測点は当てない', () => {
    const index = buildSegmentIndex([
      seg('A', [
        [0, 0],
        [100, 0],
      ]),
    ]);
    expect(m.match([{ ...sample(50, 1), heading: null }], index)).toEqual([]);
  });

  it('区間が無ければ何も当てない', () => {
    expect(m.match([sample(0, 0)], buildSegmentIndex([]))).toEqual([]);
  });
});

describe('progressKey', () => {
  it('道路データの取得日時・判定の版・しきい値のどれかが変われば変わる', () => {
    const base = progressKey(1000, 0.7);
    expect(progressKey(1000, 0.7)).toBe(base);
    expect(progressKey(2000, 0.7)).not.toBe(base);
    expect(progressKey(1000, 0.8)).not.toBe(base);
  });
});
