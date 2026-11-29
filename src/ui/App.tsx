import { useState } from 'react';
import type { Map as MlMap } from 'maplibre-gl';
import styles from './App.module.css';
import { MapContext } from './map/MapContext';
import { MapView } from './map/MapView';
import { Toast } from './parts/Toast';
import { HomeScreen } from './screens/HomeScreen';
import { RecordingScreen } from './screens/RecordingScreen';
import { ResultScreen } from './screens/ResultScreen';
import { ResumeDialog } from './screens/ResumeDialog';
import { SetupScreen } from './screens/SetupScreen';
import { useSessionState } from './session';
import { UpdatePrompt } from './UpdatePrompt';

// 地図を全画面の土台に置き、画面は状態で切り替えて地図の上に重ねる(URL のルーティングは使わない)
export function App() {
  const [map, setMap] = useState<MlMap | null>(null);
  const phase = useSessionState((s) => s.phase);
  const orphan = useSessionState((s) => s.orphan !== null);

  return (
    <MapContext.Provider value={map}>
      <main className={styles.app}>
        <MapView onMap={setMap} />
        {phase === 'booting' && <Message text="読み込んでいます…" />}
        {phase === 'error' && <ErrorView />}
        {phase === 'setup' && <SetupScreen />}
        {phase === 'home' && !orphan && <HomeScreen />}
        {phase === 'recording' && <RecordingScreen />}
        {phase === 'result' && <ResultScreen />}
        {orphan && phase !== 'recording' && <ResumeDialog />}
        <Recomputing />
        <Toast />
        <UpdatePrompt show={phase === 'home' && !orphan} />
      </main>
    </MapContext.Provider>
  );
}

function Message({ text }: { text: string }) {
  return (
    <div className={styles.center} role="status">
      <p className={styles.card}>{text}</p>
    </div>
  );
}

function ErrorView() {
  const error = useSessionState((s) => s.error);
  return (
    <div className={styles.center} role="alert">
      <div className={styles.card}>
        <p>起動できませんでした</p>
        <p className={styles.note}>{error}</p>
        <button type="button" className={styles.button} onClick={() => location.reload()}>
          再読み込み
        </button>
      </div>
    </div>
  );
}

/** 読み込みと塗り直しの進捗。終わるまで操作を止める */
function Recomputing() {
  const r = useSessionState((s) => s.recompute);
  if (!r) return null;
  return (
    <div className={`${styles.center} ${styles.blocking}`} role="status">
      <p className={styles.card}>
        塗りを作り直しています{r.total > 0 && ` ${r.done} / ${r.total}`}
      </p>
    </div>
  );
}
