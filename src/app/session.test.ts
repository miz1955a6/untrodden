import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { createDb } from '../infra/db/db';
import type { Fix, LocationError, LocationSource } from '../infra/location/types';
import type { WakeLockPort } from '../infra/wakeLock';
import { Engine } from '../worker/engine';
import type { PointIn } from '../worker/engine.api';
import type { LngLat } from '../core/geo/haversine';
import {
  alongFirstStreet,
  alongSecondStreet,
  baseWorld,
  CENTER,
  tileData,
} from '../worker/testing/world';
import type { QuotaStore } from './roads/roadFetcher';
import { toCandidate } from './data/gpxImport';
import { Session } from './session';

let n = 0;

function fakeLocation() {
  let onFix: ((f: Fix) => void) | null = null;
  let onError: ((e: LocationError) => void) | null = null;
  const src: LocationSource & { emit(f: Fix): void; fail(e: LocationError): void } = {
    start(f, e) {
      onFix = f;
      onError = e;
    },
    stop() {
      onFix = null;
    },
    emit: (f) => onFix?.(f),
    fail: (e) => onError?.(e),
  };
  return src;
}

const wakeLock = (ok: boolean): WakeLockPort => ({
  acquire: async () => ok,
  release: async () => {},
});

function memoryQuota(): QuotaStore {
  let v: ReturnType<QuotaStore['load']> = null;
  return { load: () => v, save: (x) => void (v = x) };
}

const toFix = (p: PointIn): Fix => ({ lngLat: p.lngLat, accuracyM: p.accuracyM ?? 8, t: p.t });

async function setup(
  opt: {
    fail?: (id: string) => boolean;
    wakeLockOk?: boolean;
    dbName?: string;
    /** 現在地として返す位置('fail' なら取れない) */
    at?: () => LngLat | 'fail';
  } = {},
) {
  const db = createDb(opt.dbName ?? `session-${++n}`);
  const engine = new Engine(db);
  let now = 0;
  let tick: (() => void) | null = null;
  const location = fakeLocation();
  const fetched: string[] = [];
  const session = new Session({
    engine,
    location,
    wakeLock: wakeLock(opt.wakeLockOk ?? true),
    fetchTile: async (id) => {
      fetched.push(id);
      if (opt.fail?.(id)) throw new Error('offline');
      return tileData(baseWorld(), id).osm;
    },
    locate: async () => {
      const at = opt.at?.() ?? CENTER;
      if (at === 'fail') throw new Error('denied');
      return { lngLat: at, accuracyM: 10, t: now };
    },
    quota: memoryQuota(),
    storage: {
      usage: async () => 42,
      persisted: async () => false,
      persist: async () => true,
    },
    now: () => now,
    sleep: async () => {},
    every: (_ms, fn) => {
      tick = fn;
      return () => void (tick = null);
    },
  });
  const feed = async (points: PointIn[]) => {
    for (const p of points) {
      now = p.t;
      location.emit(toFix(p));
      tick?.();
      // 送っている途中なら終わるのを待つ
      await new Promise((r) => setTimeout(r, 0));
    }
    await session.hidden();
    await session.hidden();
    await session.visible();
  };
  return { db, engine, session, location, fetched, feed, setNow: (t: number) => void (now = t) };
}

/** 裏で動く取得と、その後の数字の取り直しが終わるのを待つ */
async function settle(session: Session) {
  for (let i = 0; i < 50 && session.state.roads.busy; i++)
    await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 10));
}

