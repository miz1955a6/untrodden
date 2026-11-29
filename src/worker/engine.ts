// engine: core を Worker 上で動かし、IndexedDB に書き込む唯一の場所(Worker メッセージ仕様書)
import type { LngLat } from '../core/geo/haversine';
import { haversineM } from '../core/geo/haversine';
import { createProjection } from '../core/geo/projection';
import { nearestUnwalked as searchRoute } from '../core/graph/route';
import type { MatchConfig } from '../core/match/config';
import { DEFAULT_MATCH_CONFIG, progressKey } from '../core/match/config';
import { createGeometricMatcher } from '../core/match/matcher';
import { buildSegmentIndex, toLocalSegment } from '../core/match/segmentIndex';
import type { Segment, SegmentProgress, Settings, Tile, TrackPoint, Walk } from '../core/model';
import { paintWalk } from '../core/coverage/paint';
import type { PaintResult } from '../core/coverage/paint';
import { walkPasses } from '../core/coverage/walkPasses';
import { walkSourceHash } from '../core/gpx/write';
import { classifyNeighborhood } from '../core/road/neighborhood';
import type { OverpassResponse, RoadSegment } from '../core/road/split';
import { splitWays } from '../core/road/split';
import {
  crossedMilestone,
  firstNamedStreets,
  isCounted,
  neighborhoodTotals,
  newSegmentsSince,
  outsideTotals,
  percentOf,
  startOfWeek,
} from '../core/stats/stats';
import {
  NEAR_CELL_DETOUR_M,
  cellOfSegment,
  cellStates,
  cellTotals,
  newlyConquered,
} from '../core/stats/cells';
import type { Bounds } from '../core/tiles/tiles';
import {
  expandBounds,
  NEIGHBORHOOD_MARGIN_M,
  parseTileId,
  tileCenter,
  tileId,
  tileOf,
  tilesForCircle,
  tilesForPoint,
} from '../core/tiles/tiles';
import type { RawPoint } from '../core/track/filter';
import type { SettingRow, UntroddenDB } from '../infra/db/db';
import { pointsOf, SCHEMA_VERSION } from '../infra/db/db';
import type {
  AddTilesResult,
  AppendResult,
  EngineApi,
  HomeSummary,
  ImportedWalk,
  ImportResult,
  OnProgress,
  OpenResult,
  PointIn,
  Route,
  SetHomeResult,
  SettingsPatch,
  Stats,
  TileData,
  TileId,
  WalkResult,
} from './engine.api';
import { ENGINE_API_VERSION, EngineError } from './engine.api';

export interface EngineOptions {
  now?: () => number;
  uuid?: () => string;
  /** テスト用: トランザクションの最後に呼ぶ。ここで投げると、その操作の書き込みは何も残らない */
  beforeCommit?: (op: string) => void;
}

/** 自宅は初回設定まで無く、progressKey は最初の open で決まる */
type EngineSettings = Omit<Settings, 'home' | 'progressKey'> & {
  home?: LngLat;
  progressKey?: string;
};

const DEFAULT_SETTINGS: EngineSettings = {
  radiusM: 1000,
  walkedThreshold: DEFAULT_MATCH_CONFIG.walkedThreshold,
  schemaVersion: SCHEMA_VERSION,
  roadsRevision: 0,
};

const RADII: readonly Settings['radiusM'][] = [500, 1000, 2000];

/** 当てはめの候補にする区間を、散歩の点の範囲からこれだけ広げて拾う(m) */
const CANDIDATE_MARGIN_M = 60;

interface SegEntry {
  seg: Segment;
  bbox: Bounds;
}

/** 記録中の散歩。painted はこの散歩を done の上に積み上げた結果のうち、変わった区間 */
interface Live {
  walk: Walk;
  points: TrackPoint[];
  seqs: Set<number>;
  painted: Map<string, SegmentProgress>;
  /** この散歩が初めて塗った区間(塗った順) */
  newly: string[];
  /** 最後に塗ったときの点の数 */
  paintedCount: number;
  held: boolean;
}

/** 点を続き番号ごとの線にする(seq の順) */
function trackOf(points: readonly TrackPoint[]): LngLat[][] {
  const parts = new Map<number, LngLat[]>();
  for (const p of [...points].sort((a, b) => a.seq - b.seq)) {
    const line = parts.get(p.part);
    const at: LngLat = [p.lngLat[0], p.lngLat[1]];
    if (line) line.push(at);
    else parts.set(p.part, [at]);
  }
  return [...parts.values()];
}

const invalid = (message: string) => new EngineError('INVALID_INPUT', message);

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isLngLat = (v: unknown): v is LngLat =>
  Array.isArray(v) &&
  v.length === 2 &&
  isNum(v[0]) &&
  isNum(v[1]) &&
  Math.abs(v[0]) <= 180 &&
  Math.abs(v[1]) <= 90;

function checkPoint(p: PointIn): void {
  if (!p || !Number.isInteger(p.seq) || !Number.isInteger(p.part) || !isNum(p.t)) {
    throw invalid('点の seq・part・t が不正です');
  }
  if (!isLngLat(p.lngLat)) throw invalid('点の座標が不正です');
  if (p.accuracyM !== undefined && !isNum(p.accuracyM)) throw invalid('点の精度が不正です');
}

function bboxOf(coords: readonly LngLat[]): Bounds {
  let south = Infinity;
  let west = Infinity;
  let north = -Infinity;
  let east = -Infinity;
  for (const [lng, lat] of coords) {
    south = Math.min(south, lat);
    north = Math.max(north, lat);
    west = Math.min(west, lng);
    east = Math.max(east, lng);
  }
  return { south, west, north, east };
}

const intersects = (a: Bounds, b: Bounds) =>
  a.west <= b.east && b.west <= a.east && a.south <= b.north && b.south <= a.north;

const sameCoords = (a: readonly LngLat[], b: readonly LngLat[]) =>
  a.length === b.length && a.every((c, i) => c[0] === b[i]![0] && c[1] === b[i]![1]);

/** 距離(続き番号ごとの合計)、途切れの時間、点の数 */
function walkMetrics(points: readonly TrackPoint[]) {
  let distanceM = 0;
  let gapMs = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (a.part === b.part) distanceM += haversineM(a.lngLat, b.lngLat);
    else gapMs += Math.max(0, b.t - a.t);
  }
  return { pointCount: points.length, distanceM, gapMs };
}

