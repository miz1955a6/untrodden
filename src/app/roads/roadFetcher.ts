// 道路データのタイルを 1 枚ずつ取得して engine に渡す(機能設計書 F-01「取得の順番と回数」)
import type { AddTilesResult, TileData, TileId } from '../../worker/engine.api';

/** 問い合わせの間の最小の間隔(ms) */
export const MIN_INTERVAL_MS = 1_000;
/** 1 日に取るタイルの上限 */
export const DAILY_LIMIT = 100;

/** 1 日の取得数の置き場所。端末ごとの目安なので、消えても困らない localStorage に置く */
export interface QuotaStore {
  load(): { day: string; count: number } | null;
  save(v: { day: string; count: number }): void;
}

export type RoadFetchEvent =
  | { type: 'added'; tileId: TileId; result: AddTilesResult }
  | { type: 'failed'; tileId: TileId; error: unknown }
  /** 1 日の上限に達したので翌日に回した(取得待ちのまま残る) */
  | { type: 'deferred'; tileIds: TileId[] }
  | { type: 'idle' };

export interface RoadFetcherDeps {
  /** engine の addTiles(app は本文を Comlink.transfer で渡す) */
  addTiles(tiles: TileData[]): Promise<AddTilesResult>;
  fetchTile(tileId: TileId): Promise<ArrayBuffer>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  quota?: QuotaStore;
  onEvent?: (e: RoadFetchEvent) => void;
}

const QUOTA_KEY = 'untrodden.overpass.daily';

export const localStorageQuota: QuotaStore = {
  load() {
    try {
      const raw = globalThis.localStorage?.getItem(QUOTA_KEY);
      return raw ? (JSON.parse(raw) as { day: string; count: number }) : null;
    } catch {
      return null;
    }
  },
  save(v) {
    try {
      globalThis.localStorage?.setItem(QUOTA_KEY, JSON.stringify(v));
    } catch {
      // 保存できなくても取得は続ける(その日の数え直しになるだけ)
    }
  },
};

/** 端末の時間帯での日付 */
export function dayKey(t: number): string {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * 取得待ちのタイルを 1 度に 1 枚ずつ、間を 1 秒以上空けて取り、engine の addTiles に渡す。
 * 失敗したタイルは engine に取得待ちのまま残るので、通信が戻ったときや次の起動時に request し直す
 */
export class RoadFetcher {
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly quota: QuotaStore;
  private pending: TileId[] = [];
  private running: Promise<void> | null = null;
  private lastDoneAt = -Infinity;

  constructor(private readonly deps: RoadFetcherDeps) {
    this.now = deps.now ?? (() => Date.now());
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.quota = deps.quota ?? localStorageQuota;
  }

  /** 取るタイルを足す。同じタイルは 1 度だけ並ぶ。戻り値は待ち行列が空になったら解決する */
  request(tileIds: readonly TileId[]): Promise<void> {
    for (const id of tileIds) if (!this.pending.includes(id)) this.pending.push(id);
    this.running ??= this.drain().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** 待ち行列に残っているタイル */
  get queued(): readonly TileId[] {
    return this.pending;
  }

  private usedToday(): number {
    const q = this.quota.load();
    return q && q.day === dayKey(this.now()) ? q.count : 0;
  }

  private async drain(): Promise<void> {
    while (this.pending.length > 0) {
      const used = this.usedToday();
      if (used >= DAILY_LIMIT) {
        const rest = this.pending;
        this.pending = [];
        this.deps.onEvent?.({ type: 'deferred', tileIds: rest });
        break;
      }
      const id = this.pending.shift()!;
      const wait = this.lastDoneAt + MIN_INTERVAL_MS - this.now();
      if (wait > 0) await this.sleep(wait);
      this.quota.save({ day: dayKey(this.now()), count: used + 1 });
      let osm: ArrayBuffer;
      try {
        osm = await this.deps.fetchTile(id);
      } catch (error) {
        this.deps.onEvent?.({ type: 'failed', tileId: id, error });
        continue;
      } finally {
        this.lastDoneAt = this.now();
      }
      try {
        const result = await this.deps.addTiles([{ tileId: id, osm }]);
        this.deps.onEvent?.({ type: 'added', tileId: id, result });
      } catch (error) {
        this.deps.onEvent?.({ type: 'failed', tileId: id, error });
      }
    }
    this.deps.onEvent?.({ type: 'idle' });
  }
}
