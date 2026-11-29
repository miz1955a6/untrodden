// 結合テスト: Worker の公開関数を fake-indexeddb の上の本物の Dexie と動かす(テスト方針書 I-01〜I-21)
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { tileId, tilesForCircle } from '../core/tiles/tiles';
import type { UntroddenDB } from '../infra/db/db';
import { createDb } from '../infra/db/db';
import type { EngineOptions } from './engine';
import { Engine } from './engine';
import type { ImportedWalk, PointIn } from './engine.api';
import { ENGINE_API_VERSION, EngineError } from './engine.api';
import {
  acrossBorder,
  alongFirstStreet,
  alongSecondStreet,
  baseWorld,
  CENTER,
  DAY,
  editedWorld,
  T0,
  T1,
  tileData,
  walkPoints,
} from './testing/world';
import type { World } from './testing/world';

let dbCount = 0;
let idCount = 0;
/** 2026-11-25(水)9:00(端末の時間帯)。散歩の時刻の起点 */
const START = new Date(2026, 10, 25, 9).getTime();
const NOW = START + 3 * DAY;

/** 自宅を CENTER、半径 500m にしたときの近所のタイル(5 枚) */
const NEIGHBOR_TILES = tilesForCircle(CENTER, 700).map(tileId);
// 東どなりの T1 も近所のタイルに入る
const ALL_TILES = NEIGHBOR_TILES;

async function setup(opt: EngineOptions = {}, db: UntroddenDB = createDb(`engine-${++dbCount}`)) {
  const e = new Engine(db, { now: () => NOW, uuid: () => `walk-${++idCount}`, ...opt });
  const opened = await e.open();
  return { db, e, opened };
}

async function withRoads(e: Engine, world: World = baseWorld(), tiles = ALL_TILES) {
  await e.setHome(CENTER, 500);
  return e.addTiles(tiles.map((id) => tileData(world, id)));
}

async function record(e: Engine, points: PointIn[]) {
  const { walkId } = await e.startWalk(points[0]!.t);
  const appended = await e.appendPoints(walkId, points);
  const result = await e.finishWalk(walkId);
  return { walkId, appended, result };
}

const progress = async (db: UntroddenDB) =>
  (await db.segmentProgress.toArray()).sort((a, b) => (a.segmentId < b.segmentId ? -1 : 1));

/** 区間 ID ごとの塗りの状態(散歩の ID を含めずに比べるとき) */
const shape = async (db: UntroddenDB) =>
  (await progress(db)).map((p) => [p.segmentId, p.covered, p.walked, p.passCount]);

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof EngineError) return e.code;
    throw e;
  }
  return 'OK';
}

async function exportBackup(db: UntroddenDB): Promise<ImportedWalk[]> {
  const walks = await db.walks.toArray();
  const points = await db.trackPoints.toArray();
  return walks.map((w) => ({
    id: w.id,
    source: w.source,
    startedAt: w.startedAt,
    endedAt: w.endedAt,
    gapMs: w.gapMs,
    updatedAt: w.updatedAt,
    ...(w.deletedAt !== undefined ? { deletedAt: w.deletedAt } : {}),
    ...(w.sourceHash !== undefined ? { sourceHash: w.sourceHash } : {}),
    points: points
      .filter((p) => p.walkId === w.id)
      .map(({ seq, part, t, lngLat, accuracyM }) => ({ seq, part, t, lngLat, accuracyM })),
  }));
}

const gpx = (points: PointIn[], sourceHash: string): ImportedWalk => ({
  source: 'gpx',
  sourceHash,
  startedAt: points[0]!.t,
  points,
});

