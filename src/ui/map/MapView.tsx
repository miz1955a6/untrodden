// 全画面の土台の地図。塗り・未踏・近所の境界・今日の軌跡・現在地を描く(画面設計書「地図の表示仕様」)
import 'maplibre-gl/dist/maplibre-gl.css';
import { Map as MapLibreMap, Popup, setWorkerUrl } from 'maplibre-gl';
// MapLibre の描画用 Worker。既定では同じフォルダから探すため、Vite に配置させた URL を渡す
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { MapMouseEvent, Map as MlMap, StyleSpecification } from 'maplibre-gl';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ROADS_ATTRIBUTION } from '../../config/map';
import { useDb, useSessionState } from '../session';
import { circleBounds, readSegments, readWalked } from './data';
import {
  EMPTY,
  homeBoundary,
  meAccuracy,
  mePoint,
  outsideMask,
  setSource,
  trackLines,
} from './geojson';
import { darkStyle } from './darkStyle';
import { addPaintLayers } from './layers';
import { segmentInfo } from './segmentInfo';
import styles from './MapView.module.css';
import { loadBaseStyle } from './style';

setWorkerUrl(maplibreWorkerUrl);

const NO_IDS: string[] = [];
/** 自宅が未設定のときに開く場所(縮尺を引いた日本全体) */
const FIRST_VIEW = { center: [137.5, 37.5] as [number, number], zoom: 4 };

/** 端末が暗い画面か(切り替えに追従する) */
const DARK_QUERY = '(prefers-color-scheme: dark)';
function subscribeScheme(cb: () => void) {
  const mq = globalThis.matchMedia?.(DARK_QUERY);
  mq?.addEventListener('change', cb);
  return () => mq?.removeEventListener('change', cb);
}
const isDark = () => globalThis.matchMedia?.(DARK_QUERY).matches ?? false;

const styleFor = (base: StyleSpecification, dark: boolean) => (dark ? darkStyle(base) : base);

