// T-01 短い知らせ。2 秒で消える
import { useEffect, useState } from 'react';
import { useSessionState } from '../session';
import styles from './parts.module.css';

export const TOAST_MS = 2_000;

export function Toast() {
  const toast = useSessionState((s) => s.toast);
  /** 出し終えた知らせの id */
  const [doneId, setDoneId] = useState<number | null>(null);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setDoneId(toast.id), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);
  if (!toast || doneId === toast.id) return null;
  return (
    <div className={styles.toast} role="status">
      {toast.text}
    </div>
  );
}