describe('起動と版', () => {
  it('I-10 何も無いとき open は失敗せず、道路が要る関数は NO_ROADS、自宅が要る関数は NO_HOME', async () => {
    const { e, opened } = await setup();
    expect(opened).toEqual({
      apiVersion: ENGINE_API_VERSION,
      home: null,
      wantedTiles: [],
      recording: null,
      fixed: [],
      recomputed: false,
    });
    expect(await codeOf(e.nearestUnwalked(CENTER))).toBe('NO_ROADS');
    expect(await codeOf(e.getStats())).toBe('NO_HOME');
  });

  it('I-12 版が違うと VERSION_MISMATCH', async () => {
    const { e } = await setup();
    expect(await e.hello(ENGINE_API_VERSION)).toEqual({ apiVersion: ENGINE_API_VERSION });
    expect(await codeOf(e.hello(ENGINE_API_VERSION - 1))).toBe('VERSION_MISMATCH');
  });

  it('open の前の書き込みと、不正な入力は INVALID_INPUT', async () => {
    const e = new Engine(createDb(`engine-${++dbCount}`));
    expect(await codeOf(e.startWalk(0))).toBe('INVALID_INPUT');
    await e.open();
    expect(await codeOf(e.setHome([200, 0], 500))).toBe('INVALID_INPUT');
    expect(await codeOf(e.setHome(CENTER, 700 as 500))).toBe('INVALID_INPUT');
    expect(await codeOf(e.appendPoints('none', []))).toBe('INVALID_INPUT');
    expect(await codeOf(e.updateSettings({ walkedThreshold: 2 }))).toBe('INVALID_INPUT');
    expect(await codeOf(e.addTiles([{ tileId: 'x', osm: new ArrayBuffer(0) }]))).toBe(
      'INVALID_INPUT',
    );
  });
});

describe('道路データ', () => {
  it('setHome は近所のタイルを取得待ちにし、addTiles で区間が入る', async () => {
    const { e, db } = await setup();
    const home = await e.setHome(CENTER, 500);
    expect(home.neededTiles).toEqual([...NEIGHBOR_TILES].sort());
    expect(home.summary).toMatchObject({ tilesReady: 0, tilesTotal: 5, segmentCount: 0 });
    const added = await e.addTiles(ALL_TILES.map((id) => tileData(baseWorld(), id)));
    expect(added).toEqual({ added: ALL_TILES, recomputed: false, newlyWalked: [] });
    const ids = (await db.segments.toArray()).map((s) => s.id).sort();
    expect(ids).toEqual([
      '101:1-2',
      '101:2-3',
      '102:2-5',
      '102:4-2',
      '201:11-13',
      '201:13-14',
      '202:13-22',
      '202:21-13',
    ]);
    const inRange = (await db.segments.toArray()).filter((s) => s.inRange).map((s) => s.id);
    expect(inRange.sort()).toEqual(['101:1-2', '101:2-3', '102:2-5', '102:4-2']);
    expect(await db.tiles.where('status').equals('wanted').count()).toBe(0);
    const stats = await e.getStats();
    expect(stats.percent).toBe(0);
    expect(stats.totalLengthM).toBeCloseTo(1113, -1);
  });

  it('I-19 境目をまたぐ区間は、どちらのタイルから取っても同じ ID で 1 つだけ', async () => {
    const a = await setup();
    await a.e.addTiles([tileData(baseWorld(), T0)]);
    const fromT0 = (await a.db.segments.toArray()).filter((s) => s.wayId === 201);
    const b = await setup();
    await b.e.addTiles([tileData(baseWorld(), T1)]);
    const fromT1 = (await b.db.segments.toArray()).filter((s) => s.wayId === 201);
    expect(fromT0).toEqual(fromT1);
    expect(fromT0.map((s) => s.id).sort()).toEqual(['201:11-13', '201:13-14']);
    await a.e.addTiles([tileData(baseWorld(), T1)]);
    expect((await a.db.segments.toArray()).filter((s) => s.wayId === 201)).toEqual(fromT0);
  });

  it('同じタイルを 2 回渡しても結果は変わらない', async () => {
    const { e, db } = await setup();
    await withRoads(e);
    await record(e, alongFirstStreet({ t0: START }));
    const before = { segs: await db.segments.toArray(), prog: await progress(db) };
    const again = await e.addTiles([tileData(baseWorld(), T0)]);
    expect(again.recomputed).toBe(false);
    expect(await db.segments.toArray()).toEqual(before.segs);
    expect(await progress(db)).toEqual(before.prog);
  });

  it('I-21 同じ道を新しい内容で受け取ると、その道の区間が置き換わり塗り直される', async () => {
    const { e, db } = await setup();
    await withRoads(e);
    await record(e, alongFirstStreet({ t0: START }));
    const res = await e.addTiles([tileData(editedWorld(), T0)]);
    expect(res.recomputed).toBe(true);
    const ids = (await db.segments.where('wayId').equals(101).toArray()).map((s) => s.id).sort();
    expect(ids).toEqual(['101:1-6', '101:2-3', '101:6-2']);
    expect((await progress(db)).map((p) => p.segmentId)).not.toContain('101:1-2');
    const after = await progress(db);
    await e.recomputeAll();
    expect(await progress(db)).toEqual(after);
    expect(after.filter((p) => p.walked).map((p) => p.segmentId)).toEqual([
      '101:1-6',
      '101:2-3',
      '101:6-2',
    ]);
  });

  it('I-20 自宅や半径を変えても塗りは消えず、近所の判定と踏破率だけが変わる', async () => {
    const { e, db } = await setup();
    await withRoads(e);
    await record(e, alongFirstStreet({ t0: START }));
    await record(e, acrossBorder({ t0: START + DAY }));
    const before = await progress(db);
    expect((await e.getStats()).percent).toBe(50);
    // 自宅を東の道 202 の上へ。半径 500m なら近所は 201・202 の区間になる
    const moved = await e.setHome([0.012, 0.0055], 500);
    expect(moved.neededTiles.length).toBeGreaterThan(0);
    expect(await progress(db)).toEqual(before);
    const inRange = (await db.segments.toArray()).filter((s) => s.inRange).map((s) => s.id);
    expect(inRange.sort()).toEqual(['201:11-13', '201:13-14', '202:13-22', '202:21-13']);
    await e.addTiles(moved.neededTiles.map((id) => tileData(baseWorld(), id)));
    expect((await e.getStats()).percent).toBeGreaterThan(50);
    expect(await progress(db)).toEqual(before);
  });
});