describe('起動と初回設定', () => {
  it('自宅が未設定なら初回設定へ。自宅を決めると近所のタイルを取り、数字が出る', async () => {
    const s = await setup();
    await s.session.boot();
    expect(s.session.state.phase).toBe('setup');
    expect((await s.session.locate()).lngLat).toEqual(CENTER);

    await s.session.setHome(CENTER, 500);
    await settle(s.session);
    const st = s.session.state;
    expect(st.roads.requested).toBeGreaterThan(0);
    expect(st.roads.done).toBe(st.roads.requested);
    expect(st.roads.busy).toBe(false);
    expect(st.roadsVersion).toBeGreaterThan(1);
    expect(st.home!.tilesReady).toBe(st.home!.tilesTotal);
    expect(st.home!.segmentCount).toBeGreaterThan(0);
    expect(st.stats!.percent).toBe(0);

    s.session.completeSetup();
    expect(s.session.state.phase).toBe('home');
  });

  it('取れなかったタイルは「もう一度」と通信の復帰で取り直す', async () => {
    let offline = true;
    const s = await setup({ fail: () => offline });
    await s.session.boot();
    await s.session.setHome(CENTER, 500);
    await settle(s.session);
    expect(s.session.state.roads.failed).toBeGreaterThan(0);
    expect(s.session.state.stats!.percent).toBeNull();

    offline = false;
    await s.session.retryFailed();
    await settle(s.session);
    expect(s.session.state.roads.failed).toBe(0);
    expect(s.session.state.stats!.percent).toBe(0);

    // 取り直すものが無ければ何もしない
    const before = s.fetched.length;
    s.session.online();
    await settle(s.session);
    expect(s.fetched.length).toBe(before);
  });

  it('engine が起動できなければエラーの画面へ', async () => {
    const s = await setup();
    s.engine.hello = async () => {
      throw new Error('VERSION_MISMATCH');
    };
    await s.session.boot();
    expect(s.session.state.phase).toBe('error');
    expect(s.session.state.error).toBe('VERSION_MISMATCH');
  });
});

async function ready(opt: Parameters<typeof setup>[0] = {}) {
  const s = await setup(opt);
  await s.session.boot();
  await s.session.setHome(CENTER, 500);
  await settle(s.session);
  s.session.completeSetup();
  return s;
}

describe('記録と結果', () => {
  it('はじめる → 歩く → 終了で、軌跡と距離が増え、結果の画面へ進む', async () => {
    const s = await ready();
    await s.session.start();
    expect(s.session.state.phase).toBe('recording');
    const pts = alongFirstStreet();
    await s.feed(pts);
    const view = s.session.state.recording!;
    expect(view.track).toHaveLength(1);
    expect(view.track[0]!.length).toBeGreaterThan(1);
    expect(view.distanceM).toBeGreaterThan(0);
    expect(view.lastFix!.t).toBe(pts.at(-1)!.t);
    expect(view.newSegmentIds).toEqual(['101:1-2', '101:2-3']);
    expect(s.session.state.toast!.text).toMatch(/区間/);

    await s.session.finish();
    const st = s.session.state;
    expect(st.phase).toBe('result');
    expect(st.result!.newSegmentIds).toEqual(['101:1-2', '101:2-3']);
    expect(st.stats!.percent).toBeGreaterThan(0);

    s.session.closeResult();
    expect(s.session.state.phase).toBe('home');
    expect(s.session.state.result).toBeNull();
  });

  it('記録できた位置が無ければ、保存せずに地図へ戻る', async () => {
    const s = await ready();
    await s.session.start();
    await s.session.finish();
    expect(s.session.state.phase).toBe('home');
    expect(s.session.state.toast!.text).toBe('記録できた位置がありませんでした');
    expect(await s.db.walks.count()).toBe(0);
  });

  it('30 秒以上裏に回ると軌跡を分け、途切れを知らせる。画面をつけたままにできなければ印を付ける', async () => {
    const s = await ready({ wakeLockOk: false });
    await s.session.start();
    expect(s.session.state.recording!.wakeLockFailed).toBe(true);
    const pts = alongFirstStreet();
    await s.feed(pts.slice(0, 5));
    await s.session.hidden();
    s.setNow(pts[4]!.t + 120_000);
    await s.session.visible();
    expect(s.session.state.toast!.text).toBe('記録を再開しました(途切れ 2 分)');
    await s.feed(pts.slice(5).map((p) => ({ ...p, t: p.t + 120_000 })));
    expect(s.session.state.recording!.track).toHaveLength(2);
  });

  it('位置情報が拒否されたら知らせる', async () => {
    const s = await ready();
    await s.session.start();
    s.location.fail({ code: 'denied', message: '' });
    expect(s.session.state.toast!.text).toMatch(/許可されていません/);
    s.location.fail({ code: 'timeout', message: '' });
    expect(s.session.state.toast!.text).toBe('位置を取得できません');
  });

  it('記録を始められなければ地図に戻る', async () => {
    const s = await ready();
    s.engine.startWalk = async () => {
      throw new Error('DB_FAILED');
    };
    await s.session.start();
    expect(s.session.state.phase).toBe('home');
    expect(s.session.state.toast!.text).toMatch(/DB_FAILED/);
  });

  it('保存に失敗したら記録中のまま知らせる', async () => {
    const s = await ready();
    await s.session.start();
    await s.feed(alongFirstStreet());
    s.engine.finishWalk = async () => {
      throw new Error('DB_FAILED');
    };
    await s.session.finish();
    expect(s.session.state.phase).toBe('recording');
    expect(s.session.state.toast!.text).toMatch(/保存できませんでした/);
  });

  it('道路データの無い場所では「後でまとめて塗る」を出し、取れたら塗る', async () => {
    const s = await setup();
    await s.session.boot();
    s.session.completeSetup();
    // 自宅を決めずに歩く(初回設定を飛ばした場合と同じ扱い)
    s.session.store.setState({ phase: 'home' });
    await s.session.start();
    await s.feed(alongFirstStreet());
    await settle(s.session);
    expect(s.fetched.length).toBeGreaterThan(0);
    await s.session.finish();
    expect(s.session.state.result!.newSegmentIds).toEqual(['101:1-2', '101:2-3']);
    expect(s.session.state.progressVersion).toBeGreaterThan(0);
  });
});

