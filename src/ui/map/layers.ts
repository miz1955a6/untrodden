// 塗りのレイヤー(画面設計書「地図の表示仕様」)。色と太さは仮の値
import type { Map as MlMap } from 'maplibre-gl';

export const COLORS = {
  unwalked: '#9AA0A6',
  unwalkedDark: '#5F6368',
  walked: '#F26B1D',
  today: '#FFB680',
  track: '#1B4F9C',
  route: '#1B4F9C',
  routeDark: '#8AB4F8',
  boundary: '#7A7F85',
  me: '#1A73E8',
  cell: '#F2B705',
};

const EMPTY = { type: 'FeatureCollection' as const, features: [] };

/** 縮尺 13 / 16 / 18 での太さ */
const width = (a: number, b: number, c: number) =>
  ['interpolate', ['linear'], ['zoom'], 13, a, 16, b, 18, c] as unknown as number;

const state = (key: string) => ['boolean', ['feature-state', key], false] as unknown as boolean;

export function addPaintLayers(map: MlMap, dark = false): void {
  map.addSource('segments', { type: 'geojson', data: EMPTY, promoteId: 'id' });
  map.addSource('home', { type: 'geojson', data: EMPTY });
  map.addSource('track', { type: 'geojson', data: EMPTY });
  map.addSource('me', { type: 'geojson', data: EMPTY });
  map.addSource('me-accuracy', { type: 'geojson', data: EMPTY });
  map.addSource('outside', { type: 'geojson', data: EMPTY });
  map.addSource('route', { type: 'geojson', data: EMPTY });
  map.addSource('cells', { type: 'geojson', data: EMPTY, promoteId: 'id' });

  map.addLayer({
    id: 'outside',
    type: 'fill',
    source: 'outside',
    // 暗い画面では黒の 50%(画面設計書「表示の細則」)
    paint: { 'fill-color': dark ? '#000000' : '#ffffff', 'fill-opacity': dark ? 0.5 : 0.4 },
  });

  map.addLayer({
    id: 'home-boundary',
    type: 'line',
    source: 'home',
    paint: {
      'line-color': COLORS.boundary,
      'line-width': width(1, 1.5, 2),
      'line-dasharray': [3, 2],
    },
  });
  // 区画の制覇(F-10)。pending は結果の演出で塗り終わるまで隠すマス、fresh は今日制覇したマス
  const conquered = ['boolean', ['get', 'conquered'], false];
  map.addLayer({
    id: 'cells-fill',
    type: 'fill',
    source: 'cells',
    paint: {
      'fill-color': COLORS.cell,
      'fill-opacity': [
        'case',
        state('pending'),
        0,
        state('fresh'),
        0.4,
        conquered,
        0.18,
        0,
      ] as unknown as number,
    },
  });
  map.addLayer({
    id: 'cells-conquered',
    type: 'line',
    source: 'cells',
    filter: conquered as never,
    paint: {
      'line-color': COLORS.cell,
      'line-width': ['case', state('fresh'), 3, 1.5] as unknown as number,
      'line-opacity': ['case', state('pending'), 0, 0.9] as unknown as number,
    },
  });
  map.addLayer({
    id: 'cells-near',
    type: 'line',
    source: 'cells',
    filter: ['boolean', ['get', 'near'], false] as never,
    paint: { 'line-color': COLORS.cell, 'line-width': 1.5, 'line-dasharray': [2, 2] },
  });
  map.addLayer({
    id: 'unwalked',
    type: 'line',
    source: 'segments',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': dark ? COLORS.unwalkedDark : COLORS.unwalked,
      'line-width': width(1, 3, 5),
    },
  });
  map.addLayer({
    id: 'walked',
    type: 'line',
    source: 'segments',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': COLORS.walked,
      'line-width': width(2, 6, 10),
      'line-opacity': ['case', state('walked'), 1, 0] as unknown as number,
    },
  });
  map.addLayer({
    id: 'today',
    type: 'line',
    source: 'segments',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': COLORS.today,
      'line-width': width(3.2, 9.6, 16),
      'line-blur': 3,
      'line-opacity': ['case', state('today'), 0.75, 0] as unknown as number,
    },
  });
  map.addLayer({
    id: 'track',
    type: 'line',
    source: 'track',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': COLORS.track, 'line-width': width(1, 2, 3) },
  });
  // 最寄りの未踏への経路(F-08)。濃い青の破線
  map.addLayer({
    id: 'route',
    type: 'line',
    source: 'route',
    layout: { 'line-join': 'round' },
    paint: {
      'line-color': dark ? COLORS.routeDark : COLORS.route,
      'line-width': width(2, 4, 6),
      'line-dasharray': [1.5, 1],
    },
  });
  map.addLayer({
    id: 'me-accuracy',
    type: 'fill',
    source: 'me-accuracy',
    paint: { 'fill-color': COLORS.me, 'fill-opacity': 0.12 },
  });
  map.addLayer({
    id: 'me',
    type: 'circle',
    source: 'me',
    paint: {
      'circle-color': COLORS.me,
      'circle-radius': 8,
      'circle-stroke-color': '#fff',
      'circle-stroke-width': 2,
    },
  });
  // 区間のタップを拾うための見えない太い線
  map.addLayer({
    id: 'segments-hit',
    type: 'line',
    source: 'segments',
    paint: { 'line-color': '#000000', 'line-width': 18, 'line-opacity': 0 },
  });
}
