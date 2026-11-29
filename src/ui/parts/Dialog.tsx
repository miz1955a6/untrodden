// D-xx ダイアログ。取り消せない操作の前だけに使う
import type { ReactNode } from 'react';
import styles from './parts.module.css';

export function Dialog({ children, actions }: { children: ReactNode; actions: ReactNode }) {
  return (
    <div className={styles.dialogBack}>
      <div className={styles.dialog} role="alertdialog" aria-modal="true">
        {children}
        <div className={styles.dialogActions}>{actions}</div>
      </div>
    </div>
  );
}
