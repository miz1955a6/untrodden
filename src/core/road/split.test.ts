import { describe, expect, it } from 'vitest';
import type { OsmNode, OsmWay, OverpassResponse } from './split';
import { isWalkable, splitWays } from './split';

// 架空の道路網。点 ID と座標は経度 0・緯度 0 付近の作り物
const node = (id: number, lon: number, lat: number): OsmNode => ({ type: 'node', id, lat, lon });
const way = (id: number, nodes: number[], tags?: Record<string, string>): OsmWay => ({
  type: 'way',
  id,
  nodes,
  ...(tags ? { tags } : {}),
});
const res = (...elements: OverpassResponse['elements']): OverpassResponse => ({ elements });
const road = { highway: 'residential' };

// 東西の道 100(点 1-2-3-4)と、点 2・3 で交わる南北の道 200・300
const grid = () => [
  node(1, 0.0, 0.0),
  node(2, 0.001, 0.0),
  node(3, 0.002, 0.0),
  node(4, 0.003, 0.0),
  node(5, 0.001, 0.001),
  node(6, 0.002, -0.001),
];

describe('区間への分割', () => {
  it('交差点と端点で区切り、ID は 道:始点-終点', () => {
    const { segments, wayIds } = splitWays(
      res(
        ...grid(),
        way(100, [1, 2, 3, 4], { ...road, name: '東西通り' }),
        way(200, [2, 5], road),
        way(300, [3, 6], road),
      ),
    );
    expect(segments.map((s) => s.id)).toEqual([
      '100:1-2',
      '100:2-3',
      '100:3-4',
      '200:2-5',
      '300:3-6',
    ]);
    expect(wayIds).toEqual([100, 200, 300]);
    const s = segments[0]!;
    expect(s.name).toBe('東西通り');
    expect(s.highway).toBe('residential');
    expect(s.coords).toEqual([
      [0, 0],
      [0.001, 0],
    ]);
    expect(s.lengthM).toBeCloseTo(111.2, 0);
    expect(segments[3]!.name).toBeUndefined();
  });

  it('タグのない道(交差点を決めるためだけの道)は区間にしないが、交差点にはする', () => {
    const { segments } = splitWays(res(...grid(), way(100, [1, 2, 3, 4], road), way(200, [2, 5])));
    expect(segments.map((s) => s.id)).toEqual(['100:1-2', '100:2-4']);
  });

  it('歩けない道は区間にせず、その道とだけ共有する点では区切らない', () => {
    const { segments, wayIds } = splitWays(
      res(...grid(), way(100, [1, 2, 3, 4], road), way(200, [2, 5], { highway: 'motorway' })),
    );
    expect(segments.map((s) => s.id)).toEqual(['100:1-4']);
    expect(wayIds).toEqual([100]);
  });

  it('タイルの境目: 片方のタイルからは共有する道がタグなしで届いても、同じ区間になる', () => {
    // タイル A には道 100 と(タグなしの)道 200、タイル B には両方ともタグ付きで届く
    const a = splitWays(
      res(...grid(), way(100, [1, 2, 3, 4], road), way(200, [2, 5]), way(300, [3, 6])),
    );
    const b = splitWays(
      res(...grid(), way(100, [1, 2, 3, 4], road), way(200, [2, 5], road), way(300, [3, 6], road)),
    );
    const pick = (r: typeof a) => r.segments.filter((s) => s.wayId === 100);
    expect(pick(a)).toEqual(pick(b));
  });

  it('同じ道が .w と .o の両方に入っていたら、タグのある方を使う', () => {
    const { segments } = splitWays(
      res(...grid(), way(100, [1, 2, 3, 4]), way(100, [1, 2, 3, 4], road)),
    );
    expect(segments.map((s) => s.id)).toEqual(['100:1-4']);
  });

  it('輪になった道は 1 つの区間、8 の字に交わる点では区切って ID が重なれば #2 を付ける', () => {
    const ring = splitWays(
      res(node(1, 0, 0), node(2, 0.001, 0), node(3, 0.001, 0.001), way(10, [1, 2, 3, 1], road)),
    );
    expect(ring.segments.map((s) => s.id)).toEqual(['10:1-1']);

    const eight = splitWays(
      res(
        node(1, 0, 0),
        node(2, 0.001, 0.001),
        node(3, 0.002, 0),
        node(4, 0.001, -0.001),
        // 1 → 2 → 3 → 4 → 1 → 2(1 と 2 を 2 回通る)
        way(20, [1, 2, 3, 4, 1, 2], road),
      ),
    );
    expect(eight.segments.map((s) => s.id)).toEqual(['20:1-2', '20:2-1', '20:1-2#2']);
  });

  it('点が足りない道と、点が 1 つの道は飛ばす', () => {
    const { segments } = splitWays(
      res(node(1, 0, 0), way(30, [1, 99], road), way(31, [1], road), { type: 'relation' }),
    );
    expect(segments).toEqual([]);
  });
});

describe('歩ける道の条件', () => {
  it.each([
    [{ highway: 'residential' }, true],
    [{ highway: 'footway' }, true],
    [{ highway: 'motorway' }, false],
    [{ highway: 'trunk_link' }, false],
    [{}, false],
    [{ highway: 'pedestrian', area: 'yes' }, false],
    [{ highway: 'service', access: 'private' }, false],
    [{ highway: 'service', access: 'no' }, false],
    [{ highway: 'path', foot: 'no' }, false],
    [{ highway: 'service', service: 'driveway' }, false],
    [{ highway: 'service', service: 'parking_aisle' }, false],
    [{ highway: 'footway', footway: 'sidewalk' }, false],
    [{ highway: 'footway', footway: 'crossing' }, false],
  ])('%o → %s', (tags, ok) => {
    expect(isWalkable(tags as Record<string, string>)).toBe(ok);
  });
});
