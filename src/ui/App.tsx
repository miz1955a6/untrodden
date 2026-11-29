import styles from './App.module.css';
import { UpdatePrompt } from './UpdatePrompt';
import { isStandalone } from './standalone';

// 雛形の仮画面。地図(S-01)は後の PR で置き換える
export function App() {
  return (
    <main className={styles.screen}>
      <h1 className={styles.title}>untrodden</h1>
      <p className={styles.note}>歩いた道を塗っていく散歩アプリ(準備中)</p>
      <p className={styles.note}>
        {isStandalone() ? 'ホーム画面から開いています' : 'Safari で開いています'}
      </p>
      <UpdatePrompt />
    </main>
  );
}
