import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS_M, haversineM, lineLengthM } from './haversine';

// 実在の場所に寄せないよう、経度 0・緯度 0 付近の架空の座標だけを使う
describe('haversineM', () => {
  it('同じ点は 0m', () => {
    expect(haversineM([0, 0], [0, 0])).toBe(0);
  });

  it('赤道上の経度 1 度は円周の 1/360', () => {
    const expected = (2 * Math.PI * EARTH_RADIUS_M) / 360;
    expect(haversineM([0, 0], [1, 0])).toBeCloseTo(expected, 6);
  });

  it('向きによらず同じ距離', () => {
    const a = [0.001, 0.002] as const;
    const b = [0.003, -0.001] as const;
    expect(haversineM(a, b)).toBeCloseTo(haversineM(b, a), 9);
  });

  it('緯度 60 度では経度方向の距離が赤道の半分', () => {
    const atEquator = haversineM([0, 0], [0.001, 0]);
    const at60 = haversineM([0, 60], [0.001, 60]);
    expect(at60 / atEquator).toBeCloseTo(0.5, 4);
  });
});

describe('lineLengthM', () => {
  it('点が 1 つ以下なら 0m', () => {
    expect(lineLengthM([])).toBe(0);
    expect(lineLengthM([[0, 0]])).toBe(0);
  });

  it('各辺の距離の合計になる', () => {
    const pts = [
      [0, 0],
      [0.001, 0],
      [0.001, 0.001],
    ] as const;
    expect(lineLengthM(pts)).toBeCloseTo(
      haversineM(pts[0], pts[1]) + haversineM(pts[1], pts[2]),
      9,
    );
  });
});
