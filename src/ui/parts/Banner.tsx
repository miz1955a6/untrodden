// B-xx バナー。色だけに頼らないよう、注意とエラーには印を添える
import type { ReactNode } from 'react';
import styles from './parts.module.css';

const MARK = { warn: '⚠︎', error: '⛔︎', info: 'ℹ︎' } as const;

export function Banner({
  tone,
  children,
  action,
}: {
  tone: keyof typeof MARK;
  children: ReactNode;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div className={`${styles.banner} ${styles[tone]}`} role={tone === 'info' ? 'status' : 'alert'}>
      <b aria-hidden="true">{MARK[tone]}</b>
      <span>{children}</span>
      {action && (
        <button type="button" className={styles.bannerButton} onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
  );
}
