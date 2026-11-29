// S-05 設定とデータ。たまにしか触らない項目を、グループに分けた縦一列のリストにする
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ParsedBackup } from '../../app/data/backup';
import { BackupError, backupFileName, buildBackup, parseBackup } from '../../app/data/backup';
import type { GpxCandidate } from '../../app/data/gpxImport';
import { readGpxFile } from '../../app/data/gpxImport';
import type { Settings } from '../../core/model';
import { saveFile } from '../parts/saveFile';
import { useDb, useSession, useSessionState } from '../session';
import { BackupImportPanel } from './BackupImportPanel';
import { GpxImportPanel } from './GpxImportPanel';
import styles from './screens.module.css';

const RADII: { value: Settings['radiusM']; label: string }[] = [
  { value: 500, label: '500m' },
  { value: 1000, label: '1km' },
  { value: 2000, label: '2km' },
];
const THRESHOLDS = [0.5, 0.6, 0.7, 0.8, 0.9];
const REFETCH_KEY = 'untrodden.roads.refetchedAt';
const DAY_MS = 86_400_000;

const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)}MB`;
const ymd = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
};

function readNumber(key: string): number | null {
  try {
    const v = Number(localStorage.getItem(key));
    return v > 0 ? v : null;
  } catch {
    return null;
  }
}

interface Info {
  walks: number;
  lastExportedAt: number | null;
  threshold: number;
  tilesReady: number;
  tilesWanted: string[];
  lastFetchedAt: number | null;
  usage: number | null;
  persisted: boolean | null;
}

function useInfo(): Info | null {
  const db = useDb();
  const session = useSession();
  const pv = useSessionState((s) => s.progressVersion);
  const rv = useSessionState((s) => s.roadsVersion);
  const [info, setInfo] = useState<Info | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const [walks, settings, tiles, usage, persisted] = await Promise.all([
        db.walks.toArray(),
        db.settings.toArray(),
        db.tiles.toArray(),
        session.storageUsage(),
        session.storagePersisted(),
      ]);
      const get = (k: string) => settings.find((r) => r.key === k)?.value;
      const fetched = tiles.flatMap((t) => (t.fetchedAt ? [t.fetchedAt] : []));
      if (!alive) return;
      setInfo({
        walks: walks.filter((w) => w.status === 'done' && !w.deletedAt).length,
        lastExportedAt: (get('lastExportedAt') as number | undefined) ?? null,
        threshold: (get('walkedThreshold') as number | undefined) ?? 0.7,
        tilesReady: tiles.filter((t) => t.status === 'ready').length,
        tilesWanted: tiles.filter((t) => t.status === 'wanted').map((t) => t.id),
        lastFetchedAt: fetched.length ? Math.max(...fetched) : null,
        usage,
        persisted,
      });
    })();
    return () => {
      alive = false;
    };
  }, [db, session, pv, rv]);
  return info;
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className={styles.month}>{title}</h3>
      <ul className={styles.list}>{children}</ul>
    </section>
  );
}

function Item({
  label,
  value,
  children,
}: {
  label: string;
  value?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className={styles.settingRow}>
      <div>
        <div>{label}</div>
        {value !== undefined && <div className={styles.sub}>{value}</div>}
      </div>
      {children && <div className={styles.settingActions}>{children}</div>}
    </li>
  );
}

export function SettingsSheet({
  onClose,
  onPickHome,
}: {
  onClose: () => void;
  onPickHome: () => void;
}) {
  const session = useSession();
  const db = useDb();
  const home = useSessionState((s) => s.home);
  const roads = useSessionState((s) => s.roads);
  const info = useInfo();
  const [gpx, setGpx] = useState<GpxCandidate[] | null>(null);
  const [backup, setBackup] = useState<ParsedBackup | null>(null);
  const [refetchedAt, setRefetchedAt] = useState(() => readNumber(REFETCH_KEY));
  const [now] = useState(() => Date.now());
  const gpxInput = useRef<HTMLInputElement>(null);
  const backupInput = useRef<HTMLInputElement>(null);

  if (gpx) return <GpxImportPanel candidates={gpx} onDone={() => setGpx(null)} />;
  if (backup) {
    return (
      <BackupImportPanel
        backup={backup}
        onDone={(imported) => {
          setBackup(null);
          if (imported) onClose();
        }}
      />
    );
  }

  const pickFile = async (
    e: React.ChangeEvent<HTMLInputElement>,
    read: (text: string, name: string) => void,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      read(await file.text(), file.name);
    } catch (err) {
      session.toast(err instanceof Error ? err.message : String(err));
    }
  };

  const exportBackup = async () => {
    const at = Date.now();
    const file = await buildBackup(db, at);
    const outcome = await saveFile(backupFileName(at), JSON.stringify(file), 'application/json');
    if (outcome === 'cancelled') return;
    await session.markExported(at);
    session.toast(`書き出しました(${file.walks.filter((w) => !w.deletedAt).length} 件)`);
  };

  const canRefetch = !refetchedAt || now - refetchedAt >= DAY_MS;
  const refetch = () => {
    const at = Date.now();
    try {
      localStorage.setItem(REFETCH_KEY, String(at));
    } catch {
      // 数えられなくても取り直す
    }
    setRefetchedAt(at);
    void session.refetchNeighborhood();
  };

  return (
    <section className={`${styles.sheet} ${styles.full}`} aria-labelledby="settings-title">
      <div className={styles.sheetHeader}>
        <h2 id="settings-title">設定とデータ</h2>
        <button type="button" className={styles.secondary} onClick={onClose}>
          閉じる
        </button>
      </div>
      <input
        ref={gpxInput}
        type="file"
        hidden
        data-testid="gpx-input"
        onChange={(e) => void pickFile(e, (text, name) => setGpx(readGpxFile(text, name)))}
      />
      <input
        ref={backupInput}
        type="file"
        hidden
        data-testid="backup-input"
        onChange={(e) =>
          void pickFile(e, (text) => {
            try {
              setBackup(parseBackup(text));
            } catch (err) {
              throw new Error(
                err instanceof BackupError ? `読み込めません: ${err.message}` : String(err),
                { cause: err },
              );
            }
          })
        }
      />
      <div className={styles.scroll}>
        <Group title="散歩の追加">
          <Item label="GPX を取り込む" value="他のアプリで記録した軌跡を加えます">
            <button
              type="button"
              className={styles.secondary}
              onClick={() => gpxInput.current?.click()}
            >
              選ぶ
            </button>
          </Item>
        </Group>

        <Group title="近所">
          <Item label="自宅の位置" value="変えても塗りは消えません">
            <button type="button" className={styles.secondary} onClick={onPickHome}>
              変える
            </button>
          </Item>
          <Item label="範囲の半径">
            <div className={styles.choices} role="group" aria-label="範囲の半径">
              {RADII.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  className={styles.choice}
                  aria-pressed={home?.radiusM === r.value}
                  disabled={!home}
                  onClick={() => home && void session.setHome(home.home, r.value)}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </Item>
          <Item
            label="道路データを取り直す"
            value={info?.lastFetchedAt ? `最後に取得した日: ${ymd(info.lastFetchedAt)}` : '未取得'}
          >
            <button
              type="button"
              className={styles.secondary}
              disabled={!home || !canRefetch || roads.busy}
              onClick={refetch}
            >
              {canRefetch ? '取り直す' : '明日また'}
            </button>
          </Item>
        </Group>

        <Group title="データ">
          <Item
            label="取得した道路データ"
            value={
              info &&
              `${info.tilesReady} タイル${info.tilesWanted.length ? `・取得待ち ${info.tilesWanted.length} 件` : ''}${roads.busy ? `(取得中 ${roads.done} / ${roads.requested})` : ''}`
            }
          >
            {info && info.tilesWanted.length > 0 && (
              <button
                type="button"
                className={styles.secondary}
                disabled={roads.busy}
                onClick={() => void session.requestTiles(info.tilesWanted)}
              >
                今すぐ取る
              </button>
            )}
          </Item>
          <Item
            label="バックアップを書き出す"
            value={
              info &&
              `散歩 ${info.walks} 件・最後に書き出した日: ${info.lastExportedAt ? ymd(info.lastExportedAt) : 'まだありません'}`
            }
          >
            <button type="button" className={styles.secondary} onClick={() => void exportBackup()}>
              書き出す
            </button>
          </Item>
          <Item label="バックアップから戻す" value="追加か置き換えを選べます">
            <button
              type="button"
              className={styles.secondary}
              onClick={() => backupInput.current?.click()}
            >
              選ぶ
            </button>
          </Item>
          <Item
            label="使用容量"
            value={
              info && `散歩 ${info.walks} 件・${info.usage === null ? '不明' : mb(info.usage)}`
            }
          />
          <Item
            label="保存の保護"
            value={
              info?.persisted === true
                ? '保護されています'
                : info?.persisted === false
                  ? '保護されていません'
                  : '確かめられません'
            }
          >
            {info?.persisted === false && (
              <button
                type="button"
                className={styles.secondary}
                onClick={async () =>
                  session.toast(
                    (await session.persistStorage())
                      ? '保護されました'
                      : '保護できませんでした。ホーム画面に追加すると保護されやすくなります',
                  )
                }
              >
                保護する
              </button>
            )}
          </Item>
        </Group>

        <Group title="詳細">
          <Item label="塗りのしきい値" value="区間の何割を通ったら塗るか">
            <select
              aria-label="塗りのしきい値"
              className={styles.select}
              value={info?.threshold ?? 0.7}
              onChange={(e) => void session.setWalkedThreshold(Number(e.target.value))}
            >
              {THRESHOLDS.map((t) => (
                <option key={t} value={t}>
                  {Math.round(t * 100)}%
                </option>
              ))}
            </select>
          </Item>
          <Item label="塗りをすべて計算し直す">
            <button
              type="button"
              className={styles.secondary}
              onClick={() => void session.recomputeAll()}
            >
              計算し直す
            </button>
          </Item>
        </Group>

        <Group title="情報">
          <Item
            label="地図データの出典"
            value="© OpenStreetMap contributors(道路データ)、OpenFreeMap(背景地図)"
          />
        </Group>
      </div>
    </section>
  );
}