export function MapView({ onMap }: { onMap: (map: MlMap | null) => void }) {
  const container = useRef<HTMLDivElement>(null);
  const db = useDb();
  const [map, setMap] = useState<MlMap | null>(null);
  /** スタイルを読み込み直すたびに増える(ソースとレイヤーを作り直したので描き直す) */
  const [styleVersion, setStyleVersion] = useState(0);
  const dark = useSyncExternalStore(subscribeScheme, isDark);
  const base = useRef<StyleSpecification | null>(null);
  const phase = useSessionState((s) => s.phase);
  const home = useSessionState((s) => s.home);
  const roadsVersion = useSessionState((s) => s.roadsVersion);
  const progressVersion = useSessionState((s) => s.progressVersion);
  const track = useSessionState((s) => s.recording?.track ?? null);
  const fix = useSessionState((s) => s.recording?.lastFix ?? null);
  const hold = useSessionState((s) => s.hold);
  const today = useSessionState(
    (s) => s.highlight ?? s.result?.newSegmentIds ?? s.recording?.newSegmentIds ?? NO_IDS,
  );
  const darkRef = useRef(dark);

  // 地図を作る(1 回だけ)
  useEffect(() => {
    let cancelled = false;
    let created: MlMap | null = null;
    void loadBaseStyle().then((style) => {
      if (cancelled || !container.current) return;
      base.current = style;
      const m = new MapLibreMap({
        container: container.current,
        style: styleFor(style, darkRef.current),
        ...FIRST_VIEW,
        attributionControl: { compact: true, customAttribution: ROADS_ATTRIBUTION },
        pitchWithRotate: false,
        dragRotate: false,
      });
      m.touchZoomRotate.disableRotation();
      created = m;
      // スタイルを読み込むたびに(最初と、明るさの切り替え)塗りのレイヤーを足し直す
      m.on('style.load', () => {
        if (cancelled) return;
        addPaintLayers(m, darkRef.current);
        setStyleVersion((v) => v + 1);
        setMap(m);
        onMap(m);
      });
    });
    return () => {
      cancelled = true;
      created?.remove();
      onMap(null);
    };
  }, [onMap]);

  // 明るい画面と暗い画面の切り替え
  useEffect(() => {
    if (darkRef.current === dark) return;
    darkRef.current = dark;
    if (map && base.current) map.setStyle(styleFor(base.current, dark));
  }, [map, dark]);

  // 区間のタップで吹き出し(道の名前、長さ、初めて歩いた日)。地図の画面と結果の画面だけ
  const phaseRef = useRef(phase);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);
  useEffect(() => {
    if (!map) return;
    let popup: Popup | null = null;
    const onClick = async (e: MapMouseEvent) => {
      if (phaseRef.current !== 'home' && phaseRef.current !== 'result') return;
      const f = map.queryRenderedFeatures(e.point, { layers: ['segments-hit'] })[0];
      popup?.remove();
      popup = null;
      if (!f || typeof f.id !== 'string') return;
      const info = await segmentInfo(db, f.id);
      if (!info) return;
      popup = new Popup({ closeButton: false, maxWidth: '240px', className: styles.popup })
        .setLngLat(e.lngLat)
        .setDOMContent(info)
        .addTo(map);
    };
    const handler = (e: MapMouseEvent) => void onClick(e);
    map.on('click', handler);
    return () => {
      map.off('click', handler);
      popup?.remove();
    };
  }, [map, db]);

  // 近所の円と、近所の外の覆い。自宅が決まったら近所が収まる縮尺へ
  const fitted = useRef(false);
  useEffect(() => {
    if (!map || styleVersion === 0) return;
    if (!home) {
      setSource(map, 'home', EMPTY);
      setSource(map, 'outside', EMPTY);
      return;
    }
    setSource(map, 'home', homeBoundary(home.home, home.radiusM));
    setSource(map, 'outside', outsideMask(home.home, home.radiusM));
    if (!fitted.current) {
      fitted.current = true;
      map.fitBounds(circleBounds(home.home, home.radiusM), { padding: 32, duration: 0 });
    }
  }, [map, home, styleVersion]);

  // 区間の形(区間が増えたら読み直す)と、塗りの状態
  const loadedRoads = useRef('');
  const seq = useRef(0);
  const holdRef = useRef<string[] | null>(null);
  useEffect(() => {
    if (!map || styleVersion === 0) return;
    const mine = ++seq.current;
    void (async () => {
      const key = `${styleVersion}:${roadsVersion}`;
      if (loadedRoads.current !== key) {
        const fc = await readSegments(db);
        if (mine !== seq.current) return;
        setSource(map, 'segments', fc);
        loadedRoads.current = key;
      }
      const walked = await readWalked(db);
      if (mine !== seq.current) return;
      map.removeFeatureState({ source: 'segments' });
      for (const id of walked) map.setFeatureState({ source: 'segments', id }, { walked: true });
      for (const id of today) map.setFeatureState({ source: 'segments', id }, { today: true });
      for (const id of holdRef.current ?? []) {
        map.setFeatureState({ source: 'segments', id }, { walked: false, today: false });
      }
    })();
  }, [map, db, roadsVersion, progressVersion, today, styleVersion]);

  // 結果の演出: 外れた区間から塗っていく
  useEffect(() => {
    if (!map || styleVersion === 0) return;
    const next = new Set(hold ?? []);
    for (const id of holdRef.current ?? []) {
      if (!next.has(id))
        map.setFeatureState({ source: 'segments', id }, { walked: true, today: true });
    }
    for (const id of next) {
      map.setFeatureState({ source: 'segments', id }, { walked: false, today: false });
    }
    holdRef.current = hold;
  }, [map, hold, styleVersion]);

  // 今日の軌跡
  useEffect(() => {
    if (map && styleVersion > 0) setSource(map, 'track', track ? trackLines(track) : EMPTY);
  }, [map, track, styleVersion]);

  // 現在地
  useEffect(() => {
    if (!map || styleVersion === 0) return;
    setSource(map, 'me', fix ? mePoint(fix.lngLat) : EMPTY);
    setSource(map, 'me-accuracy', fix ? meAccuracy(fix.lngLat, fix.accuracyM) : EMPTY);
  }, [map, fix, styleVersion]);

  return <div ref={container} className={styles.map} data-testid="map" />;
}
