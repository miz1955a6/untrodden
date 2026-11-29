// S-01 地図(ホーム)。踏破率を眺めて散歩を始める
import { useEffect, useState } from 'react';
import { circleBounds } from '../map/data';
import { EMPTY, meAccuracy, mePoint, setSource } from '../map/geojson';
import { useMap } from '../map/MapContext';
import { closeMapPopup } from '../map/popup';
import { Banner } from '../parts/Banner';
import { useDb, useSession, useSessionState } from '../session';
import { formatDistance, formatKm, formatPercent } from '../format';
import { HistorySheet } from './HistorySheet';
import { SettingsSheet } from './SettingsSheet';
import { isStandalone } from '../standalone';
import styles from './screens.module.css';

const INSTALL_HINT_KEY = 'untrodden.installHint.closedAt';
const BACKUP_SNOOZE_KEY = 'untrodden.backupHint.snoozedAt';
const BACKUP_AFTER_MS = 30 * 86_400_000;
const INSTALL_HINT_PAUSE_MS = 7 * 86_400_000;

function closedRecently(key: string): boolean {
  try {
    const t = Number(localStorage.getItem(key));
    return Number.isFinite(t) && Date.now() - t < INSTALL_HINT_PAUSE_MS;
  } catch {
    return false;
  }
}

function remember(key: string): void {
  try {
    localStorage.setItem(key, String(Date.now()));
  } catch {
    // 保存できなくても閉じるだけ
  }
}

/** B-07: 最後の書き出し(無ければ最初の散歩)から 30 日経ったか */
function useBackupDue(): boolean {
  const db = useDb();
  const version = useSessionState((s) => s.progressVersion);
  const [due, setDue] = useState(false);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const exported = (await db.settings.get('lastExportedAt'))?.value as number | undefined;
      const first = (await db.walks.orderBy('startedAt').toArray()).find(
        (w) => w.status === 'done' && !w.deletedAt,
      );
      const since = exported ?? first?.startedAt;
      if (alive) setDue(!!first && since !== undefined && Date.now() - since >= BACKUP_AFTER_MS);
    })();
    return () => {
      alive = false;
    };
  }, [db, version]);
  return due;
}

export function HomeScreen() {
  const session = useSession();
  const map = useMap();
  const stats = useSessionState((s) => s.stats);
  const home = useSessionState((s) => s.home);
  const roads = useSessionState((s) => s.roads);
  const guide = useSessionState((s) => s.guide);
  const [searching, setSearching] = useState(false);
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState<'history' | 'settings' | 'pickHome' | null>(null);
  const [installHint, setInstallHint] = useState(
    () => !isStandalone() && !closedRecently(INSTALL_HINT_KEY),
  );
  const backupDue = useBackupDue();
  const [backupSnoozed, setBackupSnoozed] = useState(() => closedRecently(BACKUP_SNOOZE_KEY));

  // 履歴や設定を開いたり閉じたりしたら、地図の吹き出しを閉じる
  useEffect(() => {
    closeMapPopup();
  }, [sheet]);

  const closeInstallHint = () => {
    setInstallHint(false);
    remember(INSTALL_HINT_KEY);
  };

  const toMe = async () => {
    closeMapPopup();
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

  const toUnwalked = async () => {
    closeMapPopup();
    setSearching(true);
    try {
      await session.guideToUnwalked();
    } finally {
      setSearching(false);
    }
  };

  const toAll = () => {
    closeMapPopup();
    if (map && home) map.fitBounds(circleBounds(home.home, home.radiusM), { padding: 32 });
  };

  const neverWalked =
    stats !== null && stats.walkedLengthM === 0 && stats.outside.walkedSegments === 0;

  if (sheet === 'pickHome') {
    const decide = () => {
      if (map && home) {
        const c = map.getCenter();
        void session.setHome([c.lng, c.lat], home.radiusM as 500 | 1000 | 2000);
      }
      setSheet(null);
    };
    return (
      <div className={styles.layer} data-testid="pick-home">
        <div />
        <div className={styles.pin} aria-hidden="true">
          📍
        </div>
        <section className={styles.sheet}>
          <p>地図を動かして、ピンを新しい自宅に合わせてください。塗りは消えません。</p>
          <div className={styles.sheetActions}>
            <button type="button" className={styles.secondary} onClick={() => setSheet('settings')}>
              やめる
            </button>
            <button type="button" className={styles.primary} onClick={decide}>
              ここにする
            </button>
          </div>
        </section>
      </div>
    );
  }

  if (sheet === 'settings') {
    return (
      <div className={styles.layer} data-testid="settings">
        <div />
        <SettingsSheet
          onClose={() => setSheet(null)}
          onPickHome={() => {
            if (map && home) map.jumpTo({ center: [home.home[0], home.home[1]], zoom: 16 });
            setSheet('pickHome');
          }}
        />
      </div>
    );
  }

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
              {stats.cells && (
                <li>
                  制覇したマス: {stats.cells.conquered} / {stats.cells.total}
                </li>
              )}
              <li>
                近所の外: {stats.outside.walkedSegments} 区間、
                {formatKm(stats.outside.walkedLengthM)}
              </li>
            </ul>
          )}
        </button>
        {guide && (
          <Banner tone="info" action={{ label: '消す', onClick: () => session.clearGuide() }}>
            {guide.route.cell
              ? `あと ${guide.route.cell.remaining} 区間で制覇できるマスまで ${formatDistance(guide.route.lengthM)}`
              : `最寄りの未踏まで ${formatDistance(guide.route.lengthM)}`}
          </Banner>
        )}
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
        {backupDue && !backupSnoozed && (
          <Banner tone="info" action={{ label: '書き出す', onClick: () => setSheet('settings') }}>
            しばらくバックアップしていません
            <button
              type="button"
              className={styles.textButton}
              onClick={() => {
                remember(BACKUP_SNOOZE_KEY);
                setBackupSnoozed(true);
              }}
            >
              あとで
            </button>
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
          <button
            type="button"
            className={styles.roundLabel}
            aria-label="最寄りの未踏へ"
            disabled={searching}
            onClick={() => void toUnwalked()}
          >
            {searching ? '…' : '未踏へ'}
          </button>
        </div>
        <div className={styles.row}>
          <button type="button" className={styles.secondary} onClick={() => setSheet('history')}>
            履歴
          </button>
          <button type="button" className={styles.primary} onClick={() => void session.start()}>
            散歩をはじめる
          </button>
          <button type="button" className={styles.secondary} onClick={() => setSheet('settings')}>
            設定
          </button>
        </div>
      </div>
    </div>
  );
}
