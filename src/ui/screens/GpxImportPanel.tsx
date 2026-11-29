// GPX 取り込みプレビュー(S-05)。地図に軌跡を重ね、取り込むものを選ぶ
import { useEffect, useState } from 'react';
import type { GpxCandidate } from '../../app/data/gpxImport';
import { alreadyImported, overlapping } from '../../app/data/gpxImport';
import type { Walk } from '../../core/model';
import { boundsOf, EMPTY, setSource, trackLines } from '../map/geojson';
import { useMap } from '../map/MapContext';
import { Banner } from '../parts/Banner';
import { useDb, useSession } from '../session';
import { formatKm } from '../format';
import styles from './screens.module.css';

const when = (t: number) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export function GpxImportPanel({
  candidates,
  onDone,
}: {
  candidates: GpxCandidate[];
  onDone: () => void;
}) {
  const session = useSession();
  const db = useDb();
  const map = useMap();
  const [walks, setWalks] = useState<Walk[]>([]);
  const [chosen, setChosen] = useState(() =>
    candidates.map((c, i) => (c.walk ? i : -1)).filter((i) => i >= 0),
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void db.walks.toArray().then(setWalks);
  }, [db]);

  // 取り込む軌跡を地図に重ねる
  useEffect(() => {
    if (!map) return;
    const lines = candidates.flatMap((c) => {
      const pts = c.walk?.points ?? [];
      const parts = new Map<number, (typeof pts)[number]['lngLat'][]>();
      for (const p of pts) parts.set(p.part, [...(parts.get(p.part) ?? []), p.lngLat]);
      return [...parts.values()];
    });
    setSource(map, 'track', trackLines(lines));
    const b = boundsOf(lines.flat());
    if (b)
      map.fitBounds(b, { padding: { top: 60, bottom: 380, left: 40, right: 40 }, maxZoom: 17 });
    return () => setSource(map, 'track', EMPTY);
  }, [map, candidates]);

  const toggle = (i: number) =>
    setChosen((c) => (c.includes(i) ? c.filter((x) => x !== i) : [...c, i]));

  /** 取り込み済みの軌跡(同じ GPX か、このアプリが書き出した散歩)は選べなくする */
  const done = candidates.map((c) => alreadyImported(c, walks));
  const picked = chosen.filter((i) => !done[i]);

  const run = async () => {
    setBusy(true);
    const items = picked.map((i) => candidates[i]!.walk!);
    const res = await session.importWalks(items, 'add');
    setBusy(false);
    if (!res) return;
    if (!res.result) {
      session.toast(
        `${res.added} 件取り込みました${res.skipped ? `(${res.skipped} 件は取り込み済み)` : ''}`,
      );
    }
    onDone();
  };

  return (
    <section className={`${styles.sheet} ${styles.half}`} aria-labelledby="gpx-title">
      <h2 id="gpx-title">GPX を取り込む</h2>
      <ul className={`${styles.list} ${styles.scroll}`}>
        {candidates.map((c, i) => {
          const same = done[i];
          const dup = same ? null : overlapping(c, walks);
          return (
            <li key={i} className={styles.settingRow}>
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={picked.includes(i)}
                  disabled={!c.walk || same !== null}
                  onChange={() => toggle(i)}
                />
                <span>
                  <div>{c.name}</div>
                  <div className={styles.sub}>
                    {c.walk
                      ? `${when(c.startedAt!)}・${formatKm(c.distanceM)}・${c.pointCount} 点`
                      : c.reason}
                  </div>
                  {c.walk && same && (
                    <div className={styles.sub}>
                      取り込み済みです({when(same.startedAt)} の散歩)
                    </div>
                  )}
                  {c.walk && dup && (
                    <Banner tone="warn">
                      同じ時間の散歩があります({when(dup.startedAt)}
                      )。取り込むと重なって記録されます
                    </Banner>
                  )}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <div className={styles.sheetActions}>
        <button type="button" className={styles.secondary} disabled={busy} onClick={onDone}>
          やめる
        </button>
        <button
          type="button"
          className={styles.primary}
          disabled={busy || picked.length === 0}
          onClick={() => void run()}
        >
          取り込む
        </button>
      </div>
    </section>
  );
}
