import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { tileId, tilesForCircle } from '../../core/tiles/tiles';
import { createDb } from '../../infra/db/db';
import type { Fix, LocationError, LocationSource } from '../../infra/location/types';
import type { WakeLockPort } from '../../infra/wakeLock';
import { Engine } from '../../worker/engine';
import type { PointIn } from '../../worker/engine.api';
import { alongFirstStreet, baseWorld, CENTER, T0, tileData } from '../../worker/testing/world';
import type { RecorderNotice } from './recorder';
import { Recorder } from './recorder';

let n = 0;

/** 手で位置を流し込める入力 */
function fakeLocation() {
  let onFix: ((f: Fix) => void) | null = null;
  let onError: ((e: LocationError) => void) | null = null;
  const src: LocationSource & {
    emit(f: Fix): void;
    fail(e: LocationError): void;
    running: boolean;
  } = {
    running: false,
    start(f, e) {
      onFix = f;
      onError = e;
      this.running = true;
    },
    stop() {
      this.running = false;
    },
    emit: (f) => onFix?.(f),
    fail: (e) => onError?.(e),
  };
  return src;
}

function fakeWakeLock(ok = true): WakeLockPort & { held: boolean } {
  return {
    held: false,
    async acquire() {
      this.held = ok;
      return ok;
    },
    async release() {
      this.held = false;
    },
  };
}

const toFix = (p: PointIn): Fix => ({ lngLat: p.lngLat, accuracyM: p.accuracyM ?? 8, t: p.t });

async function setup(opt: { roads?: boolean; wakeLockOk?: boolean } = {}) {
  const db = createDb(`recorder-${++n}`);
  const engine = new Engine(db);
  await engine.open();
  if (opt.roads !== false) {
    await engine.setHome(CENTER, 500);
    await engine.addTiles(tilesForCircle(CENTER, 700).map((t) => tileData(baseWorld(), tileId(t))));
  }
  let now = 0;
  const location = fakeLocation();
  const wakeLock = fakeWakeLock(opt.wakeLockOk ?? true);
  const notices: RecorderNotice[] = [];
  const requested: string[] = [];
  let tick: (() => void) | null = null;
  const rec = new Recorder({
    engine,
    location,
    wakeLock,
    now: () => now,
    every: (_ms, fn) => {
      tick = fn;
      return () => {
        tick = null;
      };
    },
    roads: { request: (ids) => requested.push(...ids) },
    onNotice: (x) => notices.push(x),
  });
  /** 位置を 1 つ流し、その時刻まで時計を進めて、送るべきなら送る */
  const feed = async (points: PointIn[]) => {
    for (const p of points) {
      now = p.t;
      location.emit(toFix(p));
      tick?.();
      await rec.flush();
    }
  };
  return {
    db,
    engine,
    rec,
    location,
    wakeLock,
    notices,
    requested,
    feed,
    setNow: (t: number) => void (now = t),
    tick: () => tick?.(),
  };
}

const newly = (notices: RecorderNotice[]) =>
  notices.flatMap((x) => (x.type === 'newlyWalked' ? x.segmentIds : []));

