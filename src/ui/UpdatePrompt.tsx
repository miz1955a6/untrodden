import { useRegisterSW } from 'virtual:pwa-register/react';
import styles from './UpdatePrompt.module.css';

// B-05「新しい版があります」。記録中は出さない条件は、記録の画面を作るときに足す(F-09)
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW();

  if (!needRefresh) return null;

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