describe('記録中のまま残った散歩(D-01)', () => {
  async function crashed() {
    const name = `session-${++n}`;
    const first = await ready({ dbName: name });
    await first.session.start();
    await first.feed(alongFirstStreet().slice(0, 10));
    // ここでアプリが落ちたとして、同じ保存先で起動し直す
    const again = await setup({ dbName: name });
    await again.session.boot();
    return again;
  }

  it('「続ける」で同じ散歩の記録に戻る', async () => {
    const s = await crashed();
    expect(s.session.state.orphan).not.toBeNull();
    const walkId = s.session.state.orphan!.walkId;
    const o = s.session.state.orphan!;
    await s.session.resume();
    expect(s.session.state.phase).toBe('recording');
    expect(s.session.state.orphan).toBeNull();
    // 記録バーと地図の線は、落ちる前の分を引き継ぐ
    const view = s.session.state.recording!;
    expect(view.startedAt).toBe(o.startedAt);
    expect(view.distanceM).toBe(o.distanceM);
    expect(view.distanceM).toBeGreaterThan(0);
    expect(view.track).toEqual(o.track);
    expect(view.newSegmentIds).toEqual(o.newSegmentIds);
    await s.feed(alongFirstStreet({ seq0: 10, t0: 600_000 }).slice(10));
    // 続きは新しい線になり、途切れをまたいで距離を足さない
    const after = s.session.state.recording!;
    expect(after.track).toHaveLength(o.track.length + 1);
    await s.session.finish();
    expect(s.session.state.result!.walkId).toBe(walkId);
  });

  it('「終了して保存」で結果の画面へ進む', async () => {
    const s = await crashed();
    await s.session.finish();
    expect(s.session.state.phase).toBe('result');
    expect(s.session.state.orphan).toBeNull();
  });
});