describe('記録の進行', () => {
  it('はじめる → 歩く → 終了で、塗った区間が知らされ、結果が返る', async () => {
    const s = await setup();
    await s.rec.start();
    expect(s.wakeLock.held).toBe(true);
    expect(s.location.running).toBe(true);
    await s.feed(alongFirstStreet());
    const res = await s.rec.finish();
    expect(res!.newSegmentIds).toEqual(['101:1-2', '101:2-3']);
    expect(newly(s.notices)).toEqual(['101:1-2', '101:2-3']);
    expect(s.rec.state.kind).toBe('done');
    expect(s.location.running).toBe(false);
    expect(s.wakeLock.held).toBe(false);
    expect((await s.db.walks.get(res!.walkId))!.pointCount).toBe(alongFirstStreet().length);
    s.rec.reset();
    expect(s.rec.state.kind).toBe('idle');
  });

  it('画面が裏に回ったら溜めている点をすぐ渡し、30 秒以上で戻ったら続き番号を増やす', async () => {
    const s = await setup();
    await s.rec.start();
    const pts = alongFirstStreet();
    // 最初の点は 5 秒たつまで手元に溜まる
    await s.feed(pts.slice(0, 1));
    expect(await s.db.trackPoints.count()).toBe(0);
    await s.rec.hidden();
    expect(await s.db.trackPoints.count()).toBe(1);
    s.setNow(pts[0]!.t + 60_000);
    await s.rec.visible();
    expect(s.notices).toContainEqual({ type: 'resumedAfterGap', gapMs: 60_000 });
    await s.feed(pts.slice(1).map((p) => ({ ...p, t: p.t + 60_000 })));
    const res = await s.rec.finish();
    const walk = (await s.db.walks.get(res!.walkId))!;
    expect(walk.gapMs).toBeGreaterThanOrEqual(60_000);
    const parts = new Set((await s.db.trackPoints.toArray()).map((p) => p.part));
    expect([...parts]).toEqual([0, 1]);
  });

  it('engine に渡せなかった点は手元に残し、次に送り直す(二重にならない)', async () => {
    const s = await setup();
    let failOnce = true;
    const original = s.engine.appendPoints.bind(s.engine);
    s.engine.appendPoints = async (id, pts) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('Worker が落ちた');
      }
      return original(id, pts);
    };
    await s.rec.start();
    const pts = alongFirstStreet();
    await s.feed(pts);
    expect(s.notices.some((x) => x.type === 'sendFailed')).toBe(true);
    const res = await s.rec.finish();
    expect(await s.db.trackPoints.count()).toBe(pts.length);
    expect(res!.newSegmentIds).toEqual(['101:1-2', '101:2-3']);
  });

  it('道路データが無い場所では、足りないタイルを取りに行かせ、準備中を知らせる', async () => {
    const s = await setup({ roads: false });
    await s.rec.start();
    await s.feed(alongFirstStreet().slice(0, 25));
    expect(s.requested).toContain(T0);
    expect(s.notices).toContainEqual({ type: 'roadsPending' });
  });

  it('画面をつけたままにできなければ B-02 を出し、位置の失敗も知らせる', async () => {
    const s = await setup({ wakeLockOk: false });
    await s.rec.start();
    expect(s.notices).toContainEqual({ type: 'wakeLockFailed' });
    s.location.fail({ code: 'denied', message: '許可されていません' });
    expect(s.notices).toContainEqual({
      type: 'locationError',
      error: { code: 'denied', message: '許可されていません' },
    });
  });

  it('1 点しか取れなかった散歩は破棄になる', async () => {
    const s = await setup();
    await s.rec.start();
    await s.feed(alongFirstStreet().slice(0, 1));
    expect(await s.rec.finish()).toBeNull();
    expect(s.rec.state.kind).toBe('discarded');
    expect(await s.db.walks.count()).toBe(0);
  });

  it('落ちた後の再開: 続けると、続きの点が新しい続き番号でつながる', async () => {
    const s = await setup();
    await s.rec.start();
    const pts = alongFirstStreet();
    await s.feed(pts.slice(0, 40));
    await s.rec.hidden();

    // 開き直し: 新しい engine と recorder
    const engine = new Engine(s.db);
    const opened = await engine.open();
    expect(opened.recording).toMatchObject({ lastSeq: 39, lastPart: 0 });
    const location = fakeLocation();
    let now = pts[39]!.t + 120_000;
    const rec = new Recorder({
      engine,
      location,
      wakeLock: fakeWakeLock(),
      now: () => now,
      every: () => () => undefined,
    });
    rec.foundOrphan(opened.recording!);
    await rec.resume();
    for (const p of pts.slice(40)) {
      now = p.t + 120_000;
      location.emit(toFix({ ...p, t: now }));
    }
    const res = await rec.finish();
    expect(res!.newSegmentIds).toEqual(['101:1-2', '101:2-3']);
    const tail = (await s.db.trackPoints.toArray()).filter((p) => p.seq >= 40);
    expect(new Set(tail.map((p) => p.part))).toEqual(new Set([1]));
  });

  it('記録中の散歩が残っていても、終了して保存できる', async () => {
    const s = await setup();
    await s.rec.start();
    await s.feed(alongFirstStreet());
    await s.rec.hidden();
    const engine = new Engine(s.db);
    const opened = await engine.open();
    const rec = new Recorder({ engine, location: fakeLocation(), wakeLock: fakeWakeLock() });
    rec.foundOrphan(opened.recording!);
    const res = await rec.finish();
    expect(res!.newSegmentIds).toEqual(['101:1-2', '101:2-3']);
  });

  it('記録していないときの終了は失敗する', async () => {
    const s = await setup();
    await expect(s.rec.finish()).rejects.toThrow();
  });
});
