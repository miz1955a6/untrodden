// S-04 履歴。一覧と詳細の 2 段階で、詳細では後ろの地図にその日の軌跡を重ねる
import { useEffect, useMemo, useState } from 'react';
import { gpxFileName, walkToGpx } from '../../core/gpx/write';
import type { Walk } from '../../core/model';
import { useWalkTrack } from '../map/useWalkTrack';
import { saveFile } from '../parts/saveFile';
import { useDb, useSession, useSessionState } from '../session';
import { formatDuration, formatKm } from '../format';
import { DeleteWalkDialog } from './DeleteWalkDialog';
import styles from './screens.module.css';

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
/** 詳細ではシートが下半分を覆うので、地図はその上に収める */
const DETAIL_PADDING = { top: 60, bottom: 380, left: 40, right: 40 };

const monthKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}年${d.getMonth() + 1}月`;
};

const dayLabel = (t: number) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()}(${WEEKDAYS[d.getDay()]}) ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** 終わった散歩を新しい順に読む(削除の印が付いたものは除く) */
function useWalks(): Walk[] | null {
  const db = useDb();
  const version = useSessionState((s) => s.progressVersion);
  const [walks, setWalks] = useState<Walk[] | null>(null);
  useEffect(() => {
    let alive = true;
    void db.walks
      .orderBy('startedAt')
      .reverse()
      .toArray()
      .then((rows) => {
        if (alive) setWalks(rows.filter((w) => w.status === 'done' && !w.deletedAt));
      });
    return () => {
      alive = false;
    };
  }, [db, version]);
  return walks;
}

export function HistorySheet({ onClose }: { onClose: () => void }) {
  const walks = useWalks();
  const [selected, setSelected] = useState<string | null>(null);
  if (selected) return <WalkDetail walkId={selected} onBack={() => setSelected(null)} />;

  return (
    <section className={`${styles.sheet} ${styles.full}`} aria-labelledby="history-title">
      <div className={styles.sheetHeader}>
        <h2 id="history-title">履歴</h2>
        <button type="button" className={styles.secondary} onClick={onClose}>
          閉じる
        </button>
      </div>
      {walks && walks.length === 0 && <p>まだ散歩の記録がありません</p>}
      {walks && walks.length > 0 && <WalkList walks={walks} onSelect={setSelected} />}
    </section>
  );
}

function WalkList({ walks, onSelect }: { walks: Walk[]; onSelect: (id: string) => void }) {
  const groups = useMemo(() => {
    const m = new Map<string, Walk[]>();
    for (const w of walks) {
      const k = monthKey(w.startedAt);
      m.set(k, [...(m.get(k) ?? []), w]);
    }
    return [...m];
  }, [walks]);
  const [thisMonth] = useState(() => monthKey(Date.now()));
  const monthNew = walks
    .filter((w) => monthKey(w.startedAt) === thisMonth)
    .reduce((n, w) => n + w.newSegmentIds.length, 0);
  const total = walks.reduce((m, w) => m + w.distanceM, 0);

  return (
    <div className={styles.scroll}>
      <p className={styles.sub}>
        {walks.length} 回・合計 {formatKm(total)}・今月の新規 {monthNew} 区間
      </p>
      {groups.map(([month, list]) => (
        <section key={month}>
          <h3 className={styles.month}>{month}</h3>
          <ul className={styles.list}>
            {list.map((w) => (
              <li key={w.id}>
                <button type="button" className={styles.listItem} onClick={() => onSelect(w.id)}>
                  <span>{dayLabel(w.startedAt)}</span>
                  <span>{formatKm(w.distanceM)}</span>
                  <span>+{w.newSegmentIds.length} 区間</span>
                  {w.source === 'gpx' && <span className={styles.tag}>GPX</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function WalkDetail({ walkId, onBack }: { walkId: string; onBack: () => void }) {
  const session = useSession();
  const { walk, points } = useWalkTrack(walkId, DETAIL_PADDING);
  const [confirming, setConfirming] = useState(false);

  // その散歩で新しく塗った区間を地図で光らせる
  const ids = walk?.newSegmentIds;
  useEffect(() => {
    if (!ids) return;
    session.highlightWalk(ids);
    return () => session.highlightWalk(null);
  }, [session, ids]);

  const exportGpx = async () => {
    if (!walk) return;
    const outcome = await saveFile(
      gpxFileName(walk.startedAt),
      walkToGpx(walk, points),
      'application/gpx+xml',
    );
    if (outcome !== 'cancelled') session.toast('GPX を書き出しました');
  };

  return (
    <section className={`${styles.sheet} ${styles.half}`} aria-labelledby="walk-title">
      <div className={styles.sheetHeader}>
        <button type="button" className={styles.secondary} onClick={onBack}>
          戻る
        </button>
      </div>
      {walk && (
        <>
          <h2 id="walk-title">{dayLabel(walk.startedAt)}</h2>
          <ul className={styles.detail}>
            <li>距離: {formatKm(walk.distanceM)}</li>
            <li>時間: {formatDuration((walk.endedAt ?? walk.startedAt) - walk.startedAt)}</li>
            <li>新規区間: {walk.newSegmentIds.length}</li>
            {walk.gapMs > 0 && <li>途切れた時間: {formatDuration(walk.gapMs)}</li>}
          </ul>
          <div className={styles.sheetActions}>
            <button type="button" className={styles.secondary} onClick={() => void exportGpx()}>
              GPX で書き出す
            </button>
            <button type="button" className={styles.danger} onClick={() => setConfirming(true)}>
              削除
            </button>
          </div>
        </>
      )}
      {confirming && (
        <DeleteWalkDialog walkId={walkId} onClose={() => setConfirming(false)} onDeleted={onBack} />
      )}
    </section>
  );
}
