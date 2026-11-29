// 背景地図の配信元(機能設計書「拡張への備え」の継ぎ目)。配信元を替えるときはここだけ直す
/** OpenFreeMap の淡い灰色調のスタイル。将来は取得して色を調整したものを同梱する(外部データ仕様書) */
export const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';

/** スタイルを取れないとき(圏外など)の無地の背景。塗りと未踏はこの上にも描ける */
export const FALLBACK_STYLE = {
  version: 8 as const,
  sources: {},
  layers: [
    { id: 'background', type: 'background' as const, paint: { 'background-color': '#eceae4' } },
  ],
};

/** 背景地図のスタイルを取るのを待つ上限(ms) */
export const STYLE_TIMEOUT_MS = 8_000;

/** 道路データの出典。背景地図のスタイルの出典に足す */
export const ROADS_ATTRIBUTION =
  '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>';