const bySeq = (a: TrackPoint, b: TrackPoint) => a.seq - b.seq;
const byStart = (a: Walk, b: Walk) => a.startedAt - b.startedAt || (a.id < b.id ? -1 : 1);

export class Engine implements EngineApi {
  private readonly now: () => number;
  private readonly uuid: () => string;

  private opened = false;
  private settings: EngineSettings = { ...DEFAULT_SETTINGS };
  private walks = new Map<string, Walk>();
  private tiles = new Map<string, Tile>();
  private segs = new Map<string, SegEntry>();
  private byWay = new Map<number, Set<string>>();
  /** 完了した散歩だけを古い順に積み上げた塗り。記録中の散歩が無ければ保存されている塗りと同じ */
  private done = new Map<string, SegmentProgress>();
  private live: Live | null = null;
  /** 完了した散歩ごとの掛かるタイル。必要になったときに点から作る */
  private walkTiles: Map<string, Set<string>> | null = null;

  /** 書き込みを伴う関数の待ち行列 */
  private queue: Promise<unknown> = Promise.resolve();
  /** 重い処理(addTiles・recomputeAll)の最中に来た点の保存と記録の開始の待ち行列 */
  private side: Promise<unknown> = Promise.resolve();
  private heavy = 0;

  constructor(
    private readonly db: UntroddenDB,
    private readonly opt: EngineOptions = {},
  ) {
    this.now = opt.now ?? (() => Date.now());
    this.uuid = opt.uuid ?? (() => crypto.randomUUID());
  }

  // ---- 共通 ----

  async hello(expectedVersion?: number): Promise<{ apiVersion: number }> {
    if (expectedVersion !== undefined && expectedVersion !== ENGINE_API_VERSION) {
      throw new EngineError(
        'VERSION_MISMATCH',
        `メインは版 ${expectedVersion}、Worker は版 ${ENGINE_API_VERSION} です`,
      );
    }
    return { apiVersion: ENGINE_API_VERSION };
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.queue.then(fn);
    this.queue = p.catch(() => undefined);
    return p;
  }

