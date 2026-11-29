// Overpass の問い合わせ(外部データ仕様書「Overpass API による道路データの取得」が正)
import { expandBounds, parseTileId, QUERY_MARGIN_M, tileBounds } from '../../core/tiles/tiles';

/** 初期値の宛先。代わりの宛先は設定で渡せる */
export const DEFAULT_OVERPASS_ENDPOINT = 'https://overpass-api.de/api/interpreter';

/**
 * 最初の宛先が混んでいるときや応答しないときに、やり直しで使う公開インスタンス。
 * 1 回の取得の中で、やり直すたびに次の宛先へ回す
 */
export const FALLBACK_OVERPASS_ENDPOINTS = [
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
] as const;

/**
 * 問い合わせに書くサーバー側の時間上限(秒)。
 * Overpass は宣言が短い問い合わせほど混雑時でも受け付けやすいので、1 タイル分に足りる短さにする
 */
export const QUERY_TIMEOUT_S = 25;

/** 歩ける道の条件。core/road/split の isWalkable と同じ条件にする */
export const WALKABLE_FILTER =
  '["highway"~"^(residential|living_street|unclassified|tertiary|tertiary_link|secondary|secondary_link|primary|primary_link|service|pedestrian|footway|path|steps|track|cycleway)$"]' +
  '["area"!="yes"]["access"!~"^(private|no)$"]["foot"!="no"]' +
  '["service"!~"^(parking_aisle|driveway)$"]["footway"!~"^(sidewalk|crossing)$"]';

/**
 * 1 タイル分の問い合わせ。タイルの範囲を四方に 50m 広げ、
 * そこに掛かる道(.w)と、その道と点を共有する道(.o、点の列だけ)を取る
 */
export function buildTileQuery(tileId: string): string {
  const b = expandBounds(tileBounds(parseTileId(tileId)), QUERY_MARGIN_M);
  const bbox = [b.south, b.west, b.north, b.east].map((v) => v.toFixed(5)).join(',');
  return [
    `[out:json][timeout:${QUERY_TIMEOUT_S}];`,
    `way${WALKABLE_FILTER}(${bbox})->.w;`,
    'node(w.w)->.n;',
    `way(bn.n)${WALKABLE_FILTER}->.x;`,
    '.n out skel qt;',
    '.w out body qt;',
    '(.x; - .w;)->.o;',
    '.o out skel qt;',
  ].join('\n');
}
