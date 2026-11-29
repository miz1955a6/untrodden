// バックアップの読み込みの確認(S-05)。「追加する」が標準で、「置き換える」は D-03 で確かめる
import { useEffect, useState } from 'react';
import type { ParsedBackup } from '../../app/data/backup';
import { countNew } from '../../app/data/backup';
import { Dialog } from '../parts/Dialog';
import { useDb, useSession } from '../session';
import styles from './screens.module.css';

export function BackupImportPanel({
  backup,
  onDone,
}: {
  backup: ParsedBackup;
  onDone: (imported: boolean) => void;
}) {
  const session = useSession();
  const db = useDb();
  const [fresh, setFresh] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void db.walks.toArray().then((local) => setFresh(countNew(backup.items, local)));
  }, [db, backup]);

  const run = async (mode: 'add' | 'replace') => {
    setBusy(true);
    setConfirming(false);
    const res = await session.importWalks(
      backup.items,
      mode,
      mode === 'replace' ? backup.settings : undefined,
    );
    setBusy(false);
    if (!res) return;
    session.toast(`読み込みました(${res.added} 件)`);
    onDone(true);
  };

  const d = new Date(backup.exportedAt);
  return (
    <section className={`${styles.sheet} ${styles.half}`} aria-labelledby="backup-title">
      <h2 id="backup-title">バックアップから戻す</h2>
      <p>
        {d.getFullYear()}/{d.getMonth() + 1}/{d.getDate()} に書き出したファイルです。散歩{' '}
        {backup.walkCount} 件{fresh !== null && `中 ${fresh} 件が新しい`}。
      </p>
      <div className={styles.sheetActions}>
        <button
          type="button"
          className={styles.secondary}
          disabled={busy}
          onClick={() => onDone(false)}
        >
          やめる
        </button>
        <button
          type="button"
          className={styles.secondary}
          disabled={busy}
          onClick={() => setConfirming(true)}
        >
          置き換える
        </button>
        <button
          type="button"
          className={styles.primary}
          disabled={busy}
          onClick={() => void run('add')}
        >
          追加する
        </button>
      </div>
      {confirming && (
        <Dialog
          actions={
            <>
              <button
                type="button"
                className={styles.secondary}
                onClick={() => setConfirming(false)}
              >
                やめる
              </button>
              <button type="button" className={styles.danger} onClick={() => void run('replace')}>
                戻す
              </button>
            </>
          }
        >
          <p>今のデータはバックアップの内容に置き換わります</p>
        </Dialog>
      )}
    </section>
  );
}