  private enqueueSide<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.side.then(fn);
    this.side = p.catch(() => undefined);
    return p;
  }

  private assertOpen(): void {
    if (!this.opened) throw invalid('open() を先に呼んでください');
  }

  /** 書き込みを伴う関数。重い処理の最中なら待たずに BUSY */
  private write<T>(fn: () => Promise<T>): Promise<T> {
    try {
      this.assertOpen();
      if (this.heavy > 0) throw new EngineError('BUSY', '重い処理の最中です');
    } catch (e) {
      return Promise.reject(e);
    }
    return this.enqueue(fn);
  }

  /** 重い処理。終わったら、その間に届いた点の塗りを追いつかせる */
  private async heavyWrite<T>(fn: () => Promise<T>): Promise<T> {
    this.assertOpen();
    this.heavy++;
    try {
      return await this.enqueue(async () => {
        const r = await fn();
        await this.catchUpLive();
        return r;
      });
    } finally {
      this.heavy--;
    }
  }

  /** 重い処理の最中でも受け付ける軽い書き込み(点の保存と記録の開始) */
  private light<T>(fn: () => Promise<T>): Promise<T> {
    try {
      this.assertOpen();
    } catch (e) {
      return Promise.reject(e);
    }
    return this.heavy > 0 ? this.enqueueSide(fn) : this.enqueue(fn);
  }

  /** 1 つのトランザクションで書く。失敗したらメモリを保存内容に戻して DB_FAILED */
  private async tx(op: string, fn: () => Promise<void>): Promise<void> {
    const d = this.db;
    try {
      await d.transaction(
        'rw',
        [d.walks, d.trackPoints, d.settings, d.tiles, d.segments, d.segmentProgress],
        async () => {
          await fn();
          this.opt.beforeCommit?.(op);
        },
      );
    } catch (e) {
      await this.load().catch(() => undefined);
      if (e instanceof EngineError) throw e;
      throw new EngineError('DB_FAILED', `${op}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private progressOf = (id: string): SegmentProgress | undefined =>
    this.live?.painted.get(id) ?? this.done.get(id);

  private allProgress(): SegmentProgress[] {
    const out = new Map(this.done);
    if (this.live) for (const [id, p] of this.live.painted) out.set(id, p);
    return [...out.values()];
  }

  private matchConfig(): MatchConfig {
    return { ...DEFAULT_MATCH_CONFIG, walkedThreshold: this.settings.walkedThreshold };
  }

  private currentKey(): string {
    return progressKey(this.settings.roadsRevision, this.settings.walkedThreshold);
  }

  private settingRows(): SettingRow[] {
    return Object.entries(this.settings)
      .filter(([, v]) => v !== undefined)
      .map(([key, value]) => ({ key: key as SettingRow['key'], value }));
  }

  // ---- 読み込みと起動時点検 ----

  /** 保存内容をメモリに読む。記録中の散歩があれば、完了した散歩の塗りをメモリで作り直す */
  private async load(): Promise<void> {
    const settings: EngineSettings = { ...DEFAULT_SETTINGS };
    for (const row of await this.db.settings.toArray()) {
      (settings as unknown as Record<string, unknown>)[row.key] = row.value;
    }
    this.settings = settings;
    this.walks = new Map((await this.db.walks.toArray()).map((w) => [w.id, w]));
    this.tiles = new Map((await this.db.tiles.toArray()).map((t) => [t.id, t]));
    this.segs = new Map();
    this.byWay = new Map();
    for (const seg of await this.db.segments.toArray()) this.putSegment(seg);
    this.done = new Map((await this.db.segmentProgress.toArray()).map((p) => [p.segmentId, p]));
    this.walkTiles = null;
    this.live = null;

    const rec = [...this.walks.values()].find((w) => w.status === 'recording' && !w.deletedAt);
    if (rec) {
      const points = await pointsOf(this.db, rec.id);
      this.live = {
        walk: rec,
        points,
        seqs: new Set(points.map((p) => p.seq)),
        painted: new Map(),
        newly: [],
        paintedCount: 0,
        held: false,
      };
      // 保存されている塗りには記録中の散歩の分が入っているので、完了した散歩だけで作り直す
      const r = await this.rebuildDone();
      this.done = r.done;
      this.walkTiles = r.walkTiles;
      const paint = this.paintLive();
      this.live.painted = paint.res.updated;
      this.live.newly = paint.res.newlyWalked;
      this.live.paintedCount = points.length;
      this.live.held = paint.held;
    }
  }

  private putSegment(seg: Segment): void {
    this.segs.set(seg.id, { seg, bbox: bboxOf(seg.coords) });
    const ids = this.byWay.get(seg.wayId);
    if (ids) ids.add(seg.id);
    else this.byWay.set(seg.wayId, new Set([seg.id]));
  }

  private dropSegment(id: string): void {
    const e = this.segs.get(id);
    if (!e) return;
    this.segs.delete(id);
    const ids = this.byWay.get(e.seg.wayId);
    ids?.delete(id);
    if (ids?.size === 0) this.byWay.delete(e.seg.wayId);
  }

  async open(): Promise<OpenResult> {
    return this.enqueue(async () => {
      try {
        await this.db.open();
      } catch (e) {
        throw new EngineError('DB_FAILED', e instanceof Error ? e.message : String(e));
      }
      const fixed: string[] = [];
      let needRecompute = false;

      const walks = await this.db.walks.toArray();
      const byId = new Map(walks.map((w) => [w.id, w]));
      const keys = await this.db.trackPoints.toCollection().primaryKeys();
      const counts = new Map<string, number>();
      const orphans: [string, number][] = [];
      for (const k of keys) {
        const w = byId.get(k[0]);
        if (!w || w.deletedAt) orphans.push(k);
        else counts.set(k[0], (counts.get(k[0]) ?? 0) + 1);
      }

      const walkPuts: Walk[] = [];
      const walkDeletes: string[] = [];
      if (orphans.length > 0) fixed.push(`持ち主のいない点を ${orphans.length} 件消しました`);

      // 記録中の散歩は 0 か 1 件。古いものは終了して保存する
      const recs = walks.filter((w) => w.status === 'recording' && !w.deletedAt).sort(byStart);
      for (const w of recs.slice(0, -1)) {
        const points = await pointsOf(this.db, w.id);
        if (points.length < 2) {
          walkDeletes.push(w.id);
          for (const p of points) orphans.push([w.id, p.seq]);
        } else {
          walkPuts.push({
            ...w,
            ...walkMetrics(points),
            status: 'done',
            endedAt: points[points.length - 1]!.t,
            updatedAt: this.now(),
          });
        }
        needRecompute = true;
        fixed.push('記録中のまま残った古い散歩を終了しました');
      }

      // 点の数と距離を点から数え直す
      for (const w of walks) {
        if (w.deletedAt || walkDeletes.includes(w.id) || walkPuts.some((p) => p.id === w.id)) {
          continue;
        }
        const n = counts.get(w.id) ?? 0;
        if (n !== w.pointCount) {
          const points = await pointsOf(this.db, w.id);
          walkPuts.push({ ...w, ...walkMetrics(points) });
          fixed.push('散歩の点の数を数え直しました');
          if (w.status === 'done') needRecompute = true;
        }
      }

      if (orphans.length > 0 || walkPuts.length > 0 || walkDeletes.length > 0) {
        await this.tx('open:fix', async () => {
          await this.db.trackPoints.bulkDelete(orphans);
          await this.db.walks.bulkDelete(walkDeletes);
          await this.db.walks.bulkPut(walkPuts);
        });
      }

      await this.load();

      // 塗りが軌跡・道路データと食い違っていないか
      if (!needRecompute && !this.progressConsistent()) {
        needRecompute = true;
        fixed.push('塗りが軌跡と食い違っていたので塗り直しました');
      }
      if (this.settings.progressKey !== this.currentKey()) {
        const fresh =
          this.settings.progressKey === undefined && this.walks.size === 0 && this.done.size === 0;
        if (!fresh) needRecompute = true;
        this.settings.progressKey = this.currentKey();
        await this.tx('open:settings', () => this.db.settings.bulkPut(this.settingRows()).then());
      }
      if (needRecompute) await this.recomputeEverything();
      this.opened = true;

      const rec = this.live;
      return {
        apiVersion: ENGINE_API_VERSION,
        home: this.homeSummary(),
        wantedTiles: this.wantedTiles(),
        recording: rec
          ? {
              walkId: rec.walk.id,
              lastSeq: rec.points.at(-1)?.seq ?? -1,
              lastPart: rec.points.at(-1)?.part ?? 0,
              startedAt: rec.walk.startedAt,
              distanceM: rec.walk.distanceM,
              track: trackOf(rec.points),
              newSegmentIds: [...rec.newly],
            }
          : null,
        fixed,
        recomputed: needRecompute,
      };
    });
  }

  /** 保存されている塗りの区間が存在し、完了した散歩の newSegmentIds と firstWalkId が合っているか */
  private progressConsistent(): boolean {
    const doneWalks = [...this.walks.values()].filter((w) => w.status === 'done' && !w.deletedAt);
    const firstOf = new Map<string, string>();
    for (const w of doneWalks) for (const id of w.newSegmentIds) firstOf.set(id, w.id);
    let walkedByDone = 0;
    for (const p of this.allProgress()) {
      if (!this.segs.has(p.segmentId)) return false;
      if (!p.walked) continue;
      const w = p.firstWalkId ? this.walks.get(p.firstWalkId) : undefined;
      if (!w || w.deletedAt) return false;
      if (w.status === 'done') {
        if (firstOf.get(p.segmentId) !== w.id) return false;
        walkedByDone++;
      }
    }
    return walkedByDone === firstOf.size;
  }

  private wantedTiles(): TileId[] {
    return [...this.tiles.values()]
      .filter((t) => t.status === 'wanted')
      .map((t) => t.id)
      .sort();
  }

  // ---- 塗り ----

  private ready(p: LngLat): boolean {
    return tilesForPoint(p).every((t) => this.tiles.get(tileId(t))?.status === 'ready');
  }

  /**
   * 1 回の散歩を before の上に積み上げる。周りのタイルが揃っていない点は当てはめを保留し、
   * 並びはそこで切る(塗り判定アルゴリズム仕様書「道路データが揃っていない点」)
   */
  private paintWalkPoints(
    walkId: string,
    points: readonly TrackPoint[],
    before: (id: string) => SegmentProgress | undefined,
  ): { res: PaintResult; held: boolean } {
    if (points.length === 0) return { res: { updated: new Map(), newlyWalked: [] }, held: false };
    const proj = createProjection(tileCenter(tileOf(points[0]!.lngLat)));
    const raw: RawPoint[] = [];
    const used: LngLat[] = [];
    let held = false;
    let part = 0;
    let prevPart: number | undefined;
    let broke = false;
    for (const p of points) {
      if (!this.ready(p.lngLat)) {
        held = true;
        broke = true;
        continue;
      }
      if (p.part !== prevPart || broke) part++;
      prevPart = p.part;
      broke = false;
      const xy = proj.toXY(p.lngLat);
      raw.push(
        p.accuracyM === undefined
          ? { ...xy, t: p.t, part }
          : { ...xy, t: p.t, part, accuracyM: p.accuracyM },
      );
      used.push(p.lngLat);
    }
    if (raw.length === 0) return { res: { updated: new Map(), newlyWalked: [] }, held };

    const area = expandBounds(bboxOf(used), CANDIDATE_MARGIN_M);
    const locals = [...this.segs.values()]
      .filter((e) => intersects(e.bbox, area))
      .map((e) => e.seg)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((s) => toLocalSegment(s.id, s.coords, proj));
    const index = buildSegmentIndex(locals);
    const cfg = this.matchConfig();
    const passes = walkPasses(raw, index, createGeometricMatcher(cfg), cfg);
    const res = paintWalk(before, (id) => index.get(id)?.lengthM, passes, { id: walkId }, cfg);
    return { res, held };
  }

  private paintLive() {
    const live = this.live!;
    return this.paintWalkPoints(live.walk.id, live.points, (id) => this.done.get(id));
  }

  /** 記録中の散歩の塗りを作り直してメモリに入れ、書き込む行を返す */
  private repaintLiveRows(): {
    puts: SegmentProgress[];
    deletes: string[];
    newlyWalked: string[];
  } {
    const live = this.live!;
    const { res, held } = this.paintLive();
    const puts = [...res.updated.values()];
    const deletes: string[] = [];
    for (const id of live.painted.keys()) {
      if (res.updated.has(id)) continue;
      const d = this.done.get(id);
      if (d) puts.push(d);
      else deletes.push(id);
    }
    const newlyWalked = res.newlyWalked.filter((id) => !live.newly.includes(id));
    live.painted = res.updated;
    live.newly = res.newlyWalked;
    live.paintedCount = live.points.length;
    live.held = held;
    return { puts, deletes, newlyWalked };
  }

  private async repaintLive(): Promise<string[]> {
    if (!this.live) return [];
    const rows = this.repaintLiveRows();
    await this.tx('repaintLive', async () => {
      await this.db.segmentProgress.bulkDelete(rows.deletes);
      await this.db.segmentProgress.bulkPut(rows.puts);
    });
    return rows.newlyWalked;
  }

  /** 重い処理の間に届いた点の分を塗る */
  private async catchUpLive(): Promise<string[]> {
    const out: string[] = [];
    for (let i = 0; i < 3 && this.live && this.live.paintedCount !== this.live.points.length; i++) {
      out.push(...(await this.repaintLive()));
    }
    return out;
  }

  private tilesOfPoints(points: readonly { lngLat: LngLat }[]): Set<string> {
    const out = new Set<string>();
    for (const p of points) for (const t of tilesForPoint(p.lngLat)) out.add(tileId(t));
    return out;
  }

  private doneWalks(): Walk[] {
    return [...this.walks.values()]
      .filter((w) => w.status === 'done' && !w.deletedAt)
      .sort(byStart);
  }

  /** 完了した散歩を古い順に積み上げ直す(メモリだけ) */
  private async rebuildDone(onProgress?: OnProgress) {
    const walks = this.doneWalks();
    const done = new Map<string, SegmentProgress>();
    const newIds = new Map<string, string[]>();
    const walkTiles = new Map<string, Set<string>>();
    for (let i = 0; i < walks.length; i++) {
      const w = walks[i]!;
      const points = await pointsOf(this.db, w.id);
      walkTiles.set(w.id, this.tilesOfPoints(points));
      const { res } = this.paintWalkPoints(w.id, points, (id) => done.get(id));
      for (const [id, p] of res.updated) done.set(id, p);
      newIds.set(w.id, res.newlyWalked);
      onProgress?.(i + 1, walks.length);
    }
    return { done, newIds, walkTiles };
  }

  /** 全体の塗り直し(F-06)。メモリで作り切ってから 1 つのトランザクションで書く */
  private async recomputeEverything(onProgress?: OnProgress): Promise<string[]> {
    const r = await this.rebuildDone(onProgress);
    this.done = r.done;
    this.walkTiles = r.walkTiles;
    let newlyWalked: string[] = [];
    if (this.live) {
      const prevNewly = this.live.newly;
      this.live.painted = new Map();
      this.repaintLiveRows();
      newlyWalked = this.live.newly.filter((id) => !prevNewly.includes(id));
    }
    const walkPuts: Walk[] = [];
    for (const [id, ids] of r.newIds) {
      const w = this.walks.get(id)!;
      if (w.newSegmentIds.length !== ids.length || w.newSegmentIds.some((x, i) => x !== ids[i])) {
        const nw = { ...w, newSegmentIds: ids };
        this.walks.set(id, nw);
        walkPuts.push(nw);
      }
    }
    this.settings.progressKey = this.currentKey();
    const rows = this.allProgress();
    await this.tx('recompute', async () => {
      await this.db.segmentProgress.clear();
      await this.db.segmentProgress.bulkPut(rows);
      await this.db.walks.bulkPut(walkPuts);
      await this.db.settings.bulkPut(this.settingRows());
    });
    return newlyWalked;
  }

  private async ensureWalkTiles(): Promise<Map<string, Set<string>>> {
    if (!this.walkTiles) {
      const m = new Map<string, Set<string>>();
      for (const w of this.doneWalks()) {
        m.set(w.id, this.tilesOfPoints(await pointsOf(this.db, w.id)));
      }
      this.walkTiles = m;
    }
    return this.walkTiles;
  }

  // ---- 近所と集計 ----

  private neighborhoodTileIds(): string[] {
    const home = this.settings.home;
    if (!home) return [];
    return tilesForCircle(home, this.settings.radiusM + NEIGHBORHOOD_MARGIN_M).map(tileId);
  }

  private neighborhoodReady(): boolean {
    const ids = this.neighborhoodTileIds();
    return ids.length > 0 && ids.every((id) => this.tiles.get(id)?.status === 'ready');
  }

  /** 近所の判定を全区間で求め直し、変わった区間を返す(メモリにも入れる) */
  private reclassify(): Segment[] {
    const segments = [...this.segs.values()].map((e) => e.seg);
    const home = this.settings.home;
    const flags = classifyNeighborhood(segments, home ?? [0, 0], home ? this.settings.radiusM : -1);
    const changed: Segment[] = [];
    for (const s of segments) {
      const f = flags.get(s.id)!;
      if (f.inRange !== s.inRange || f.excluded !== s.excluded) {
        const ns = { ...s, inRange: f.inRange, excluded: f.excluded };
        this.segs.set(s.id, { seg: ns, bbox: this.segs.get(s.id)!.bbox });
        changed.push(ns);
      }
    }
    return changed;
  }

  private segments(): Segment[] {
    return [...this.segs.values()].map((e) => e.seg);
  }

  private homeSummary(): HomeSummary | null {
    const home = this.settings.home;
    if (!home) return null;
    const ids = this.neighborhoodTileIds();
    const t = neighborhoodTotals(this.segments(), this.progressOf);
    return {
      home,
      radiusM: this.settings.radiusM,
      tilesReady: ids.filter((id) => this.tiles.get(id)?.status === 'ready').length,
      tilesTotal: ids.length,
      segmentCount: t.segmentCount,
      totalLengthM: t.totalLengthM,
    };
  }

  /** 踏破率。自宅が未設定か近所のタイルが揃っていなければ null */
  private percentNow(excludeWalkId?: string): number | null {
    if (!this.settings.home || !this.neighborhoodReady()) return null;
    return percentOf(neighborhoodTotals(this.segments(), this.progressOf, excludeWalkId));
  }

  private walkResult(walkId: string, percentBefore: number | null): WalkResult {
    const w = this.walks.get(walkId)!;
    const percentAfter = this.percentNow();
    const milestone =
      percentBefore !== null && percentAfter !== null
        ? crossedMilestone(percentBefore, percentAfter)
        : undefined;
    return {
      walkId,
      newSegmentIds: [...w.newSegmentIds],
      percentBefore,
      percentAfter,
      firstNamedStreets: firstNamedStreets(
        w.newSegmentIds,
        this.segments(),
        this.progressOf,
        walkId,
      ),
      ...(milestone !== undefined ? { milestone } : {}),
      newCells:
        this.settings.home && this.neighborhoodReady()
          ? newlyConquered(this.segments(), this.progressOf, walkId)
          : [],
    };
  }

  /** 点の周りで、まだ取っていないタイル(新しいものは取得待ちの行を作る) */
  private missingTilesFor(points: readonly { lngLat: LngLat }[]): {
    missing: TileId[];
    newRows: Tile[];
  } {
    const missing = [...this.tilesOfPoints(points)]
      .filter((id) => this.tiles.get(id)?.status !== 'ready')
      .sort();
    const newRows: Tile[] = [];
    for (const id of missing) {
      if (!this.tiles.has(id)) {
        const row: Tile = { id, status: 'wanted', segmentCount: 0 };
        this.tiles.set(id, row);
        newRows.push(row);
      }
    }
    return { missing, newRows };
  }

  // ---- 道路データ ----

  setHome(home: LngLat, radiusM: Settings['radiusM']): Promise<SetHomeResult> {
    if (!isLngLat(home)) return Promise.reject(invalid('自宅の座標が不正です'));
    if (!RADII.includes(radiusM)) return Promise.reject(invalid('半径は 500・1000・2000m です'));
    return this.write(async () => {
      this.settings.home = [home[0], home[1]];
      this.settings.radiusM = radiusM;
      const newRows: Tile[] = [];
      for (const id of this.neighborhoodTileIds()) {
        if (!this.tiles.has(id)) {
          const row: Tile = { id, status: 'wanted', segmentCount: 0 };
          this.tiles.set(id, row);
          newRows.push(row);
        }
      }
      const changed = this.reclassify();
      await this.tx('setHome', async () => {
        await this.db.settings.bulkPut(this.settingRows());
        await this.db.tiles.bulkPut(newRows);
        await this.db.segments.bulkPut(changed);
      });
      return {
        summary: this.homeSummary()!,
        neededTiles: this.neighborhoodTileIds()
          .filter((id) => this.tiles.get(id)?.status !== 'ready')
          .sort(),
      };
    });
  }

  addTiles(tiles: TileData[], onProgress?: OnProgress): Promise<AddTilesResult> {
    const parsed: { tileId: string; res: OverpassResponse }[] = [];
    try {
      if (!Array.isArray(tiles)) throw invalid('tiles は配列です');
      for (const t of tiles) {
        const xy = parseTileId(t.tileId);
        if (tileId(xy) !== t.tileId) throw invalid(`タイル ID が不正です: ${t.tileId}`);
        const text = new TextDecoder().decode(t.osm);
        const res = JSON.parse(text) as OverpassResponse;
        if (!res || !Array.isArray(res.elements)) throw invalid('Overpass の応答の形が違います');
        parsed.push({ tileId: t.tileId, res });
      }
    } catch (e) {
      return Promise.reject(e instanceof EngineError ? e : invalid(String(e)));
    }

    return this.heavyWrite(async () => {
      const segPuts = new Map<string, Segment>();
      const segDeletes = new Set<string>();
      const tileRows: Tile[] = [];
      const newlyReady: string[] = [];
      let roadsChanged = false;

      for (let i = 0; i < parsed.length; i++) {
        const { tileId: id, res } = parsed[i]!;
        const { segments, wayIds } = splitWays(res);
        const byWay = new Map<number, RoadSegment[]>();
        for (const s of segments) {
          const list = byWay.get(s.wayId);
          if (list) list.push(s);
          else byWay.set(s.wayId, [s]);
        }
        // 同じ道をもう一度受け取ったら、その道の区間をまとめて置き換える
        for (const wayId of wayIds) {
          const fresh = byWay.get(wayId) ?? [];
          const old = this.byWay.get(wayId);
          if (old && old.size > 0) {
            const freshIds = new Set(fresh.map((s) => s.id));
            for (const oldId of [...old]) {
              if (!freshIds.has(oldId)) {
                roadsChanged = true;
                this.dropSegment(oldId);
                segPuts.delete(oldId);
                segDeletes.add(oldId);
              }
            }
          }
          for (const s of fresh) {
            const prev = this.segs.get(s.id)?.seg;
            if (prev && !sameCoords(prev.coords, s.coords)) roadsChanged = true;
            if (
              prev &&
              sameCoords(prev.coords, s.coords) &&
              prev.name === s.name &&
              prev.highway === s.highway
            ) {
              continue;
            }
            const seg: Segment = {
              ...s,
              inRange: prev?.inRange ?? false,
              excluded: prev?.excluded ?? false,
            };
            this.putSegment(seg);
            segPuts.set(seg.id, seg);
            segDeletes.delete(seg.id);
          }
        }
        if (this.tiles.get(id)?.status !== 'ready') newlyReady.push(id);
        const row: Tile = {
          id,
          status: 'ready',
          fetchedAt: this.now(),
          segmentCount: segments.length,
        };
        this.tiles.set(id, row);
        tileRows.push(row);
        onProgress?.(i + 1, parsed.length);
      }

      for (const s of this.reclassify()) segPuts.set(s.id, s);
      if (roadsChanged) this.settings.roadsRevision++;

      await this.tx('addTiles', async () => {
        await this.db.segments.bulkDelete([...segDeletes]);
        await this.db.segments.bulkPut([...segPuts.values()]);
        await this.db.tiles.bulkPut(tileRows);
        await this.db.settings.bulkPut(this.settingRows());
      });

      // 完了した散歩に掛かる新しいタイルか、区間が変わったら全体を、記録中の散歩だけなら、その散歩を塗り直す
      const walkTiles = newlyReady.length > 0 ? await this.ensureWalkTiles() : new Map();
      const touchesDone = [...walkTiles.values()].some((set: Set<string>) =>
        newlyReady.some((id) => set.has(id)),
      );
      let recomputed = false;
      let newlyWalked: string[] = [];
      if (roadsChanged || touchesDone) {
        newlyWalked = await this.recomputeEverything();
        recomputed = true;
      } else if (this.live && newlyReady.length > 0) {
        const liveTiles = this.tilesOfPoints(this.live.points);
        if (newlyReady.some((id) => liveTiles.has(id))) newlyWalked = await this.repaintLive();
      }
      newlyWalked.push(...(await this.catchUpLive()));
      return { added: parsed.map((p) => p.tileId), recomputed, newlyWalked };
    });
  }

  // ---- 記録 ----

  startWalk(startedAt: number): Promise<{ walkId: string }> {
    if (!isNum(startedAt)) return Promise.reject(invalid('startedAt が不正です'));
    return this.light(async () => {
      const recording = [...this.walks.values()].some(
        (w) => w.status === 'recording' && !w.deletedAt,
      );
      if (this.live || recording) throw invalid('記録中の散歩があります');
      const walk: Walk = {
        id: this.uuid(),
        source: 'live',
        status: 'recording',
        startedAt,
        distanceM: 0,
        gapMs: 0,
        pointCount: 0,
        newSegmentIds: [],
        updatedAt: this.now(),
      };
      this.walks.set(walk.id, walk);
      this.live = {
        walk,
        points: [],
        seqs: new Set(),
        painted: new Map(),
        newly: [],
        paintedCount: 0,
        held: false,
      };
      await this.tx('startWalk', () => this.db.walks.put(walk).then());
      return { walkId: walk.id };
    });
  }

  appendPoints(walkId: string, points: PointIn[]): Promise<AppendResult> {
    try {
      if (!Array.isArray(points)) throw invalid('points は配列です');
      points.forEach(checkPoint);
    } catch (e) {
      return Promise.reject(e);
    }
    const paintNow = this.heavy === 0;
    return this.light(async () => {
      const live = this.live;
      if (!live || live.walk.id !== walkId) throw invalid('記録中の散歩ではありません');
      // 同じ seq の点は無視する(再送しても安全)
      const fresh = new Map<number, TrackPoint>();
      for (const p of points) {
        if (live.seqs.has(p.seq) || fresh.has(p.seq)) continue;
        const row: TrackPoint = {
          walkId,
          seq: p.seq,
          part: p.part,
          t: p.t,
          lngLat: [p.lngLat[0], p.lngLat[1]],
        };
        if (p.accuracyM !== undefined) row.accuracyM = p.accuracyM;
        fresh.set(p.seq, row);
      }
      const rows = [...fresh.values()];
      const { missing, newRows } = this.missingTilesFor(rows);
      live.points = [...live.points, ...rows].sort(bySeq);
      for (const r of rows) live.seqs.add(r.seq);
      live.walk = { ...live.walk, ...walkMetrics(live.points), updatedAt: this.now() };
      this.walks.set(walkId, live.walk);

      let paint: ReturnType<Engine['repaintLiveRows']> | null = null;
      if (paintNow && this.heavy === 0 && live.paintedCount !== live.points.length) {
        paint = this.repaintLiveRows();
      }
      const walk = live.walk;
      // 重い処理の最中に保存だけした点は、後で engine が塗りを追いつかせる
      const painted = paint ? !live.held : live.paintedCount === live.points.length && !live.held;
      await this.tx('appendPoints', async () => {
        await this.db.trackPoints.bulkPut(rows);
        await this.db.walks.put(walk);
        await this.db.tiles.bulkPut(newRows);
        if (paint) {
          await this.db.segmentProgress.bulkDelete(paint.deletes);
          await this.db.segmentProgress.bulkPut(paint.puts);
        }
      });
      return { newlyWalked: paint?.newlyWalked ?? [], painted, missingTiles: missing };
    });
  }

  finishWalk(walkId: string): Promise<WalkResult | null> {
    return this.write(async () => {
      const live = this.live;
      if (!live || live.walk.id !== walkId) throw invalid('記録中の散歩ではありません');

      if (live.points.length < 2) {
        // 跡を残さない: 塗りを戻し、散歩と点を消す
        const restore: SegmentProgress[] = [];
        const deletes: string[] = [];
        for (const id of live.painted.keys()) {
          const d = this.done.get(id);
          if (d) restore.push(d);
          else deletes.push(id);
        }
        const keys = live.points.map((p): [string, number] => [walkId, p.seq]);
        this.live = null;
        this.walks.delete(walkId);
        await this.tx('finishWalk:discard', async () => {
          await this.db.segmentProgress.bulkDelete(deletes);
          await this.db.segmentProgress.bulkPut(restore);
          await this.db.trackPoints.bulkDelete(keys);
          await this.db.walks.delete(walkId);
        });
        return null;
      }

      const rows = this.repaintLiveRows();
      const walk: Walk = {
        ...live.walk,
        ...walkMetrics(live.points),
        status: 'done',
        endedAt: live.points[live.points.length - 1]!.t,
        newSegmentIds: [...live.newly],
        updatedAt: this.now(),
      };
      this.walks.set(walkId, walk);
      const percentBefore = this.percentNow(walkId);
      const result = this.walkResult(walkId, percentBefore);
      for (const [id, p] of live.painted) this.done.set(id, p);
      this.walkTiles?.set(walkId, this.tilesOfPoints(live.points));
      this.live = null;
      await this.tx('finishWalk', async () => {
        await this.db.segmentProgress.bulkDelete(rows.deletes);
        await this.db.segmentProgress.bulkPut(rows.puts);
        await this.db.walks.put(walk);
      });
      return result;
    });
  }

  // ---- 履歴・読み込み・設定 ----

  importWalks(
    items: ImportedWalk[],
    mode: 'add' | 'replace',
    settings?: Partial<Settings>,
  ): Promise<ImportResult> {
    try {
      if (!Array.isArray(items)) throw invalid('items は配列です');
      if (mode !== 'add' && mode !== 'replace') throw invalid('mode は add か replace です');
      for (const it of items) {
        if (!it || !isNum(it.startedAt) || !Array.isArray(it.points)) {
          throw invalid('読み込む散歩の形が違います');
        }
        if (it.source !== 'live' && it.source !== 'gpx') throw invalid('source が不正です');
        it.points.forEach(checkPoint);
      }
    } catch (e) {
      return Promise.reject(e);
    }
    return this.write(async () => {
      const percentBefore = this.percentNow();
      const latestDone = Math.max(-Infinity, ...this.doneWalks().map((w) => w.startedAt));
      let needFull = this.live !== null;
      let skipped = 0;
      const walkPuts: Walk[] = [];
      const pointPuts: TrackPoint[] = [];
      const pointDeleteWalks: string[] = [];
      const addedIds: string[] = [];
      let settingsChanged = false;

      if (mode === 'replace') {
        needFull = true;
        this.walks = new Map();
        this.live = null;
        if (settings) {
          const keep = {
            schemaVersion: this.settings.schemaVersion,
            roadsRevision: this.settings.roadsRevision,
          };
          const next = { ...this.settings };
          if (settings.home !== undefined && isLngLat(settings.home)) next.home = settings.home;
          if (settings.radiusM !== undefined && RADII.includes(settings.radiusM)) {
            next.radiusM = settings.radiusM;
          }
          if (isNum(settings.walkedThreshold)) next.walkedThreshold = settings.walkedThreshold;
          if (isNum(settings.lastExportedAt)) next.lastExportedAt = settings.lastExportedAt;
          this.settings = { ...next, ...keep };
          settingsChanged = true;
        }
      }

      // 取り込み済みの指紋。GPX の指紋と、書き出した GPX を取り込み直したときに使う散歩の UUID
      const hashes = new Set<string>();
      for (const w of this.walks.values()) {
        if (w.deletedAt) continue;
        if (w.sourceHash) hashes.add(w.sourceHash);
        hashes.add(walkSourceHash(w.id));
      }
      for (const it of items) {
        const existing = it.id ? this.walks.get(it.id) : undefined;
        if (existing) {
          // 同じ UUID は updatedAt が新しい方を残す(削除の印も同じ扱い)
          if ((it.updatedAt ?? 0) <= existing.updatedAt) {
            skipped++;
            continue;
          }
          pointDeleteWalks.push(existing.id);
          if (this.live?.walk.id === existing.id) this.live = null;
          needFull = true;
        } else if (it.sourceHash && hashes.has(it.sourceHash)) {
          skipped++;
          continue;
        }
        const id = it.id ?? this.uuid();
        const pts: TrackPoint[] = it.deletedAt
          ? []
          : [...new Map(it.points.map((p) => [p.seq, p])).values()]
              .map((p) => {
                const row: TrackPoint = {
                  walkId: id,
                  seq: p.seq,
                  part: p.part,
                  t: p.t,
                  lngLat: [p.lngLat[0], p.lngLat[1]],
                };
                if (p.accuracyM !== undefined) row.accuracyM = p.accuracyM;
                return row;
              })
              .sort(bySeq);
        const m = walkMetrics(pts);
        const walk: Walk = {
          id,
          source: it.source,
          status: 'done',
          startedAt: it.startedAt,
          endedAt: it.endedAt ?? pts.at(-1)?.t ?? it.startedAt,
          distanceM: m.distanceM,
          gapMs: it.gapMs ?? m.gapMs,
          pointCount: m.pointCount,
          newSegmentIds: [],
          updatedAt: it.updatedAt ?? this.now(),
          ...(it.gpxName !== undefined ? { gpxName: it.gpxName } : {}),
          ...(it.sourceHash !== undefined ? { sourceHash: it.sourceHash } : {}),
          ...(it.deletedAt !== undefined ? { deletedAt: it.deletedAt } : {}),
        };
        this.walks.set(id, walk);
        walkPuts.push(walk);
        pointPuts.push(...pts);
        if (!walk.deletedAt) {
          if (walk.sourceHash) hashes.add(walk.sourceHash);
          hashes.add(walkSourceHash(walk.id));
        }
        if (!walk.deletedAt) {
          addedIds.push(id);
          if (walk.startedAt <= latestDone) needFull = true;
        }
      }

      const { missing, newRows } = this.missingTilesFor(pointPuts);
      let segChanged: Segment[] = [];
      if (settingsChanged) {
        for (const id of this.neighborhoodTileIds()) {
          if (!this.tiles.has(id)) {
            const row: Tile = { id, status: 'wanted', segmentCount: 0 };
            this.tiles.set(id, row);
            newRows.push(row);
            missing.push(id);
          }
        }
        segChanged = this.reclassify();
      }

      // 既存のどれよりも新しい散歩だけなら、古い順に塗り足す
      const progressPuts = new Map<string, SegmentProgress>();
      if (!needFull) {
        const fresh = addedIds.map((id) => this.walks.get(id)!).sort(byStart);
        for (const w of fresh) {
          const pts = pointPuts.filter((p) => p.walkId === w.id);
          const { res } = this.paintWalkPoints(w.id, pts, (id) => this.done.get(id));
          for (const [sid, p] of res.updated) {
            this.done.set(sid, p);
            progressPuts.set(sid, p);
          }
          const nw = { ...w, newSegmentIds: res.newlyWalked };
          this.walks.set(w.id, nw);
          walkPuts[walkPuts.findIndex((x) => x.id === w.id)] = nw;
          this.walkTiles?.set(w.id, this.tilesOfPoints(pts));
        }
      }

      await this.tx('importWalks', async () => {
        if (mode === 'replace') {
          await this.db.walks.clear();
          await this.db.trackPoints.clear();
        }
        for (const wid of pointDeleteWalks) {
          await this.db.trackPoints.where('walkId').equals(wid).delete();
        }
        await this.db.walks.bulkPut(walkPuts);
        await this.db.trackPoints.bulkPut(pointPuts);
        await this.db.tiles.bulkPut(newRows);
        await this.db.segmentProgress.bulkPut([...progressPuts.values()]);
        await this.db.segments.bulkPut(segChanged);
        if (settingsChanged) await this.db.settings.bulkPut(this.settingRows());
      });
      if (needFull) await this.recomputeEverything();

      const result: ImportResult = {
        added: addedIds.length,
        missingTiles: [...new Set(missing)].sort(),
        skipped,
        recomputed: needFull,
      };
      if (addedIds.length === 1) result.result = this.walkResult(addedIds[0]!, percentBefore);
      return result;
    });
  }

  deleteWalk(walkId: string): Promise<void> {
    return this.write(async () => {
      const w = this.walks.get(walkId);
      if (!w || w.deletedAt) throw invalid('その散歩はありません');
      const now = this.now();
      const marked: Walk = {
        ...w,
        deletedAt: now,
        updatedAt: now,
        pointCount: 0,
        newSegmentIds: [],
      };
      this.walks.set(walkId, marked);
      if (this.live?.walk.id === walkId) this.live = null;
      await this.tx('deleteWalk', async () => {
        await this.db.walks.put(marked);
        await this.db.trackPoints.where('walkId').equals(walkId).delete();
      });
      await this.recomputeEverything();
    });
  }

  updateSettings(patch: SettingsPatch): Promise<void> {
    try {
      const allowed = ['walkedThreshold', 'lastExportedAt'];
      for (const k of Object.keys(patch ?? {})) {
        if (!allowed.includes(k)) throw invalid(`updateSettings では ${k} を変えられません`);
      }
      const t = patch.walkedThreshold;
      if (t !== undefined && (!isNum(t) || t <= 0 || t > 1))
        throw invalid('しきい値は 0 より大きく 1 以下です');
      if (patch.lastExportedAt !== undefined && !isNum(patch.lastExportedAt)) {
        throw invalid('lastExportedAt が不正です');
      }
    } catch (e) {
      return Promise.reject(e);
    }
    return this.write(async () => {
      const thresholdChanged =
        patch.walkedThreshold !== undefined &&
        patch.walkedThreshold !== this.settings.walkedThreshold;
      this.settings = { ...this.settings, ...patch };
      await this.tx('updateSettings', () => this.db.settings.bulkPut(this.settingRows()).then());
      if (thresholdChanged) await this.recomputeEverything();
    });
  }

  recomputeAll(onProgress?: OnProgress): Promise<void> {
    return this.heavyWrite(async () => {
      await this.recomputeEverything(onProgress);
    });
  }

  // ---- 読むだけ ----

  async getStats(): Promise<Stats> {
    this.assertOpen();
    if (!this.settings.home) throw new EngineError('NO_HOME', '自宅が未設定です');
    const segments = this.segments();
    const t = neighborhoodTotals(segments, this.progressOf);
    return {
      percent: this.neighborhoodReady() ? percentOf(t) : null,
      walkedLengthM: t.walkedLengthM,
      totalLengthM: t.totalLengthM,
      outside: outsideTotals(segments, this.progressOf),
      newSegmentsThisWeek: newSegmentsSince(this.allProgress(), startOfWeek(this.now())),
      cells: this.neighborhoodReady()
        ? cellTotals(cellStates(this.segments(), this.progressOf))
        : null,
    };
  }

  async nearestUnwalked(from: LngLat): Promise<Route | null> {
    this.assertOpen();
    if (!isLngLat(from)) throw invalid('現在地の座標が不正です');
    if (!this.ready(from))
      throw new EngineError('NO_ROADS', 'この辺りの道路データがまだありません');
    const area = expandBounds(
      { south: from[1], north: from[1], west: from[0], east: from[0] },
      2500,
    );
    const near = [...this.segs.values()].filter((e) => intersects(e.bbox, area)).map((e) => e.seg);
    const unwalked = (id: string) => {
      const s = this.segs.get(id)?.seg;
      return !!s && isCounted(s) && !this.progressOf(id)?.walked;
    };
    const r = searchRoute(near, from, unwalked);
    if (r.status === 'no-roads') throw new EngineError('NO_ROADS', 'この辺りに道がありません');
    if (r.status !== 'found') return null;
    return this.preferNearCell(near, from, r.route, unwalked);
  }

  /**
   * 「あと少し」のマス(F-10)の未踏が、最寄りの未踏より 500m 以内の遠回りで行けるなら、そちらへ案内する。
   * 近所のタイルが揃うまではマスを数えないので、最寄りの未踏のまま
   */
  private preferNearCell(
    near: Segment[],
    from: LngLat,
    nearest: Route,
    unwalked: (id: string) => boolean,
  ): Route {
    if (!this.settings.home || !this.neighborhoodReady()) return nearest;
    const nearCells = new Map(
      [...cellStates(this.segments(), this.progressOf).values()]
        .filter((c) => c.near)
        .map((c) => [c.id, c]),
    );
    if (nearCells.size === 0) return nearest;
    const cellCache = new Map<string, string>();
    const cellOf = (id: string) => {
      let c = cellCache.get(id);
      if (c === undefined) {
        c = cellOfSegment(this.segs.get(id)!.seg);
        cellCache.set(id, c);
      }
      return c;
    };
    const withCell = (route: Route): Route => {
      const c = nearCells.get(cellOf(route.targetSegmentId));
      return c ? { ...route, cell: { id: c.id, remaining: c.total - c.walked } } : route;
    };
    if (nearCells.has(cellOf(nearest.targetSegmentId))) return withCell(nearest);
    const r = searchRoute(near, from, (id) => unwalked(id) && nearCells.has(cellOf(id)), {
      maxRouteM: nearest.lengthM + NEAR_CELL_DETOUR_M,
    });
    return r.status === 'found' ? withCell(r.route) : nearest;
  }
}
