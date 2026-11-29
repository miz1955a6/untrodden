import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { startEngineWorker } from './app/engineClient';
import { Session } from './app/session';
import { createDb } from './infra/db/db';
import { currentPosition } from './infra/location/currentPosition';
import { watchPositionSource } from './infra/location/watchPosition';
import { fetchTileOsm } from './infra/overpass/client';
import { browserStorage } from './infra/storage';
import { screenWakeLock } from './infra/wakeLock';
import { App } from './ui/App';
import './ui/global.css';
import { SessionProvider } from './ui/session';

const root = document.getElementById('root');
if (!root) throw new Error('#root が見つかりません');

// 本番の部品をつなぐ。書き込みは Worker の engine だけで、画面はこの db を読むだけ
const db = createDb();
const session = new Session({
  engine: startEngineWorker(),
  location: watchPositionSource(),
  wakeLock: screenWakeLock(),
  fetchTile: (id) => fetchTileOsm(id),
  locate: () => currentPosition(),
  storage: browserStorage(),
});

document.addEventListener('visibilitychange', () => {
  void (document.visibilityState === 'hidden' ? session.hidden() : session.visible());
});
// ページを離れる直前にも、手元の点を送る
window.addEventListener('pagehide', () => void session.hidden());
window.addEventListener('online', () => session.online());

createRoot(root).render(
  <StrictMode>
    <SessionProvider value={{ session, db }}>
      <App />
    </SessionProvider>
  </StrictMode>,
);

void session.boot();
