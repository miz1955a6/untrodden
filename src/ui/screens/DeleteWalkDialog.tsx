// D-02 散歩の破棄・削除の確認
import { useState } from 'react';
import { Dialog } from '../parts/Dialog';
import { useSession } from '../session';
import styles from './screens.module.css';

export function DeleteWalkDialog({
  walkId,
  onClose,
  onDeleted,
}: {
  walkId: string;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const session = useSession();
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    const ok = await session.deleteWalk(walkId);
    setBusy(false);
    onClose();
    if (ok) onDeleted?.();
  };
  return (
    <Dialog
      actions={
        <>
          <button type="button" className={styles.secondary} disabled={busy} onClick={onClose}>
            やめる
          </button>
          <button
            type="button"
            className={styles.danger}
            disabled={busy}
            onClick={() => void remove()}
          >
            {busy ? '塗り直しています…' : '削除'}
          </button>
        </>
      }
    >
      <p>この散歩を削除しますか。塗った道が元に戻ることがあります</p>
    </Dialog>
  );
}