describe('履歴と削除(S-04・D-02)', () => {
  async function walked() {
    const s = await ready();
    await s.session.start();
    await s.feed(alongFirstStreet());
    await s.session.finish();
    return s;
  }

  it('結果の画面で破棄すると、塗りが戻って地図へ戻る', async () => {
    const s = await walked();
    const walkId = s.session.state.result!.walkId;
    const version = s.session.state.progressVersion;
    expect(await s.session.deleteWalk(walkId)).toBe(true);
    const st = s.session.state;
    expect(st.phase).toBe('home');
    expect(st.result).toBeNull();
    expect(st.progressVersion).toBe(version + 1);
    expect(st.stats!.percent).toBe(0);
    expect(st.toast!.text).toBe('散歩を削除しました');
    expect((await s.db.walks.get(walkId))!.deletedAt).toBeDefined();
    expect(await s.db.trackPoints.where('walkId').equals(walkId).count()).toBe(0);
  });

  it('詳細で強調した区間は削除で消える。無い散歩は消せず知らせる', async () => {
    const s = await walked();
    s.session.closeResult();
    s.session.highlightWalk(['101:1-2']);
    expect(s.session.state.highlight).toEqual(['101:1-2']);
    expect(await s.session.deleteWalk('missing')).toBe(false);
    expect(s.session.state.toast!.text).toMatch(/削除できませんでした/);
    expect(s.session.state.highlight).toEqual(['101:1-2']);
    s.session.highlightWalk(null);
    expect(s.session.state.highlight).toBeNull();
  });
});

describe('設定とデータ(S-05)', () => {
  const gpxWalk = (t0: number) =>
    toCandidate(
      {
        name: '朝',
        segments: [alongFirstStreet().map((p) => ({ lngLat: p.lngLat, t: t0 + p.t }))],
      },
      'a.gpx',
    ).walk!;

  it('GPX を 1 件取り込むと塗られて結果の画面へ。同じ GPX は弾かれる', async () => {
    const s = await ready();
    const res = await s.session.importWalks([gpxWalk(1_000_000)], 'add');
    expect(res!.added).toBe(1);
    expect(s.session.state.phase).toBe('result');
    expect(s.session.state.result!.newSegmentIds).toEqual(['101:1-2', '101:2-3']);
    expect(s.session.state.recompute).toBeNull();
    s.session.closeResult();
    const again = await s.session.importWalks([gpxWalk(1_000_000)], 'add');
    expect(again!.skipped).toBe(1);
    expect(s.session.state.phase).toBe('home');
  });

  it('道路データがまだ無い辺りの GPX は、届くのを待っていると結果の画面に伝える', async () => {
    const s = await ready();
    const importWalks = s.engine.importWalks.bind(s.engine);
    s.engine.importWalks = async (...args: Parameters<typeof importWalks>) => ({
      ...(await importWalks(...args)),
      missingTiles: ['15/0/0'],
    });
    await s.session.importWalks([gpxWalk(2_000_000)], 'add');
    expect(s.session.state.phase).toBe('result');
    expect(s.session.state.resultRoadsPending).toBe(true);
    s.session.closeResult();
    expect(s.session.state.resultRoadsPending).toBe(false);
  });

  it('置き換えでは設定の自宅に合わせて近所を求め直す。失敗は知らせる', async () => {
    const s = await ready();
    const res = await s.session.importWalks([gpxWalk(0)], 'replace', {
      home: CENTER,
      radiusM: 1000,
    });
    expect(res!.added).toBe(1);
    await settle(s.session);
    expect(s.session.state.home!.radiusM).toBe(1000);
    s.engine.importWalks = async () => {
      throw new Error('BUSY');
    };
    expect(await s.session.importWalks([], 'add')).toBeNull();
    expect(s.session.state.toast!.text).toMatch(/読み込めませんでした/);
  });

  it('しきい値の変更と全体の塗り直しで、塗りを作り直す', async () => {
    const s = await ready();
    await s.session.importWalks([gpxWalk(0)], 'add');
    s.session.closeResult();
    const v = s.session.state.progressVersion;
    await s.session.setWalkedThreshold(0.9);
    expect(s.session.state.progressVersion).toBe(v + 1);
    await s.session.recomputeAll();
    expect(s.session.state.progressVersion).toBe(v + 2);
    expect(s.session.state.toast!.text).toBe('塗りを計算し直しました');
    await s.session.setWalkedThreshold(5);
    expect(s.session.state.toast!.text).toMatch(/変えられませんでした/);
    s.engine.recomputeAll = async () => {
      throw new Error('BUSY');
    };
    await s.session.recomputeAll();
    expect(s.session.state.toast!.text).toMatch(/計算し直せませんでした/);
  });

  it('書き出した日時を残し、近所の道路データを取り直し、保存領域を答える', async () => {
    const s = await ready();
    await s.session.markExported(123);
    expect((await s.db.settings.get('lastExportedAt'))!.value).toBe(123);
    const before = s.fetched.length;
    await s.session.refetchNeighborhood();
    await settle(s.session);
    expect(s.fetched.length).toBeGreaterThan(before);
    expect(await s.session.storageUsage()).toBe(42);
    expect(await s.session.storagePersisted()).toBe(false);
    expect(await s.session.persistStorage()).toBe(true);
  });
});

