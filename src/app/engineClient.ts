// メイン側から engine(Worker)を呼ぶ窓口。Comlink で包み、道路データの本文は複製せずに転送する
import * as Comlink from 'comlink';
import { registerEngineErrors } from '../worker/comlinkErrors';
import type { EngineApi } from '../worker/engine.api';

export type EngineClient = EngineApi;

/** Worker(またはテストの MessagePort)につなぐ */
export function connectEngine(endpoint: Comlink.Endpoint): EngineClient {
  registerEngineErrors();
  const remote = Comlink.wrap<EngineApi>(endpoint);
  const proxy = <F extends (...a: never[]) => unknown>(f: F | undefined) =>
    f ? Comlink.proxy(f) : undefined;
  return {
    hello: (v) => remote.hello(v),
    open: () => remote.open(),
    setHome: (home, radiusM) => remote.setHome(home, radiusM),
    addTiles: (tiles, onProgress) =>
      remote.addTiles(
        Comlink.transfer(
          tiles,
          tiles.map((t) => t.osm),
        ),
        proxy(onProgress),
      ),
    startWalk: (startedAt) => remote.startWalk(startedAt),
    appendPoints: (walkId, points) => remote.appendPoints(walkId, points),
    finishWalk: (walkId) => remote.finishWalk(walkId),
    importWalks: (items, mode, settings) => remote.importWalks(items, mode, settings),
    deleteWalk: (walkId) => remote.deleteWalk(walkId),
    updateSettings: (patch) => remote.updateSettings(patch),
    recomputeAll: (onProgress) => remote.recomputeAll(proxy(onProgress)),
    getStats: () => remote.getStats(),
    nearestUnwalked: (from) => remote.nearestUnwalked(from),
  };
}

/** 本番の Worker を立ち上げてつなぐ */
export function startEngineWorker(): EngineClient & { terminate(): void } {
  const worker = new Worker(new URL('../worker/engine.worker.ts', import.meta.url), {
    type: 'module',
  });
  return { ...connectEngine(worker), terminate: () => worker.terminate() };
}
