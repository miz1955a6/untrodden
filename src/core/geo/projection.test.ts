import { describe, expect, it } from 'vitest';
import { haversineM } from './haversine';
import { createProjection, dist } from './projection';

// 架空の原点(経度 0・緯度 35 付近の海上)
const origin = [0.01, 35] as const;

describe('createProjection', () => {
  const proj = createProjection(origin);

  it('原点は (0, 0)', () => {
    const p = proj.toXY(origin);
    expect(p.x).toBeCloseTo(0, 9);
    expect(p.y).toBeCloseTo(0, 9);
  });

  it('往復で元に戻る', () => {
    const ll = [0.0234, 35.0123] as const;
    const back = proj.toLngLat(proj.toXY(ll));
    expect(back[0]).toBeCloseTo(ll[0], 12);
    expect(back[1]).toBeCloseTo(ll[1], 12);
  });

  it('2km 以内なら平面の距離とハバーサインの差は 1m 未満', () => {
    const a = proj.toLngLat({ x: -1400, y: 1400 });
    const b = proj.toLngLat({ x: 1400, y: -1400 });
    expect(Math.abs(dist(proj.toXY(a), proj.toXY(b)) - haversineM(a, b))).toBeLessThan(1);
  });

  it('x は東、y は北', () => {
    const east = proj.toXY([origin[0] + 0.001, origin[1]]);
    const north = proj.toXY([origin[0], origin[1] + 0.001]);
    expect(east.x).toBeGreaterThan(0);
    expect(east.y).toBeCloseTo(0, 9);
    expect(north.y).toBeGreaterThan(0);
    expect(north.x).toBeCloseTo(0, 9);
  });
});
