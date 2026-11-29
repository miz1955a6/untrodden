import { describe, expect, it } from 'vitest';
import { isWalkable } from '../../core/road/split';
import { buildTileQuery, WALKABLE_FILTER } from './query';

describe('Overpass の問い合わせ', () => {
  it('タイルの範囲を 50m 広げ、南・西・北・東の順に小数第 5 位で入れる', () => {
    // 15/16384/16383 は経度・緯度とも 0〜0.010986°。50m は約 0.00045°
    const q = buildTileQuery('15/16384/16383');
    expect(q).toContain(`way${WALKABLE_FILTER}(-0.00045,-0.00045,0.01144,0.01144)->.w;`);
  });

  it('タイルに掛かる道、その点、点を共有する道の順に取り出す', () => {
    const lines = buildTileQuery('15/16384/16383').split('\n');
    // 時間とメモリの上限を小さく宣言する(混雑時に受け付けられやすくする)
    expect(lines[0]).toBe('[out:json][timeout:20][maxsize:67108864];');
    expect(lines.slice(2)).toEqual([
      'node(w.w)->.n;',
      `way(bn.n)${WALKABLE_FILTER}->.x;`,
      '.n out skel qt;',
      '.w out body qt;',
      '(.x; - .w;)->.o;',
      '.o out skel qt;',
    ]);
  });

  it('道の条件は core の isWalkable と同じ種類を含める・除く', () => {
    const included = WALKABLE_FILTER.match(/\^\(([^)]+)\)\$/)![1]!.split('|');
    for (const h of included) expect(isWalkable({ highway: h })).toBe(true);
    for (const h of ['motorway', 'trunk', 'trunk_link', 'motorway_link']) {
      expect(included).not.toContain(h);
      expect(isWalkable({ highway: h })).toBe(false);
    }
    expect(WALKABLE_FILTER).toContain('["footway"!~"^(sidewalk|crossing)$"]');
    expect(WALKABLE_FILTER).toContain('["service"!~"^(parking_aisle|driveway)$"]');
  });
});
