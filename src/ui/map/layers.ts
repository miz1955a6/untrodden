// 塗りのレイヤー(画面設計書「地図の表示仕様」)。色と太さは仮の値
import type { Map as MlMap } from 'maplibre-gl';

export const COLORS = {
  unwalked: '#9AA0A6',
  walked: '#F26B1D',
  today: '#FFB680',
  track: '#1B4F9C',
  boundary: '#7A7F85',
  me: '#1A73E8',
};

const EMPTY = { type: 'FeatureCollection' as const, features: [] };

/** 縮尺 13 / 16 / 18 での太さ */
const width = (a: number, b: number, c: number) =>
  ['interpolate', ['linear'], ['zoom'], 13, a, 16, b, 18, c] as unknown as number;

const state = (key: string) => ['boolean', ['feature-state', key], false] as unknown as boolean;

export function addPaintLayers(map: MlMap): void {
  map.addSource('segments', { type: 'geojson', data: EMPTY, promoteId: 'id' });
  map.addSource('home', { type: 'geojson', data: EMPTY });
  map.addSource('track', { type: 'geojson', data: EMPTY });
  map.addSource('me', { type: 'geojson', data: EMPTY });
  map.addSource('me-accuracy', { type: 'geojson', data: EMPTY });
  map.addSource('outside', { type: 'geojson', data: EMPTY });

  map.addLayer({
    id: 'outside',
    type: 'fill',
    source: 'outside',
    paint: { 'fill-color': '#ffffff', 'fill-opacity': 0.4 },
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
  map.addLayer({
    id: 'unwalked',
    type: 'line',
    source: 'segments',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': COLORS.unwalked, 'line-width': width(1, 3, 5) },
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
}