describe('記録', () => {
  it('歩いた区間が塗られ、結果に踏破率の前後と初踏破の通りが入る', async () => {
    const { e, db } = await setup();
    await withRoads(e);
    const { walkId, appended, result } = await record(e, alongFirstStreet({ t0: START }));
    expect(appended).toEqual({
      newlyWalked: ['101:1-2', '101:2-3'],
      painted: true,
      missingTiles: [],
    });
    expect(result).toEqual({
      walkId,
      newSegmentIds: ['101:1-2', '101:2-3'],
      percentBefore: 0,
      percentAfter: 50,
      firstNamedStreets: ['一番通り'],
      milestone: 50,
      // 道 101 を歩き切ったマスを制覇した(F-10)
      newCells: ['17/65537/65533'],
    });
    const walk = (await db.walks.get(walkId))!;
    expect(walk.status).toBe('done');
    expect(walk.distanceM).toBeCloseTo(556, -1);
    expect(walk.newSegmentIds).toEqual(['101:1-2', '101:2-3']);
    const stats = await e.getStats();
    expect(stats).toMatchObject({ percent: 50, newSegmentsThisWeek: 2 });
    expect(stats.outside).toEqual({ walkedSegments: 0, walkedLengthM: 0 });
    expect(stats.cells!.conquered).toBe(1);
    expect(stats.cells!.total).toBeGreaterThan(1);
  });

  it('I-01 同じ seq の点を 2 回送っても、点も塗りも二重にならない', async () => {
    const { e, db } = await setup();
    await withRoads(e);
    const pts = alongFirstStreet({ t0: START });
    const { walkId } = await e.startWalk(START);
    const first = await e.appendPoints(walkId, pts);
    const snap = { n: await db.trackPoints.count(), prog: await progress(db) };
    const second = await e.appendPoints(walkId, pts);
    expect(second.newlyWalked).toEqual([]);
    expect(first.newlyWalked.length).toBe(2);
    expect(await db.trackPoints.count()).toBe(snap.n);
    expect((await db.walks.get(walkId))!.pointCount).toBe(pts.length);
    expect(await progress(db)).toEqual(snap.prog);
  });

  it('点を少しずつ送っても、まとめて送ったときと同じ塗り', async () => {
    const pts = alongFirstStreet({ t0: START });
    const a = await setup();
    await withRoads(a.e);
    await record(a.e, pts);
    const b = await setup();
    await withRoads(b.e);
    const { walkId } = await b.e.startWalk(START);
    const seen: string[] = [];
    for (let i = 0; i < pts.length; i += 20) {
      seen.push(...(await b.e.appendPoints(walkId, pts.slice(i, i + 20))).newlyWalked);
    }
    const res = await b.e.finishWalk(walkId);
    expect(seen).toEqual(res!.newSegmentIds);
    expect(await shape(b.db)).toEqual(await shape(a.db));
  });

  it('I-02 保存の途中で失敗したら、点も塗りも元のまま', async () => {
    let fail = false;
    const { e, db } = await setup({
      beforeCommit: (op) => {
        if (fail && op === 'appendPoints') throw new Error('書き込みの失敗');
      },
    });
    await withRoads(e);
    const pts = alongFirstStreet({ t0: START });
    const { walkId } = await e.startWalk(START);
    await e.appendPoints(walkId, pts.slice(0, 30));
    const snap = {
      points: await db.trackPoints.toArray(),
      prog: await progress(db),
      walk: await db.walks.get(walkId),
    };
    fail = true;
    expect(await codeOf(e.appendPoints(walkId, pts.slice(30)))).toBe('DB_FAILED');
    expect(await db.trackPoints.toArray()).toEqual(snap.points);
    expect(await progress(db)).toEqual(snap.prog);
    expect(await db.walks.get(walkId)).toEqual(snap.walk);
    // 送り直せば続きから塗られる
    fail = false;
    const retry = await e.appendPoints(walkId, pts.slice(30));
    expect(retry.newlyWalked.length).toBeGreaterThan(0);
    expect(await db.trackPoints.count()).toBe(pts.length);
  });

  it('I-03 記録中に落ちても、open が散歩を返し、新しい続き番号でつながる', async () => {
    const { e, db } = await setup();
    await withRoads(e);
    const pts = alongFirstStreet({ t0: START });
    const half = pts.slice(0, 40);
    const { walkId } = await e.startWalk(START);
    await e.appendPoints(walkId, half);

    // 落ちた後: 同じデータベースを新しい engine で開く
    const again = await setup({}, db);
    const before = (await db.walks.get(walkId))!;
    expect(again.opened.recording).toEqual({
      walkId,
      lastSeq: 39,
      lastPart: 0,
      startedAt: START,
      distanceM: before.distanceM,
      track: [half.map((p) => p.lngLat)],
      // 「続ける」で記録バーに出す新規区間は、落ちる前に塗った区間
      newSegmentIds: expect.arrayContaining(['101:1-2']),
    });
    expect(again.opened.recomputed).toBe(false);
    const rest = pts.slice(40).map((p, i) => ({ ...p, seq: 40 + i, part: 1, t: p.t + 60_000 }));
    await again.e.appendPoints(walkId, rest);
    const res = await again.e.finishWalk(walkId);
    expect(res!.newSegmentIds).toContain('101:1-2');
    const walk = (await db.walks.get(walkId))!;
    expect(walk.pointCount).toBe(pts.length);
    expect(walk.gapMs).toBeGreaterThan(60_000);
  });

  it('I-04 finishWalk の結果が再計算と一致する', async () => {
    const { e, db } = await setup();
    await withRoads(e);
    await record(e, alongFirstStreet({ t0: START }));
    await record(e, alongSecondStreet({ t0: START + DAY }));
    const walks = await db.walks.toArray();
    const before = await progress(db);
    let calls = 0;
    await e.recomputeAll(() => calls++);
    expect(calls).toBe(2);
    expect(await progress(db)).toEqual(before);
    expect(await db.walks.toArray()).toEqual(walks);
  });

  it('I-17 点が 2 つ未満の散歩は跡を残さない', async () => {
    const { e, db } = await setup();
    await withRoads(e);
    await record(e, alongFirstStreet({ t0: START }));
    const snap = {
      walks: await db.walks.toArray(),
      points: await db.trackPoints.count(),
      prog: await progress(db),
    };
    const { walkId } = await e.startWalk(START + DAY);
    await e.appendPoints(walkId, alongSecondStreet({ t0: START + DAY }).slice(0, 1));
    expect(await e.finishWalk(walkId)).toBeNull();
    expect(await db.walks.toArray()).toEqual(snap.walks);
    expect(await db.trackPoints.count()).toBe(snap.points);
    expect(await progress(db)).toEqual(snap.prog);
  });

  it('記録中の散歩は同時に 1 つだけ', async () => {
    const { e } = await setup();
    await e.startWalk(START);
    expect(await codeOf(e.startWalk(START + 1))).toBe('INVALID_INPUT');
  });

  it('I-14 道路データが無いときも点は保存され、タイルが届いたら始めからあった場合と同じ塗りになる', async () => {
    const pts = alongFirstStreet({ t0: START });
    const ref = await setup();
    await withRoads(ref.e);
    await record(ref.e, pts);

    const { e, db } = await setup();
    await e.setHome(CENTER, 500);
    const { walkId } = await e.startWalk(START);
    const first = await e.appendPoints(walkId, pts.slice(0, 50));
    expect(first).toEqual({ newlyWalked: [], painted: false, missingTiles: [T0] });
    expect(await db.trackPoints.count()).toBe(50);

    // 取得の最中に届いた点は、保存だけして後で塗る
    const adding = e.addTiles(ALL_TILES.map((id) => tileData(baseWorld(), id)));
    const during = await e.appendPoints(walkId, pts.slice(50));
    expect(during.painted).toBe(false);
    const added = await adding;
    expect(added.newlyWalked.length).toBeGreaterThan(0);
    expect(await db.trackPoints.count()).toBe(pts.length);
    await e.finishWalk(walkId);
    expect(await shape(db)).toEqual(await shape(ref.db));
  });
});

