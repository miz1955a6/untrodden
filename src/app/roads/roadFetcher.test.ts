import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../infra/db/db';
import { Engine } from '../../worker/engine';
import type { AddTilesResult, TileData } from '../../worker/engine.api';
import { alongFirstStreet, baseWorld, CENTER, responseFor, T0 } from '../../worker/testing/world';
import type { QuotaStore, RoadFetchEvent } from './roadFetcher';
import {
  DAILY_LIMIT,
  dayKey,
  localStorageQuota,
  MIN_INTERVAL_MS,
  RoadFetcher,
} from './roadFetcher';

/** 進めた分だけ進む時計と、待った時間を記録する sleep */
function clock(start = new Date(2026, 10, 25, 9).getTime()) {
  let t = start;
  const waits: number[] = [];
  return {
    now: () => t,
    advance: (ms: number) => void (t += ms),
    sleep: async (ms: number) => {
      waits.push(ms);
      t += ms;
    },
    waits,
  };
}

function memoryQuota(init: { day: string; count: number } | null = null): QuotaStore & {
  value: { day: string; count: number } | null;
} {
  return {
    value: init,
    load() {
      return this.value;
    },
    save(v) {
      this.value = v;
    },
  };
}

const ok: AddTilesResult = { added: [], recomputed: false, newlyWalked: [] };

function setup(opt: { fail?: string[]; quota?: QuotaStore; fetchMs?: number } = {}) {
  const c = clock();
  const fetched: string[] = [];
  const added: TileData[] = [];
  const events: RoadFetchEvent[] = [];
  const f = new RoadFetcher({
    now: c.now,
    sleep: c.sleep,
    quota: opt.quota ?? memoryQuota(),
    fetchTile: async (id) => {
      fetched.push(id);
      c.advance(opt.fetchMs ?? 300);
      if (opt.fail?.includes(id)) throw new Error('通信できません');
      return new TextEncoder().encode('{"elements":[]}').buffer as ArrayBuffer;
    },
    addTiles: async (tiles) => {
      added.push(...tiles);
      return ok;
    },
    onEvent: (e) => events.push(e),
  });
  return { f, c, fetched, added, events };
}

describe('道路データの取得の順番と回数', () => {
  it('1 枚ずつ取り、前の取得が終わってから 1 秒以上空ける', async () => {
    const s = setup();
    await s.f.request(['a', 'b', 'c']);
    expect(s.fetched).toEqual(['a', 'b', 'c']);
    expect(s.added.map((t) => t.tileId)).toEqual(['a', 'b', 'c']);
    expect(s.c.waits).toEqual([MIN_INTERVAL_MS, MIN_INTERVAL_MS]);
    expect(s.events.at(-1)).toEqual({ type: 'idle' });
  });

  it('同じタイルは 1 度だけ並び、取得中に足したタイルも続けて取る', async () => {
    const s = setup();
    const done = s.f.request(['a', 'b', 'a']);
    s.f.request(['b', 'c']);
    await done;
    expect(s.fetched).toEqual(['a', 'b', 'c']);
  });

  it('失敗したタイルは飛ばして次へ進む(engine に取得待ちのまま残る)', async () => {
    const s = setup({ fail: ['b'] });
    await s.f.request(['a', 'b', 'c']);
    expect(s.added.map((t) => t.tileId)).toEqual(['a', 'c']);
    expect(
      s.events.filter((e) => e.type === 'failed').map((e) => e.type === 'failed' && e.tileId),
    ).toEqual(['b']);
  });

  it('1 日 100 枚に達したら残りを翌日に回し、日が変われば数え直す', async () => {
    const c = clock();
    const quota = memoryQuota({ day: dayKey(c.now()), count: DAILY_LIMIT - 2 });
    const s = setup({ quota });
    await s.f.request(['a', 'b', 'c', 'd']);
    expect(s.fetched).toEqual(['a', 'b']);
    expect(s.events).toContainEqual({ type: 'deferred', tileIds: ['c', 'd'] });
    expect(quota.value!.count).toBe(DAILY_LIMIT);

    s.c.advance(24 * 3_600_000);
    await s.f.request(['c', 'd']);
    expect(s.fetched).toEqual(['a', 'b', 'c', 'd']);
    expect(quota.value).toEqual({ day: dayKey(s.c.now()), count: 2 });
  });

  it('日付は端末の時間帯で数える', () => {
    expect(dayKey(new Date(2026, 0, 2, 23, 59).getTime())).toBe('2026-01-02');
    expect(dayKey(new Date(2026, 0, 3, 0, 0).getTime())).toBe('2026-01-03');
  });
});

describe('engine とつないだ取得', () => {
  it('偽の Overpass が返す応答で、取得待ちのタイルが揃い、記録中の散歩が塗られる', async () => {
    const engine = new Engine(createDb('road-fetcher-1'));
    await engine.open();
    const { neededTiles } = await engine.setHome(CENTER, 500);
    const { walkId } = await engine.startWalk(0);
    const appended = await engine.appendPoints(walkId, alongFirstStreet());
    expect(appended.missingTiles).toEqual([T0]);

    const c = clock();
    const newly: string[] = [];
    const f = new RoadFetcher({
      now: c.now,
      sleep: c.sleep,
      quota: memoryQuota(),
      fetchTile: async (id) =>
        new TextEncoder().encode(JSON.stringify(responseFor(baseWorld(), id)))
          .buffer as ArrayBuffer,
      addTiles: (tiles) => engine.addTiles(tiles),
      onEvent: (e) => {
        if (e.type === 'added') newly.push(...e.result.newlyWalked);
      },
    });
    await f.request([...appended.missingTiles, ...neededTiles]);
    expect(newly.sort()).toEqual(['101:1-2', '101:2-3']);
    const stats = await engine.getStats();
    expect(stats.percent).toBe(50);
    const reopened = new Engine(createDb('road-fetcher-1'));
    expect((await reopened.open()).wantedTiles).toEqual([]);
  });
});

describe('1 日の取得数の置き場所', () => {
  it('localStorage に日付と数を残し、使えなくても止まらない', () => {
    const store = new Map<string, string>();
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
      },
    });
    try {
      expect(localStorageQuota.load()).toBeNull();
      localStorageQuota.save({ day: '2026-11-29', count: 3 });
      expect(localStorageQuota.load()).toEqual({ day: '2026-11-29', count: 3 });
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        get() {
          throw new Error('使えません');
        },
      });
      expect(localStorageQuota.load()).toBeNull();
      expect(() => localStorageQuota.save({ day: '2026-11-29', count: 4 })).not.toThrow();
    } finally {
      if (original) Object.defineProperty(globalThis, 'localStorage', original);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});
