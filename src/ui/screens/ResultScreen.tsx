// S-03 散歩の結果。散歩はこの画面を出した時点で保存済み
import { useEffect, useState } from 'react';
import type { LngLat } from '../../core/geo/haversine';
import type { Walk } from '../../core/model';
import { pointsOf } from '../../infra/db/db';
import { boundsOf, EMPTY, setSource, trackLines } from '../map/geojson';
import { useMap } from '../map/MapContext';
import { prefersReducedMotion } from '../parts/useNow';
import { useDb, useSession, useSessionState } from '../session';
import { formatDuration, formatKm, formatPercent } from '../format';
import styles from './screens.module.css';

const COUNT_UP_MS = 1_500;
const MAX_STREETS = 3;

/** 踏破率を散歩前から散歩後へ動かす(「動きを減らす」なら最後の値だけ) */
function useCountUp(from: number | null, to: number | null): number | null {
  const [value, setValue] = useState(() => (prefersReducedMotion() ? to : from));
  useEffect(() => {
    if (from === null || to === null || prefersReducedMotion()) return;
    const t0 = performance.now();
    let raf = 0;
    const tick = () => {
      const k = Math.min(1, (performance.now() - t0) / COUNT_UP_MS);
      setValue(from + (to - from) * (1 - (1 - k) ** 3));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [from, to]);
  return value;
}

export function ResultScreen() {
  const session = useSession();
  const db = useDb();
  const map = useMap();
  const result = useSessionState((s) => s.result);
  const [walk, setWalk] = useState<Walk | null>(null);

  // 今日の軌跡を地図に出し、全体が収まるように寄せる
  const walkId = result?.walkId;
  useEffect(() => {
    if (!walkId) return;
    let alive = true;
    void (async () => {
      const [w, points] = await Promise.all([db.walks.get(walkId), pointsOf(db, walkId)]);
      if (!alive) return;
      setWalk(w ?? null);
      if (!map) return;
      const parts: LngLat[][] = [];
      let part: number | null = null;
      for (const p of points) {
        if (p.part !== part) parts.push([]);
        parts[parts.length - 1]!.push(p.lngLat);
        part = p.part;
      }
      setSource(map, 'track', trackLines(parts));
      const b = boundsOf(points.map((p) => p.lngLat));
      if (b)
        map.fitBounds(b, { padding: { top: 80, bottom: 320, left: 40, right: 40 }, maxZoom: 17 });
    })();
    return () => {
      alive = false;
      if (map) setSource(map, 'track', EMPTY);
    };
  }, [db, map, walkId]);

  const percent = useCountUp(result?.percentBefore ?? null, result?.percentAfter ?? null);
  if (!result) return null;

  const count = result.newSegmentIds.length;
  const before = result.percentBefore;
  const after = result.percentAfter;
  const smallGain = before === null || after === null || after - before < 0.1;
  const streets = result.firstNamedStreets;
  const summary = walk && (
    <p className={styles.sub}>
      {formatKm(walk.distanceM)}・
      {formatDuration((walk.endedAt ?? walk.startedAt) - walk.startedAt)}
      {walk.gapMs > 0 && `(途切れ ${formatDuration(walk.gapMs)})`}
    </p>
  );

  return (
    <div className={styles.layer} data-testid="result">
      <div />
      <section className={styles.result} aria-label="散歩の結果">
        {count === 0 ? (
          <>
            <div className={styles.bigNumber}>今日は知っている道を歩きました</div>
            {summary}
          </>
        ) : (
          <>
            {result.milestone !== undefined && (
              <p className={styles.milestone}>{result.milestone}% 達成</p>
            )}
            <h2>新しく塗った区間</h2>
            <div className={styles.bigNumber} style={{ fontSize: smallGain ? 48 : 34 }}>
              +{count}
            </div>
            {before !== null && after !== null && percent !== null && (
              <p aria-label={`踏破率 ${formatPercent(before)} から ${formatPercent(after)}`}>
                {formatPercent(before)} →{' '}
                <b style={{ fontSize: smallGain ? 20 : 32 }}>{formatPercent(percent)}</b>
              </p>
            )}
            {summary}
            {streets.length > 0 && (
              <ul className={styles.streets}>
                {streets.slice(0, MAX_STREETS).map((s) => (
                  <li key={s}>{s} 初踏破</li>
                ))}
                {streets.length > MAX_STREETS && <li>ほか {streets.length - MAX_STREETS} 本</li>}
              </ul>
            )}
          </>
        )}
        <button type="button" className={styles.primary} onClick={() => session.closeResult()}>
          閉じる
        </button>
      </section>
    </div>
  );
}
