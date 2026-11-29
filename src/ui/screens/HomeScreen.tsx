// S-01 地図(ホーム)。踏破率を眺めて散歩を始める
import { useState } from 'react';
import { circleBounds } from '../map/data';
import { EMPTY, meAccuracy, mePoint, setSource } from '../map/geojson';
import { useMap } from '../map/MapContext';
import { Banner } from '../parts/Banner';
import { useSession, useSessionState } from '../session';
import { formatKm, formatPercent } from '../format';
import { HistorySheet } from './HistorySheet';
import { isStandalone } from '../standalone';
import styles from './screens.module.css';

const INSTALL_HINT_KEY = 'untrodden.installHint.closedAt';
const INSTALL_HINT_PAUSE_MS = 7 * 86_400_000;

function installHintClosedRecently(): boolean {
  try {
    const t = Number(localStorage.getItem(INSTALL_HINT_KEY));
    return Number.isFinite(t) && Date.now() - t < INSTALL_HINT_PAUSE_MS;
  } catch {
    return false;
  }
}

export function HomeScreen() {
  const session = useSession();
  const map = useMap();
  const stats = useSessionState((s) => s.stats);
  const home = useSessionState((s) => s.home);
  const roads = useSessionState((s) => s.roads);
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState<'history' | null>(null);
  const [installHint, setInstallHint] = useState(
    () => !isStandalone() && !installHintClosedRecently(),
  );

  const closeInstallHint = () => {
    setInstallHint(false);
    try {
      localStorage.setItem(INSTALL_HINT_KEY, String(Date.now()));
    } catch {
      // 保存できなくても閉じるだけ
    }
  };

  const toMe = async () => {
    try {
      const fix = await session.locate();
      if (!map) return;
      setSource(map, 'me', mePoint(fix.lngLat));
      setSource(map, 'me-accuracy', meAccuracy(fix.lngLat, fix.accuracyM));
      map.easeTo({ center: [fix.lngLat[0], fix.lngLat[1]], zoom: Math.max(map.getZoom(), 16) });
    } catch {
      if (map) setSource(map, 'me', EMPTY);
      session.toast('現在地を取れませんでした');
    }
  };

  const toAll = () => {
    if (map && home) map.fitBounds(circleBounds(home.home, home.radiusM), { padding: 32 });
  };

  const neverWalked =
    stats !== null && stats.walkedLengthM === 0 && stats.outside.walkedSegments === 0;

  if (sheet === 'history') {
    return (
      <div className={styles.layer} data-testid="history">
        <div />
        <HistorySheet onClose={() => setSheet(null)} />
      </div>
    );
  }

  return (
    <div className={styles.layer} data-testid="home">
      <div className={styles.top}>
        <button
          type="button"
          className={styles.cardButton}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <div className={styles.bigNumber} aria-label="近所の踏破率">
            {stats?.percent != null ? formatPercent(stats.percent) : '準備中'}
          </div>
          <p className={styles.sub}>
            {neverWalked
              ? '最初の散歩で塗り始めましょう'
              : `今週 +${stats?.newSegmentsThisWeek ?? 0} 区間`}
          </p>
          {open && stats && (
            <ul className={styles.detail}>
              <li>
                近所: {formatKm(stats.walkedLengthM)} / {formatKm(stats.totalLengthM)}
              </li>
              <li>
                近所の外: {stats.outside.walkedSegments} 区間、
                {formatKm(stats.outside.walkedLengthM)}
              </li>
            </ul>
          )}
        </button>
        {roads.busy && (
          <Banner tone="info">
            道路データを取得中 {roads.done} / {roads.requested}
          </Banner>
        )}
        {!roads.busy && roads.failed > 0 && (
          <Banner
            tone="error"
            action={{ label: 'もう一度', onClick: () => void session.retryFailed() }}
          >
            道路データを取得できませんでした
          </Banner>
        )}
        {installHint && (
          <Banner tone="info" action={{ label: '閉じる', onClick: closeInstallHint }}>
            ホーム画面に追加すると全画面で使え、記録が消えにくくなります(共有ボタン
            →「ホーム画面に追加」)
          </Banner>
        )}
      </div>
      <div className={styles.bottom}>
        <div className={styles.side}>
          <button
            type="button"
            className={styles.round}
            aria-label="現在地"
            onClick={() => void toMe()}
          >
            ◎
          </button>
          <button type="button" className={styles.round} aria-label="近所全体" onClick={toAll}>
            ⤢
          </button>
        </div>
        <div className={styles.row}>
          <button type="button" className={styles.secondary} onClick={() => setSheet('history')}>
            履歴
          </button>
          <button type="button" className={styles.primary} onClick={() => void session.start()}>
            散歩をはじめる
          </button>
        </div>
      </div>
    </div>
  );
}