describe('結果の演出', () => {
  it('塗る前に見せる区間を持ち、結果を閉じると戻す', async () => {
    const s = await ready();
    s.session.holdSegments(['101:1-2']);
    expect(s.session.state.hold).toEqual(['101:1-2']);
    s.session.closeResult();
    expect(s.session.state.hold).toBeNull();
  });
});

describe('最寄りの未踏への案内(F-08)', () => {
  const WEST: LngLat = [0.0035, 0.0055];

  it('経路を出し、歩いて着いたら消して知らせる', async () => {
    const s = await ready({ at: () => WEST });
    await s.session.start();
    await s.feed(alongFirstStreet());
    await s.session.finish();
    s.session.closeResult();

    await s.session.guideToUnwalked();
    const guide = s.session.state.guide!;
    expect(guide.from).toEqual(WEST);
    expect(guide.route.targetSegmentId).toMatch(/^102:/);
    expect(guide.route.lengthM).toBeGreaterThan(0);

    // 記録中も経路は残り、未踏の区間に着いたら消える
    await s.session.start();
    expect(s.session.state.guide).toBe(guide);
    await s.feed(alongSecondStreet({ t0: 86_400_000 }));
    expect(s.session.state.guide).toBeNull();
    expect(s.session.state.toast!.text).toMatch(/^未踏の道に着きました/);
  });

  it('「消す」と散歩の終了で消える', async () => {
    const s = await ready();
    await s.session.guideToUnwalked();
    expect(s.session.state.guide).not.toBeNull();
    s.session.clearGuide();
    expect(s.session.state.guide).toBeNull();

    await s.session.guideToUnwalked();
    await s.session.start();
    await s.feed(alongFirstStreet().slice(0, 3));
    await s.session.finish();
    expect(s.session.state.guide).toBeNull();
  });

  it('近くに未踏が無い・道路データが無い・現在地が取れないときは知らせる', async () => {
    let at: LngLat | 'fail' = WEST;
    const s = await ready({ at: () => at });
    await s.session.start();
    await s.feed([...alongFirstStreet(), ...alongSecondStreet({ t0: 600_000, seq0: 1000 })]);
    await s.session.finish();
    s.session.closeResult();
    await s.session.guideToUnwalked();
    expect(s.session.state.guide).toBeNull();
    expect(s.session.state.toast!.text).toBe('近くに未踏の道はありません');

    at = [0.5, 0.5];
    await s.session.guideToUnwalked();
    expect(s.session.state.toast!.text).toBe('この辺りの道路データがまだありません');

    at = 'fail';
    await s.session.guideToUnwalked();
    expect(s.session.state.toast!.text).toBe('現在地を取れませんでした');
  });
});
