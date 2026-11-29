import { describe, expect, it } from 'vitest';
import { haversineM } from '../geo/haversine';
import {
  expandBounds,
  parseTileId,
  tileBounds,
  tileCenter,
  tileId,
  tileOf,
  tilesForBounds,
  tilesForCircle,
  tilesForPoint,
} from './tiles';

// 座標はすべて架空の点(経度 0・緯度 0 付近、緯度 45° の大西洋上、日付変更線の近く)

describe('タイル番号', () => {
  it('経度 0・緯度 0 のすぐ北東は縮尺 15 の 16384/16383', () => {
    expect(tileOf([0.001, 0.001])).toEqual({ z: 15, x: 16384, y: 16383 });
    expect(tileOf([-0.001, -0.001])).toEqual({ z: 15, x: 16383, y: 16384 });
  });

  it('ID と番号を行き来できる', () => {
    const t = tileOf([0.001, 0.001]);
    expect(tileId(t)).toBe('15/16384/16383');
    expect(parseTileId('15/16384/16383')).toEqual(t);
    expect(() => parseTileId('15/x/1')).toThrow();
  });

  it('タイルの範囲に点が入り、中心は範囲の真ん中', () => {
    for (const p of [
      [0.001, 0.001],
      [-30.5, 45.2],
      [-179.99, -30],
    ] as const) {
      const b = tileBounds(tileOf(p));
      expect(p[0]).toBeGreaterThanOrEqual(b.west);
      expect(p[0]).toBeLessThan(b.east);
      expect(p[1]).toBeGreaterThan(b.south);
      expect(p[1]).toBeLessThanOrEqual(b.north);
      const c = tileCenter(tileOf(p));
      expect(c[0]).toBeCloseTo((b.west + b.east) / 2, 10);
    }
  });

  it('1 辺は赤道で約 1.22km、緯度 45° の東西で約 0.86km', () => {
    const b0 = tileBounds(tileOf([0.001, 0.001]));
    expect(haversineM([b0.west, b0.south], [b0.east, b0.south])).toBeCloseTo(1223, -1);
    const b45 = tileBounds(tileOf([-30.5, 45.2]));
    const mid = (b45.south + b45.north) / 2;
    expect(haversineM([b45.west, mid], [b45.east, mid])).toBeGreaterThan(840);
    expect(haversineM([b45.west, mid], [b45.east, mid])).toBeLessThan(880);
  });

  it('範囲外の緯度は端のタイルに収める', () => {
    expect(tileOf([0, 89.9]).y).toBe(0);
    expect(tileOf([0, -89.9]).y).toBe(2 ** 15 - 1);
  });
});

describe('点の周りのタイル', () => {
  it('タイルの真ん中なら 1 枚だけ', () => {
    const c = tileCenter(tileOf([0.001, 0.001]));
    expect(tilesForPoint(c).map(tileId)).toEqual(['15/16384/16383']);
  });

  it('辺から 50m 以内ならとなりも、角の近くなら 4 枚', () => {
    const b = tileBounds(tileOf([0.001, 0.001]));
    // 西の辺から約 30m 内側
    const nearWest: [number, number] = [b.west + 0.00027, (b.south + b.north) / 2];
    expect(tilesForPoint(nearWest).map(tileId).sort()).toEqual([
      '15/16383/16383',
      '15/16384/16383',
    ]);
    // 南西の角から約 30m
    const nearCorner: [number, number] = [b.west + 0.00027, b.south + 0.00027];
    expect(tilesForPoint(nearCorner)).toHaveLength(4);
    // 西の辺から約 80m 内側なら 1 枚
    const inside: [number, number] = [b.west + 0.00072, (b.south + b.north) / 2];
    expect(tilesForPoint(inside)).toHaveLength(1);
  });

  it('日付変更線をまたぐと反対側の端のタイルを含む', () => {
    const ids = tilesForPoint([179.9999, 0.3]).map((t) => t.x);
    expect(ids).toContain(2 ** 15 - 1);
    expect(ids).toContain(0);
  });
});

describe('近所の円のタイル', () => {
  it('半径 1,200m なら 9〜16 枚、2,200m なら 25〜36 枚(緯度 0 付近は 1 辺が長いので少なめ)', () => {
    const c: [number, number] = [0.003, 0.003];
    const small = tilesForCircle(c, 1200);
    const large = tilesForCircle(c, 2200);
    expect(small.length).toBeGreaterThanOrEqual(4);
    expect(small.length).toBeLessThanOrEqual(16);
    expect(large.length).toBeGreaterThan(small.length);
    expect(large.length).toBeLessThanOrEqual(36);
  });

  it('円に掛からない角のタイルは含めない', () => {
    const c = tileCenter(tileOf([-30.5, 45.2]));
    // タイルの 1 辺(約 0.86km)の半分より少し大きい半径: 上下左右の 4 枚には掛かるが角の 4 枚には掛からない
    const ids = tilesForCircle(c, 600);
    expect(ids).toHaveLength(5);
  });

  it('円の中のどの点のタイルも含む', () => {
    const c: [number, number] = [-30.5, 45.2];
    const ids = new Set(tilesForCircle(c, 1000).map(tileId));
    for (let a = 0; a < 360; a += 15) {
      const r = 990;
      const p: [number, number] = [
        c[0] + (r * Math.cos((a * Math.PI) / 180)) / (111_195 * Math.cos((c[1] * Math.PI) / 180)),
        c[1] + (r * Math.sin((a * Math.PI) / 180)) / 111_195,
      ];
      expect(ids.has(tileId(tileOf(p)))).toBe(true);
    }
  });

  it('日付変更線の近くでも両側のタイルを含む', () => {
    const xs = new Set(tilesForCircle([179.995, 0.3], 1000).map((t) => t.x));
    expect(xs.has(0)).toBe(true);
    expect(xs.has(2 ** 15 - 1)).toBe(true);
  });
});

describe('範囲', () => {
  it('50m 広げると南北は約 50m ずつ広がる', () => {
    const b = { south: 10, north: 10, west: 20, east: 20 };
    const e = expandBounds(b, 50);
    expect(haversineM([20, e.south], [20, e.north])).toBeCloseTo(100, 0);
    expect(haversineM([e.west, 10], [e.east, 10])).toBeCloseTo(100, 0);
  });

  it('日付変更線をまたぐ範囲(west > east)のタイルを数えられる', () => {
    const tiles = tilesForBounds({ south: 0.29, north: 0.3, west: 179.999, east: -179.999 });
    expect([...new Set(tiles.map((t) => t.x))].sort((a, b) => a - b)).toEqual([0, 2 ** 15 - 1]);
  });
});