describe('同時実行', () => {
  it('I-11 重い処理の最中に、点の保存とタイルの追加以外の書き込みを呼ぶと BUSY', async () => {
    const { e } = await setup();
    await withRoads(e);
    const { walkId } = await e.startWalk(START);
    const heavy = e.recomputeAll();
    expect(await codeOf(e.setHome(CENTER, 1000))).toBe('BUSY');
    expect(await codeOf(e.finishWalk(walkId))).toBe('BUSY');
    expect(await codeOf(e.deleteWalk(walkId))).toBe('BUSY');
    expect(await codeOf(e.updateSettings({ walkedThreshold: 0.8 }))).toBe('BUSY');
    expect(await codeOf(e.importWalks([], 'add'))).toBe('BUSY');
    expect(await codeOf(e.appendPoints(walkId, alongFirstStreet({ t0: START })))).toBe('OK');
    expect(await codeOf(e.addTiles([tileData(baseWorld(), T0)]))).toBe('OK');
    expect(await codeOf(e.getStats())).toBe('OK');
    await heavy;
    expect(await codeOf(e.finishWalk(walkId))).toBe('OK');
  });
});

describe('起動時点検', () => {
  it('I-05 塗りだけ消えたデータを、軌跡から復元する', async () => {
    const { e, db } = await setup();
    await withRoads(e);
    await record(e, alongFirstStreet({ t0: START }));
    const before = await progress(db);
    await db.segmentProgress.clear();
    const again = await setup({}, db);
    expect(again.opened.recomputed).toBe(true);
    expect(again.opened.fixed.length).toBeGreaterThan(0);
    expect(await progress(db)).toEqual(before);
  });

  it('持ち主のいない点を消し、点の数を数え直す', async () => {
    const { e, db } = await setup();
    await withRoads(e);
    const { walkId } = await record(e, alongFirstStreet({ t0: START }));
    await db.trackPoints.put({ walkId: 'ghost', seq: 0, part: 0, t: 0, lngLat: [0, 0] });
    await db.walks.update(walkId, { pointCount: 1 });
    const again = await setup({}, db);
    expect(again.opened.fixed).toHaveLength(2);
    expect(await db.trackPoints.where('walkId').equals('ghost').count()).toBe(0);
    expect((await db.walks.get(walkId))!.pointCount).toBe(alongFirstStreet().length);
  });

  it('I-15 塗りの前提が変わったら起動時に塗り直し、変わらなければ塗り直さない', async () => {
    const { e, db } = await setup();
    await withRoads(e);
    await record(e, alongFirstStreet({ t0: START, stepM: 6 }));
    const same = await setup({}, db);
    expect(same.opened.recomputed).toBe(false);

    await db.settings.put({ key: 'walkedThreshold', value: 0.99 });
    const changed = await setup({}, db);
    expect(changed.opened.recomputed).toBe(true);
    const after = await progress(db);
    await changed.e.recomputeAll();
    expect(await progress(db)).toEqual(after);
    const key = await db.settings.get('progressKey');
    expect(key!.value).toMatch(/t0\.99$/);
  });

  it('記録中のまま残った散歩が 2 つあれば、古い方を終了して保存する', async () => {
    const { e, db } = await setup();
    await withRoads(e);
    const { walkId: older } = await e.startWalk(START);
    await e.appendPoints(older, alongFirstStreet({ t0: START }));
    await db.walks.put({
      id: 'newer',
      source: 'live',
      status: 'recording',
      startedAt: START + DAY,
      distanceM: 0,
      gapMs: 0,
      pointCount: 0,
      newSegmentIds: [],
      updatedAt: START + DAY,
    });
    const again = await setup({}, db);
    expect(again.opened.recording?.walkId).toBe('newer');
    expect((await db.walks.get(older))!.status).toBe('done');
    expect((await db.walks.get(older))!.newSegmentIds).toEqual(['101:1-2', '101:2-3']);
  });
});

