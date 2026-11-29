import { useRegisterSW } from 'virtual:pwa-register/react';
import styles from './UpdatePrompt.module.css';

// B-05「新しい版があります」。更新の確認は常に行い、出すのは S-01 のときだけ(F-09)
export function UpdatePrompt({ show }: { show: boolean }) {
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW();

  if (!needRefresh || !show) return null;

  return (
    <div className={styles.banner} role="status">
      <span>新しい版があります</span>
      <button
        className={styles.button}
        type="button"
        onClick={() => void updateServiceWorker(true)}
      >
        再読み込み
      </button>
    </div>
  );
}
