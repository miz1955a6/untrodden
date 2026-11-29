// 全画面の土台の地図。塗り・未踏・近所の境界・今日の軌跡・現在地を描く(画面設計書「地図の表示仕様」)
import 'maplibre-gl/dist/maplibre-gl.css';
import { Map as MapLibreMap, Popup, setWorkerUrl } from 'maplibre-gl';
// MapLibre の描画用 Worker。既定では同じフォルダから探すため、Vite に配置させた URL を渡す
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { MapMouseEvent, Map as MlMap, StyleSpecification } from 'maplibre-gl';
import type { LngLat } from '../../core/geo/haversine';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ROADS_ATTRIBUTION } from '../../config/map';
import { useDb, useSessionState } from '../session';
import { circleBounds, readSegments, readWalked } from './data';
import {
  boundsOf,
  EMPTY,
  homeBoundary,
  meAccuracy,
  mePoint,
  outsideMask,
  routeLine,
  setSource,
  trackLines,
} from './geojson';
import { cellInfo, readCells } from './cells';
import { darkStyle } from './darkStyle';
import { addPaintLayers } from './layers';
import { closeMapPopup, registerPopupCloser } from './popup';
import { segmentInfo } from './segmentInfo';
import styles from './MapView.module.css';
import { loadBaseStyle } from './style';

setWorkerUrl(maplibreWorkerUrl);

const NO_IDS: string[] = [];
/** 経路に寄せるときの余白(上の踏破率カードと下のボタンを避ける) */
const GUIDE_PADDING = { top: 200, bottom: 200, left: 48, right: 72 };
/** 経路に寄せるとき、現在地の周りに必ず入れる範囲。未踏の道の上に立っていて経路がほぼ 0m でも寄りすぎない */
const GUIDE_MIN_RADIUS_M = 120;
/** 経路に寄せるときの一番近い縮尺(マス 1 つが画面に収まるくらい) */
const GUIDE_MAX_ZOOM = 17;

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
  const guide = useSessionState((s) => s.guide);
  const cellsReady = useSessionState((s) => s.stats?.cells != null);
  const newCells = useSessionState((s) => s.result?.newCells ?? NO_IDS);
  const holding = useSessionState((s) => s.hold !== null);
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
    /** タップのたびに増える。前のタップの読み込みが後から終わっても吹き出しを出さない */
    let clicks = 0;
    const close = () => {
      clicks++;
      popup?.remove();
      popup = null;
    };
    registerPopupCloser(close);
    const onClick = async (e: MapMouseEvent) => {
      if (phaseRef.current !== 'home' && phaseRef.current !== 'result') return;
      const f = map.queryRenderedFeatures(e.point, { layers: ['segments-hit'] })[0];
      close();
      const mine = clicks;
      let info: HTMLElement | null = null;
      if (f && typeof f.id === 'string') {
        info = await segmentInfo(db, f.id);
      } else {
        // 区間の無い所はマスの状態(F-10)
        const c = map.queryRenderedFeatures(e.point, { layers: ['cells-fill'] })[0]?.properties;
        if (c) {
          info = cellInfo({
            total: Number(c.total),
            walked: Number(c.walked),
            conquered: c.conquered === true,
            conqueredAt: typeof c.conqueredAt === 'number' ? c.conqueredAt : null,
          });
        }
      }
      if (!info || mine !== clicks) return;
      popup = new Popup({ closeButton: false, maxWidth: '240px', className: styles.popup })
        .setLngLat(e.lngLat)
        .setDOMContent(info)
        .addTo(map);
    };
    const handler = (e: MapMouseEvent) => void onClick(e);
    // ボタン(現在地・近所全体・未踏へ・履歴の詳細など)で地図を動かしたら閉じる。指で動かしたときは残す
    const onMoveStart = (e: { originalEvent?: unknown }) => {
      if (!e.originalEvent) close();
    };
    map.on('click', handler);
    map.on('movestart', onMoveStart);
    return () => {
      map.off('click', handler);
      map.off('movestart', onMoveStart);
      close();
      registerPopupCloser(null);
    };
  }, [map, db]);

  // 画面が変わったら(記録の開始、結果の画面、地図に戻る)吹き出しを閉じる
  useEffect(() => {
    closeMapPopup();
  }, [phase]);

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

  // 区画の制覇(F-10)。近所のタイルが揃うまでは出さない。
  // 結果の画面では、今日制覇したマスを塗りの演出の間は隠し、終わったら光らせる
  const cellSeq = useRef(0);
  useEffect(() => {
    if (!map || styleVersion === 0) return;
    const mine = ++cellSeq.current;
    void (async () => {
      const fc = cellsReady ? await readCells(db) : EMPTY;
      if (mine !== cellSeq.current) return;
      setSource(map, 'cells', fc);
      map.removeFeatureState({ source: 'cells' });
      for (const id of newCells) {
        map.setFeatureState({ source: 'cells', id }, { pending: holding, fresh: !holding });
      }
    })();
  }, [map, db, roadsVersion, progressVersion, styleVersion, cellsReady, newCells, holding]);

  // 今日の軌跡
  useEffect(() => {
    if (map && styleVersion > 0) setSource(map, 'track', track ? trackLines(track) : EMPTY);
  }, [map, track, styleVersion]);

  // 現在地(記録中は最新の位置、地図の画面では経路を求めたときの位置)
  useEffect(() => {
    if (!map || styleVersion === 0) return;
    if (!fix && guide) {
      setSource(map, 'me', mePoint(guide.from));
      setSource(map, 'me-accuracy', EMPTY);
      return;
    }
    setSource(map, 'me', fix ? mePoint(fix.lngLat) : EMPTY);
    setSource(map, 'me-accuracy', fix ? meAccuracy(fix.lngLat, fix.accuracyM) : EMPTY);
  }, [map, fix, guide, styleVersion]);

  // 最寄りの未踏への経路
  useEffect(() => {
    if (!map || styleVersion === 0) return;
    setSource(map, 'route', guide ? routeLine(guide.route.coords) : EMPTY);
  }, [map, guide, styleVersion]);

  // 新しい経路を出したら、現在地・経路・行き先の区間が収まるように寄せる
  useEffect(() => {
    if (!map || !guide) return;
    let cancelled = false;
    void db.segments
      .get(guide.route.targetSegmentId)
      .catch(() => undefined)
      .then((target) => {
        if (cancelled) return;
        const around = circleBounds(guide.from, GUIDE_MIN_RADIUS_M) as LngLat[];
        const b = boundsOf([...guide.route.coords, ...(target?.coords ?? []), ...around]);
        if (b) map.fitBounds(b, { padding: GUIDE_PADDING, maxZoom: GUIDE_MAX_ZOOM });
      });
    return () => {
      cancelled = true;
    };
  }, [map, db, guide]);

  return <div ref={container} className={styles.map} data-testid="map" />;
}