describe('履歴と読み込み', () => {
  it('I-16 削除した散歩は印だけ残り、集計にも塗りにも入らない', async () => {
    let now = NOW;
    const { e, db } = await setup({ now: () => now });
    await withRoads(e);
    const { walkId } = await record(e, alongFirstStreet({ t0: START }));
    await record(e, alongSecondStreet({ t0: START + DAY }));
    const backupBefore = await exportBackup(db);
    now = NOW + 60_000;
    await e.deleteWalk(walkId);
    const marked = (await db.walks.get(walkId))!;
    expect(marked.deletedAt).toBe(NOW + 60_000);
    expect(await db.trackPoints.where('walkId').equals(walkId).count()).toBe(0);

    const ref = await setup();
    await withRoads(ref.e);
    await record(ref.e, alongSecondStreet({ t0: START + DAY }));
    expect(await shape(db)).toEqual(await shape(ref.db));
    expect((await e.getStats()).percent).toBe(50);

    // 印のあるバックアップを「追加」で読むと、手元の同じ散歩にも印が付く
    const other = await setup();
    await withRoads(other.e);
    await other.e.importWalks(backupBefore, 'add');
    expect(await other.db.walks.where('status').equals('done').count()).toBe(2);
    const res = await other.e.importWalks(await exportBackup(db), 'add');
    expect(res.recomputed).toBe(true);
    expect((await other.db.walks.get(walkId))!.deletedAt).toBe(NOW + 60_000);
    expect(await other.db.trackPoints.where('walkId').equals(walkId).count()).toBe(0);
    expect(await shape(other.db)).toEqual(await shape(db));
  });

  it('I-06 バックアップを書き出して「置き換え」で読むと元に戻る', async () => {
    const { e, db } = await setup();
    await withRoads(e);
    await record(e, alongFirstStreet({ t0: START }));
    await record(e, acrossBorder({ t0: START + DAY }));
    const backup = await exportBackup(db);

    const other = await setup();
    await other.e.addTiles(ALL_TILES.map((id) => tileData(baseWorld(), id)));
    await record(other.e, alongSecondStreet({ t0: START })); // 置き換えで消える
    const res = await other.e.importWalks(backup, 'replace', { home: CENTER, radiusM: 500 });
    expect(res).toMatchObject({ added: 2, skipped: 0, recomputed: true, missingTiles: [] });
    expect(await other.db.walks.toArray()).toEqual(await db.walks.toArray());
    expect(await other.db.trackPoints.toArray()).toEqual(await db.trackPoints.toArray());
    expect(await progress(other.db)).toEqual(await progress(db));
    expect(await other.e.getStats()).toEqual(await e.getStats());
  });

  it('I-07 同じバックアップを 2 回「追加」しても重複しない', async () => {
    const { e, db } = await setup();
    await withRoads(e);
    await record(e, alongFirstStreet({ t0: START }));
    const backup = await exportBackup(db);
    const other = await setup();
    await withRoads(other.e);
    expect((await other.e.importWalks(backup, 'add')).added).toBe(1);
    const second = await other.e.importWalks(backup, 'add');
    expect(second).toMatchObject({ added: 0, skipped: 1 });
    expect(await other.db.walks.count()).toBe(1);
    expect(await progress(other.db)).toEqual(await progress(db));
  });

  it('I-08 同じ GPX を 2 回取り込んでも 1 件', async () => {
    const { e, db } = await setup();
    await withRoads(e);
    const item = gpx(alongFirstStreet({ t0: START }), 'hash-a');
    const first = await e.importWalks([item], 'add');
    expect(first).toMatchObject({ added: 1, skipped: 0, recomputed: false });
    expect(first.result).toMatchObject({
      newSegmentIds: ['101:1-2', '101:2-3'],
      percentBefore: 0,
      percentAfter: 50,
    });
    const second = await e.importWalks([item], 'add');
    expect(second).toMatchObject({ added: 0, skipped: 1 });
    expect(await db.walks.count()).toBe(1);
  });

  it('I-08 書き出した GPX を取り込み直しても重複しない(削除した散歩なら取り込める)', async () => {
    const { e, db } = await setup();
    await withRoads(e);
    const points = alongFirstStreet({ t0: START });
    const { walkId } = await record(e, points);
    const again = gpx(points, `walk:${walkId}`);
    expect(await e.importWalks([again], 'add')).toMatchObject({ added: 0, skipped: 1 });
    expect(await db.walks.count()).toBe(1);

    await e.deleteWalk(walkId);
    expect(await e.importWalks([again], 'add')).toMatchObject({ added: 1, skipped: 0 });
    // 取り込んだものを書き出して、もう一度取り込んでも増えない
    expect(await e.importWalks([again], 'add')).toMatchObject({ added: 0, skipped: 1 });
    expect((await db.walks.toArray()).filter((w) => !w.deletedAt)).toHaveLength(1);
  });

  it('I-13 既存の散歩より古い GPX を取り込むと、古い順に再計算した結果と一致する', async () => {
    const older = alongFirstStreet({ t0: START });
    const newer = alongFirstStreet({ t0: START + DAY });
    const { e, db } = await setup();
    await withRoads(e);
    const { walkId: newerId } = await record(e, newer);
    const res = await e.importWalks([gpx(older, 'hash-old')], 'add');
    expect(res.recomputed).toBe(true);
    const olderId = res.result!.walkId;
    expect(res.result!.newSegmentIds).toEqual(['101:1-2', '101:2-3']);
    expect(res.result!.percentBefore).toBe(50);
    expect((await db.walks.get(newerId))!.newSegmentIds).toEqual([]);
    const firsts = (await progress(db)).filter((p) => p.walked).map((p) => p.firstWalkId);
    expect(firsts).toEqual([olderId, olderId]);

    // 始めから古い順に入れたものと同じ
    const ref = await setup();
    await withRoads(ref.e);
    await ref.e.importWalks([gpx(older, 'hash-old'), gpx(newer, 'hash-new')], 'add');
    expect(await shape(db)).toEqual(await shape(ref.db));
  });

  it('取り込んだ軌跡が通る未取得のタイルを返し、届いたら塗る', async () => {
    const { e, db } = await setup();
    await e.setHome(CENTER, 500);
    await e.addTiles(
      NEIGHBOR_TILES.filter((id) => id !== T1).map((id) => tileData(baseWorld(), id)),
    );
    const res = await e.importWalks([gpx(acrossBorder({ t0: START }), 'hash-b')], 'add');
    expect(res.missingTiles).toEqual([T1]);
    // 境目から 50m 以内の点は保留するので、道 201 の西の区間は半分ほどしか通っていない
    expect(res.result!.newSegmentIds).toEqual([]);
    const added = await e.addTiles([tileData(baseWorld(), T1)]);
    expect(added.recomputed).toBe(true);
    const walked = (await progress(db)).filter((p) => p.walked).map((p) => p.segmentId);
    expect(walked).toEqual(['201:11-13', '201:13-14']);
    const stats = await e.getStats();
    expect(stats.outside.walkedSegments).toBe(2);
  });

  it('しきい値を変えると塗り直す', async () => {
    const { e, db } = await setup();
    await withRoads(e);
    const half = alongFirstStreet({ t0: START }).filter((p) => p.lngLat[0] <= 0.0045);
    await record(e, half);
    expect((await progress(db)).filter((p) => p.walked)).toHaveLength(0);
    await e.updateSettings({ walkedThreshold: 0.5 });
    expect((await progress(db)).filter((p) => p.walked).map((p) => p.segmentId)).toEqual([
      '101:1-2',
    ]);
    expect(await codeOf(e.updateSettings({ home: CENTER } as never))).toBe('INVALID_INPUT');
  });
});

