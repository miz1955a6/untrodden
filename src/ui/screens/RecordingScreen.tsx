// S-02 記録中。通常表示(地図が現在地を追う)と省電力表示(黒地に数字だけ)
import { useEffect, useRef, useState } from 'react';
import { poorAccuracy } from '../../app/recording/reducer';
import { useMap } from '../map/MapContext';
import { Banner } from '../parts/Banner';
import { LongPressButton } from '../parts/LongPressButton';
import { useNow } from '../parts/useNow';
import { useSession, useSessionState } from '../session';
import { formatDistance, formatDuration, formatKm } from '../format';
import styles from './screens.module.css';

const FOLLOW_ZOOM = 17;
const DOUBLE_TAP_MS = 350;

export function RecordingScreen() {
  const session = useSession();
  const map = useMap();
  const view = useSessionState((s) => s.recording);
  const rec = useSessionState((s) => s.rec);
  const guide = useSessionState((s) => s.guide);
  const now = useNow();
  const [follow, setFollow] = useState(true);
  const [powerSave, setPowerSave] = useState(false);
  const lastTap = useRef(0);

  // 指で地図を動かしたら追従をやめる
  useEffect(() => {
    if (!map) return;
    const stop = (e: { originalEvent?: unknown }) => {
      if (e.originalEvent) setFollow(false);
    };
    map.on('dragstart', stop);
    return () => {
      map.off('dragstart', stop);
    };
  }, [map]);

  const fix = view?.lastFix ?? null;
  useEffect(() => {
    if (!map || !fix || !follow) return;
    map.easeTo({
      center: [fix.lngLat[0], fix.lngLat[1]],
      zoom: Math.max(map.getZoom(), FOLLOW_ZOOM),
      duration: 500,
    });
  }, [map, fix, follow]);

  if (!view) return null;
  const elapsed = formatDuration(now - view.startedAt);
  const distance = formatKm(view.distanceM);
  const count = view.newSegmentIds.length;
  const poor = poorAccuracy(rec, now);
  const end = () => void session.finish();
  const endButton = (
    <LongPressButton label="終了(長押し)" hint="長押しで終了" onLongPress={end}>
      終了
    </LongPressButton>
  );

  if (powerSave) {
    return (
      <div
        className={styles.powerSave}
        data-testid="power-save"
        onPointerUp={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          const t = e.timeStamp;
          if (t - lastTap.current < DOUBLE_TAP_MS) setPowerSave(false);
          lastTap.current = t;
        }}
      >
        <div className={styles.powerValue}>
          <span className={styles.powerLabel}>経過</span>
          {elapsed}
        </div>
        <div className={styles.powerValue}>
          <span className={styles.powerLabel}>距離</span>
          {distance}
        </div>
        <div className={styles.powerValue}>
          <span className={styles.powerLabel}>新規区間</span>
          {count}
        </div>
        <p className={styles.powerLabel}>ダブルタップで地図に戻る</p>
        {endButton}
      </div>
    );
  }

  return (
    <div className={styles.layer} data-testid="recording">
      <div className={styles.top}>
        <div className={styles.recBar} role="group" aria-label="記録中">
          <span className={styles.recDot} aria-hidden="true" />
          <div className={styles.recValue}>
            <span className={styles.recLabel}>経過</span>
            {elapsed}
          </div>
          <div className={styles.recValue}>
            <span className={styles.recLabel}>距離</span>
            {distance}
          </div>
          <div className={styles.recValue}>
            <span className={styles.recLabel}>新規区間</span>
            {count}
          </div>
          {!fix && <p className={styles.recNote}>位置を探しています</p>}
          {view.roadsPending && (
            <p className={styles.recNote}>道路データの準備中。後でまとめて塗ります</p>
          )}
        </div>
        {poor !== null && (
          <Banner tone="warn">位置の精度が低い(±{Math.round(poor)}m)。この間は塗りません</Banner>
        )}
        {guide && (
          <Banner tone="info" action={{ label: '消す', onClick: () => session.clearGuide() }}>
            {guide.route.cell
              ? `あと ${guide.route.cell.remaining} 区間で制覇できるマスへの経路(${formatDistance(guide.route.lengthM)})`
              : `最寄りの未踏への経路(${formatDistance(guide.route.lengthM)})`}
          </Banner>
        )}
        {view.wakeLockFailed && (
          <Banner tone="error">
            画面が消えると記録が止まります。iPhone の自動ロックを長めにしてください
          </Banner>
        )}
      </div>
      <div className={styles.bottom}>
        {!follow && (
          <div className={styles.side}>
            <button
              type="button"
              className={styles.round}
              aria-label="現在地に戻る"
              onClick={() => setFollow(true)}
            >
              ◎
            </button>
          </div>
        )}
        <div className={styles.row}>
          <button type="button" className={styles.secondary} onClick={() => setPowerSave(true)}>
            省電力表示
          </button>
          {endButton}
        </div>
      </div>
      {rec.kind === 'finalizing' && (
        <div className={styles.busy} role="status">
          塗っています…
        </div>
      )}
    </div>
  );
}
