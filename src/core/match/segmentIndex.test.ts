import { describe, expect, it } from 'vitest';
import { createProjection } from '../geo/projection';
import { haversineM } from '../geo/haversine';
import { buildSegmentIndex, toLocalSegment } from './segmentIndex';

describe('toLocalSegment', () => {
  it('局所平面に変換し、形に沿った長さを持つ', () => {
    const proj = createProjection([0, 0]);
    const coords = [
      [0, 0],
      [0.001, 0],
      [0.001, 0.001],
    ] as const;
    const s = toLocalSegment('X', [...coords], proj);
    const expected = haversineM(coords[0], coords[1]) + haversineM(coords[1], coords[2]);
    expect(s.lengthM).toBeCloseTo(expected, 1);
    expect(s.cum).toHaveLength(3);
  });
});

describe('buildSegmentIndex', () => {
  const proj = createProjection([0, 0]);
  const a = toLocalSegment(
    'A',
    [
      [0, 0],
      [0.001, 0],
    ],
    proj,
  );
  const b = toLocalSegment(
    'B',
    [
      [0.01, 0.01],
      [0.011, 0.01],
    ],
    proj,
  );
  const index = buildSegmentIndex([a, b]);

  it('外接矩形が r 以内に掛かる区間を返す', () => {
    expect(index.search(50, 10, 15).map((s) => s.id)).toEqual(['A']);
    expect(index.search(50, 100, 15)).toEqual([]);
  });

  it('ID で引ける', () => {
    expect(index.get('B')).toBe(b);
    expect(index.get('none')).toBeUndefined();
  });
});