describe('タイルの届く順番', () => {
  it('I-18 タイルの順番やまとめ方によらず、塗りは同じ', async () => {
    const walks = [
      gpx(acrossBorder({ t0: START }), 'h1'),
      gpx(alongFirstStreet({ t0: START + DAY }), 'h2'),
    ];
    const ref = await setup();
    await withRoads(ref.e);
    await ref.e.importWalks(walks, 'add');
    await ref.e.recomputeAll();
    const expected = await shape(ref.db);

    const orders = [
      [[T1], NEIGHBOR_TILES],
      [[T0], [T1], NEIGHBOR_TILES.filter((t) => t !== T0)],
      [[...ALL_TILES].reverse()],
    ];
    for (const batches of orders) {
      const { e, db } = await setup();
      await e.setHome(CENTER, 500);
      await e.importWalks(walks, 'add');
      for (const batch of batches) await e.addTiles(batch.map((id) => tileData(baseWorld(), id)));
      expect(await shape(db)).toEqual(expected);
    }
  });
});

describe('最寄りの未踏', () => {
  it('塗った道の端から、まだ歩いていない近所の区間へ案内する', async () => {
    const { e } = await setup();
    await withRoads(e);
    await record(e, alongFirstStreet({ t0: START }));
    const route = await e.nearestUnwalked([0.0035, 0.0055]);
    expect(route!.targetSegmentId).toMatch(/^102:/);
    expect(route!.lengthM).toBeCloseTo(222, -1);
    await record(e, alongSecondStreet({ t0: START + DAY }));
    expect(await e.nearestUnwalked([0.0035, 0.0055])).toBeNull();
  });
  it('あと少しのマスの未踏が 500m 以内の遠回りで行けるなら、そちらへ案内する(F-10)', async () => {
    const { e } = await setup();
    await withRoads(e);
    // 道 101 の東半分だけを歩く。東のマスが「あと少し」になる
    await record(
      e,
      walkPoints(
        [
          [0.0055, 0.0055],
          [0.008, 0.0055],
        ],
        { t0: START },
      ),
    );
    const west: [number, number] = [0.0035, 0.0055];
    const route = (await e.nearestUnwalked(west))!;
    // 一番近い未踏は足元の 101:1-2 だが、あと少しのマスの 102 の区間を選ぶ
    expect(route.targetSegmentId).toMatch(/^102:/);
    expect(route.cell).toEqual({ id: expect.stringMatching(/^17\//), remaining: 1 });
    expect(route.lengthM).toBeGreaterThan(200);
  });
});
