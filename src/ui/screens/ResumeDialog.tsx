// D-01 記録の再開。起動時に「記録中」のままの散歩が残っていたら出す
import { useEffect, useState } from 'react';
import { haversineM } from '../../core/geo/haversine';
import { pointsOf } from '../../infra/db/db';
import { Dialog } from '../parts/Dialog';
import { useDb, useSession, useSessionState } from '../session';
import { formatClock, formatKm } from '../format';
import styles from './screens.module.css';

export function ResumeDialog() {
  const session = useSession();
  const db = useDb();
  const orphan = useSessionState((s) => s.orphan);
  const [info, setInfo] = useState<{ startedAt: number; distanceM: number } | null>(null);
  const [busy, setBusy] = useState(false);

  const walkId = orphan?.walkId;
  useEffect(() => {
    if (!walkId) return;
    let alive = true;
    void (async () => {
      const [w, points] = await Promise.all([db.walks.get(walkId), pointsOf(db, walkId)]);
      let distanceM = 0;
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]!;
        const b = points[i]!;
        if (a.part === b.part) distanceM += haversineM(a.lngLat, b.lngLat);
      }
      if (alive && w) setInfo({ startedAt: w.startedAt, distanceM });
    })();
    return () => {
      alive = false;
    };
  }, [db, walkId]);

  if (!orphan) return null;
  const run = (f: () => Promise<void>) => {
    setBusy(true);
    void f().finally(() => setBusy(false));
  };

  return (
    <Dialog
      actions={
        <>
          <button
            type="button"
            className={styles.secondary}
            disabled={busy}
            onClick={() => run(() => session.finish())}
          >
            終了して保存
          </button>
          <button
            type="button"
            className={styles.primary}
            disabled={busy}
            onClick={() => run(() => session.resume())}
          >
            続ける
          </button>
        </>
      }
    >
      <p>
        記録中の散歩があります
        {info && `(${formatClock(info.startedAt)} 開始、${formatKm(info.distanceM)})`}
      </p>
    </Dialog>
  );
}
