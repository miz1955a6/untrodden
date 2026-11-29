// 全画面の土台の地図。塗り・未踏・近所の境界・今日の軌跡・現在地を描く(画面設計書「地図の表示仕様」)
import 'maplibre-gl/dist/maplibre-gl.css';
import { Map as MapLibreMap, setWorkerUrl } from 'maplibre-gl';
// MapLibre の描画用 Worker。既定では同じフォルダから探すため、Vite に配置させた URL を渡す
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { Map as MlMap } from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';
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
import { addPaintLayers } from './layers';
import styles from './MapView.module.css';
import { loadBaseStyle } from './style';

setWorkerUrl(maplibreWorkerUrl);

const NO_IDS: string[] = [];
/** 自宅が未設定のときに開く場所(縮尺を引いた日本全体) */
const FIRST_VIEW = { center: [137.5, 37.5] as [number, number], zoom: 4 };

export function MapView({ onMap }: { onMap: (map: MlMap | null) => void }) {
  const container = useRef<HTMLDivElement>(null);
  const db = useDb();
  const [map, setMap] = useState<MlMap | null>(null);
  const home = useSessionState((s) => s.home);
  const roadsVersion = useSessionState((s) => s.roadsVersion);
  const progressVersion = useSessionState((s) => s.progressVersion);
  const track = useSessionState((s) => s.recording?.track ?? null);
  const fix = useSessionState((s) => s.recording?.lastFix ?? null);
  const today = useSessionState(
    (s) => s.highlight ?? s.result?.newSegmentIds ?? s.recording?.newSegmentIds ?? NO_IDS,
  );

  // 地図を作る(1 回だけ)
  useEffect(() => {
    let cancelled = false;
    let created: MlMap | null = null;
    void loadBaseStyle().then((style) => {
      if (cancelled || !container.current) return;
      const m = new MapLibreMap({
        container: container.current,
        style,
        ...FIRST_VIEW,
        attributionControl: { compact: true, customAttribution: ROADS_ATTRIBUTION },
        pitchWithRotate: false,
        dragRotate: false,
      });
      m.touchZoomRotate.disableRotation();
      created = m;
      m.on('load', () => {
        if (cancelled) return;
        addPaintLayers(m);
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

  // 近所の円と、近所の外の覆い。自宅が決まったら近所が収まる縮尺へ
  const fitted = useRef(false);
  useEffect(() => {
    if (!map) return;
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
  }, [map, home]);

  // 区間の形(区間が増えたら読み直す)と、塗りの状態
  const loadedRoads = useRef(-1);
  const seq = useRef(0);
  useEffect(() => {
    if (!map) return;
    const mine = ++seq.current;
    void (async () => {
      if (loadedRoads.current !== roadsVersion) {
        const fc = await readSegments(db);
        if (mine !== seq.current) return;
        setSource(map, 'segments', fc);
        loadedRoads.current = roadsVersion;
      }
      const walked = await readWalked(db);
      if (mine !== seq.current) return;
      map.removeFeatureState({ source: 'segments' });
      for (const id of walked) map.setFeatureState({ source: 'segments', id }, { walked: true });
      for (const id of today) map.setFeatureState({ source: 'segments', id }, { today: true });
    })();
  }, [map, db, roadsVersion, progressVersion, today]);

  // 今日の軌跡
  useEffect(() => {
    if (map) setSource(map, 'track', track ? trackLines(track) : EMPTY);
  }, [map, track]);

  // 現在地
  useEffect(() => {
    if (!map) return;
    setSource(map, 'me', fix ? mePoint(fix.lngLat) : EMPTY);
    setSource(map, 'me-accuracy', fix ? meAccuracy(fix.lngLat, fix.accuracyM) : EMPTY);
  }, [map, fix]);

  return <div ref={container} className={styles.map} data-testid="map" />;
}
