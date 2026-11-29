// 画面の状態と、起動・初回設定・記録・結果の手順(画面設計書「画面一覧と遷移」)。
// 画面(ui)はこの store を読み、操作はここの関数を呼ぶだけにする
import { createStore } from 'zustand/vanilla';
import type { StoreApi } from 'zustand/vanilla';
import type { LngLat } from '../core/geo/haversine';
import { haversineM } from '../core/geo/haversine';
import type { Settings } from '../core/model';
import { tileId, tilesForCircle } from '../core/tiles/tiles';
import type { Fix, LocationSource } from '../infra/location/types';
import type { StoragePort } from '../infra/storage';
import type { WakeLockPort } from '../infra/wakeLock';
import type {
  HomeSummary,
  ImportedWalk,
  ImportResult,
  OpenResult,
  Route,
  Stats,
  TileId,
  WalkResult,
} from '../worker/engine.api';
import { ENGINE_API_VERSION, EngineError } from '../worker/engine.api';
import type { EngineClient } from './engineClient';
import type { RecState } from './recording/reducer';
import { initialState } from './recording/reducer';
import type { RecorderNotice } from './recording/recorder';
import { Recorder } from './recording/recorder';
import type { QuotaStore, RoadFetchEvent } from './roads/roadFetcher';
import { RoadFetcher } from './roads/roadFetcher';

export type {
  HomeSummary,
  Stats,
  WalkResult,
  RecState,
  Fix,
  LngLat,
  ImportedWalk,
  ImportResult,
  Route,
};

/** F-08 最寄りの未踏への案内。from は経路を求めたときの現在地 */
export interface Guide {
  from: LngLat;
  route: Route;
}

export type Phase = 'booting' | 'error' | 'setup' | 'home' | 'recording' | 'result';

export interface RoadsProgress {
  /** この起動で取りに行ったタイルの数 */
  requested: number;
  done: number;
  failed: number;
  /** 1 日の上限で翌日に回した数 */
  deferred: number;
  busy: boolean;
}

/** 記録中の画面に出す値(S-02 の記録バーと地図) */
/** 記録中のまま残った散歩(D-01)。「続ける」で記録バーと地図の線を引き継ぐ */
export type Orphan = NonNullable<OpenResult['recording']>;

export interface RecordingView {
  startedAt: number;
  distanceM: number;
  /** 今日の軌跡(続き番号ごと) */
  track: LngLat[][];
  /** 今日初めて塗った区間 */
  newSegmentIds: string[];
  lastFix: Fix | null;
  wakeLockFailed: boolean;
  roadsPending: boolean;
}

export interface SessionState {
  phase: Phase;
  error: string | null;
  home: HomeSummary | null;
  stats: Stats | null;
  roads: RoadsProgress;
  /** 区間が増えたり変わったりしたら増える(地図が区間を読み直す) */
  roadsVersion: number;
  /** 塗りが変わったら増える(地図が塗りを読み直す) */
  progressVersion: number;
  rec: RecState;
  recording: RecordingView | null;
  /** 記録中のまま残った散歩(D-01) */
  orphan: Orphan | null;
  result: WalkResult | null;
  /** 結果を出した時点で、この散歩の辺りの道路データがまだ届いていない(届いたら塗る) */
  resultRoadsPending: boolean;
  /** 塗り直しの進捗(読み込みと「塗りをすべて計算し直す」)。していなければ null */
  recompute: { done: number; total: number } | null;
  /** 結果の演出で、まだ塗っていないように見せる区間(順に減らして塗っていく) */
  hold: string[] | null;
  /** 履歴の詳細で強調する区間(その散歩で新しく塗った区間) */
  highlight: string[] | null;
  /** 最寄りの未踏への経路(F-08)。着くか、消すか、散歩を終えるまで出す */
  guide: Guide | null;
  /** T-01。id が変わるたびに 2 秒出す */
  toast: { id: number; text: string } | null;
}

export interface SessionDeps {
  engine: EngineClient;
  location: LocationSource;
  wakeLock: WakeLockPort;
  fetchTile: (tileId: TileId) => Promise<ArrayBuffer>;
  /** 現在地を 1 回取る(初回設定) */
  locate: () => Promise<Fix>;
  quota?: QuotaStore;
  storage?: StoragePort;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  every?: (ms: number, fn: () => void) => () => void;
}

const emptyRoads = (): RoadsProgress => ({
  requested: 0,
  done: 0,
  failed: 0,
  deferred: 0,
  busy: false,
});

export function initialSession(): SessionState {
  return {
    phase: 'booting',
    error: null,
    home: null,
    stats: null,
    roads: emptyRoads(),
    roadsVersion: 0,
    progressVersion: 0,
    rec: initialState,
    recording: null,
    orphan: null,
    result: null,
    resultRoadsPending: false,
    recompute: null,
    hold: null,
    highlight: null,
    guide: null,
    toast: null,
  };
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class Session {
  readonly store: StoreApi<SessionState> = createStore<SessionState>(() => initialSession());
  private readonly now: () => number;
  private readonly roads: RoadFetcher;
  private readonly recorder: Recorder;
  /** 失敗して取得待ちに残ったタイル。通信が戻ったら取り直す */
  private readonly failedTiles = new Set<TileId>();
  private toastId = 0;
  private lastSeq = -1;
  /** 軌跡の最後の点の続き番号 */
  private lastPart: number | null = null;

  constructor(private readonly deps: SessionDeps) {
    this.now = deps.now ?? (() => Date.now());
    this.roads = new RoadFetcher({
      addTiles: (tiles) => deps.engine.addTiles(tiles),
      fetchTile: deps.fetchTile,
      now: this.now,
      ...(deps.sleep ? { sleep: deps.sleep } : {}),
      ...(deps.quota ? { quota: deps.quota } : {}),
      onEvent: (e) => this.onRoadEvent(e),
    });
    // 受け取った位置は現在地の表示にも使う
    const location: LocationSource = {
      start: (onFix, onError) =>
        deps.location.start((fix) => {
          this.patchRecording({ lastFix: fix });
          onFix(fix);
        }, onError),
      stop: () => deps.location.stop(),
    };
    this.recorder = new Recorder({
      engine: deps.engine,
      location,
      wakeLock: deps.wakeLock,
      roads: { request: (ids) => this.requestTiles(ids) },
      now: this.now,
      ...(deps.every ? { every: deps.every } : {}),
      onChange: (rec) => this.onRecChange(rec),
      onNotice: (n) => this.onNotice(n),
    });
  }

  get state(): SessionState {
    return this.store.getState();
  }

  private set(patch: Partial<SessionState>): void {
    this.store.setState(patch);
  }

  private patchRecording(patch: Partial<RecordingView>): void {
    const r = this.state.recording;
    if (r) this.set({ recording: { ...r, ...patch } });
  }

  toast(text: string): void {
    this.set({ toast: { id: ++this.toastId, text } });
  }

  private bump(key: 'roadsVersion' | 'progressVersion'): void {
    this.set({ [key]: this.state[key] + 1 } as Partial<SessionState>);
  }

  async refreshStats(): Promise<void> {
    try {
      this.set({ stats: await this.deps.engine.getStats() });
    } catch {
      this.set({ stats: null });
    }
  }

  // ---- 起動 ----

  async boot(): Promise<void> {
    try {
      await this.deps.engine.hello(ENGINE_API_VERSION);
      const o = await this.deps.engine.open();
      this.set({ home: o.home, phase: o.home ? 'home' : 'setup' });
      if (o.recording) {
        const { walkId, lastSeq, lastPart } = o.recording;
        this.recorder.foundOrphan({ walkId, lastSeq, lastPart });
        this.set({ orphan: o.recording });
      }
      if (o.wantedTiles.length > 0) void this.requestTiles(o.wantedTiles);
      await this.refreshStats();
    } catch (e) {
      this.set({ phase: 'error', error: message(e) });
    }
  }

  /** 通信が戻ったら、取れなかったタイルを取り直す */
  online(): void {
    if (this.failedTiles.size > 0) void this.requestTiles([...this.failedTiles]);
  }

  // ---- 道路データ ----

  requestTiles(ids: readonly TileId[]): Promise<void> {
    const fresh = ids.filter((id) => !this.roads.queued.includes(id));
    for (const id of fresh) this.failedTiles.delete(id);
    const r = this.state.roads;
    this.set({ roads: { ...r, requested: r.requested + fresh.length, busy: true } });
    return this.roads.request(ids);
  }

  private onRoadEvent(e: RoadFetchEvent): void {
    const r = this.state.roads;
    switch (e.type) {
      case 'added': {
        this.set({ roads: { ...r, done: r.done + 1 } });
        this.bump('roadsVersion');
        const { newlyWalked, recomputed } = e.result;
        if (newlyWalked.length > 0 || recomputed) this.bump('progressVersion');
        if (newlyWalked.length > 0) {
          const rec = this.state.recording;
          if (rec) this.patchRecording({ newSegmentIds: [...rec.newSegmentIds, ...newlyWalked] });
          this.toast(`塗りを追加しました(+${newlyWalked.length} 区間)`);
        }
        break;
      }
      case 'failed':
        this.failedTiles.add(e.tileId);
        this.set({ roads: { ...r, failed: r.failed + 1 } });
        break;
      case 'deferred':
        this.set({ roads: { ...r, deferred: r.deferred + e.tileIds.length } });
        break;
      case 'idle':
        this.set({ roads: { ...r, busy: false } });
        void this.refreshHome();
        void this.refreshStats();
        break;
    }
  }

  private async refreshHome(): Promise<void> {
    const home = this.state.home;
    if (!home) return;
    // setHome を同じ値で呼ぶと、塗りを変えずに近所の数字だけを求め直す
    try {
      const res = await this.deps.engine.setHome(home.home, home.radiusM as Settings['radiusM']);
      this.set({ home: res.summary });
    } catch {
      // 重い処理の最中(BUSY)なら次の機会に
    }
  }

  // ---- 初回設定(S-06) ----

  locate(): Promise<Fix> {
    return this.deps.locate();
  }

  /** 自宅と半径を決め、近所のタイルを取りに行く */
  async setHome(home: LngLat, radiusM: Settings['radiusM']): Promise<void> {
    const res = await this.deps.engine.setHome(home, radiusM);
    this.set({ home: res.summary, roads: emptyRoads() });
    this.bump('roadsVersion');
    if (res.neededTiles.length > 0) await this.requestTiles(res.neededTiles);
    else await this.refreshStats();
  }

  /** 取得に失敗したタイルだけ取り直す(「もう一度」) */
  retryFailed(): Promise<void> {
    const ids = [...this.failedTiles];
    const r = this.state.roads;
    this.set({ roads: { ...r, failed: 0 } });
    return this.requestTiles(ids);
  }

  completeSetup(): void {
    if (this.state.phase === 'setup' && this.state.home) this.set({ phase: 'home' });
  }

  // ---- 記録(S-02) ----

  /** 記録の表示を始める。from を渡したら(D-01「続ける」)、そこまでの値と軌跡を引き継ぐ */
  private beginRecordingView(startedAt: number, from?: Orphan): void {
    this.lastSeq = from?.lastSeq ?? -1;
    this.lastPart = from ? from.lastPart : null;
    this.set({
      phase: 'recording',
      orphan: null,
      recording: {
        startedAt: from?.startedAt ?? startedAt,
        distanceM: from?.distanceM ?? 0,
        track: from ? from.track.map((part) => [...part]) : [],
        newSegmentIds: from ? [...from.newSegmentIds] : [],
        lastFix: null,
        wakeLockFailed: false,
        roadsPending: false,
      },
    });
  }

  async start(): Promise<void> {
    if (this.state.phase !== 'home') return;
    const at = this.now();
    this.beginRecordingView(at);
    try {
      await this.recorder.start();
    } catch (e) {
      this.set({ phase: 'home', recording: null });
      this.toast(`記録を始められませんでした(${message(e)})`);
    }
  }

  /** D-01「続ける」 */
  async resume(): Promise<void> {
    if (!this.state.orphan) return;
    this.beginRecordingView(this.now(), this.state.orphan);
    await this.recorder.resume();
  }

  /** 残した点を軌跡と距離に足す(記録バーと地図の線) */
  private onRecChange(rec: RecState): void {
    this.set({ rec });
    if (rec.kind !== 'recording' || rec.nextSeq - 1 <= this.lastSeq) return;
    const p = rec.buffer[rec.buffer.length - 1];
    if (!p || p.seq !== rec.nextSeq - 1) return;
    this.lastSeq = p.seq;
    const view = this.state.recording;
    if (!view) return;
    const track = view.track.map((part) => [...part]);
    const last = track[track.length - 1];
    let distanceM = view.distanceM;
    if (last && this.lastPart === p.part) {
      distanceM += haversineM(last[last.length - 1]!, p.lngLat);
      last.push(p.lngLat);
    } else {
      track.push([p.lngLat]);
    }
    this.lastPart = p.part;
    this.patchRecording({ track, distanceM });
  }

  private onNotice(n: RecorderNotice): void {
    switch (n.type) {
      case 'newlyWalked': {
        const view = this.state.recording;
        if (view) this.patchRecording({ newSegmentIds: [...view.newSegmentIds, ...n.segmentIds] });
        this.bump('progressVersion');
        const guide = this.state.guide;
        if (guide && n.segmentIds.includes(guide.route.targetSegmentId)) {
          this.set({ guide: null });
          this.toast(`未踏の道に着きました(+${n.segmentIds.length} 区間)`);
        } else {
          this.toast(`+${n.segmentIds.length} 区間`);
        }
        break;
      }
      case 'wakeLockFailed':
        this.patchRecording({ wakeLockFailed: true });
        break;
      case 'roadsPending':
        this.patchRecording({ roadsPending: true });
        break;
      case 'resumedAfterGap':
        this.toast(`記録を再開しました(途切れ ${Math.round(n.gapMs / 60_000)} 分)`);
        break;
      case 'locationError':
        this.toast(
          n.error.code === 'denied'
            ? '位置情報が許可されていません。設定アプリで許可してください'
            : '位置を取得できません',
        );
        break;
      case 'sendFailed':
        // 点は手元に残り、次の機会に送り直す
        break;
    }
  }

  hidden(): Promise<void> {
    return this.state.phase === 'recording' ? this.recorder.hidden() : Promise.resolve();
  }

  visible(): Promise<void> {
    return this.state.phase === 'recording' ? this.recorder.visible() : Promise.resolve();
  }

  /** 長押しで終了、または D-01「終了して保存」 */
  async finish(): Promise<void> {
    try {
      const roadsPending = this.state.recording?.roadsPending ?? false;
      const result = await this.recorder.finish();
      this.bump('progressVersion');
      await this.refreshStats();
      // 歩いた後の経路は古いので消す
      this.set({ guide: null });
      if (result) {
        this.set({
          phase: 'result',
          result,
          resultRoadsPending: roadsPending,
          recording: null,
          orphan: null,
        });
      } else {
        this.recorder.reset();
        this.set({ phase: 'home', recording: null, orphan: null });
        this.toast('記録できた位置がありませんでした');
      }
    } catch (e) {
      this.toast(`保存できませんでした。もう一度終了してください(${message(e)})`);
    }
  }

  // ---- 履歴(S-04)と削除(D-02) ----

  /** 結果の演出: ここに挙げた区間を塗る前の見た目にする(null で戻す) */
  holdSegments(segmentIds: string[] | null): void {
    this.set({ hold: segmentIds });
  }

  // ---- 最寄りの未踏への案内(F-08) ----

  /** 現在地を取り、一番近い未踏の区間までの経路を出す。出せなければ理由を知らせる */
  async guideToUnwalked(): Promise<void> {
    let fix: Fix;
    try {
      fix = await this.deps.locate();
    } catch {
      this.toast('現在地を取れませんでした');
      return;
    }
    try {
      const route = await this.deps.engine.nearestUnwalked(fix.lngLat);
      this.set({ guide: route ? { from: fix.lngLat, route } : null });
      if (!route) this.toast('近くに未踏の道はありません');
    } catch (e) {
      this.set({ guide: null });
      this.toast(
        e instanceof EngineError && e.code === 'NO_ROADS'
          ? 'この辺りの道路データがまだありません'
          : `経路を出せませんでした(${message(e)})`,
      );
    }
  }

  clearGuide(): void {
    this.set({ guide: null });
  }

  /** 履歴の詳細で、その散歩が塗った区間を強調する(null で戻す) */
  highlightWalk(segmentIds: string[] | null): void {
    this.set({ highlight: segmentIds });
  }

  /** 散歩を消して塗りを計算し直す。結果の画面で消したら地図へ戻る */
  async deleteWalk(walkId: string): Promise<boolean> {
    try {
      await this.deps.engine.deleteWalk(walkId);
    } catch (e) {
      this.toast(`削除できませんでした(${message(e)})`);
      return false;
    }
    if (this.state.result?.walkId === walkId) this.closeResult();
    this.set({ highlight: null });
    this.bump('progressVersion');
    await this.refreshStats();
    this.toast('散歩を削除しました');
    return true;
  }

  // ---- 設定とデータ(S-05) ----

  private async withRecompute<T>(
    f: (onProgress: (done: number, total: number) => void) => Promise<T>,
  ) {
    this.set({ recompute: { done: 0, total: 0 } });
    try {
      return await f((done, total) => this.set({ recompute: { done, total } }));
    } finally {
      this.set({ recompute: null });
      this.bump('progressVersion');
      await this.refreshStats();
    }
  }

  /**
   * GPX やバックアップの散歩を加える。足りないタイルは取りに行く。
   * GPX を 1 件だけ加えたときは S-03 を出す。失敗したら知らせて null
   */
  async importWalks(
    items: ImportedWalk[],
    mode: 'add' | 'replace',
    settings?: Partial<Settings>,
  ): Promise<ImportResult | null> {
    let res: ImportResult;
    try {
      res = await this.withRecompute(() => this.deps.engine.importWalks(items, mode, settings));
    } catch (e) {
      this.toast(`読み込めませんでした(${message(e)})`);
      return null;
    }
    this.bump('roadsVersion');
    if (mode === 'replace' && settings?.home && settings.radiusM) {
      await this.setHome(settings.home, settings.radiusM);
    } else {
      await this.refreshHome();
    }
    if (res.missingTiles.length > 0) void this.requestTiles(res.missingTiles);
    const gpxOnly = mode === 'add' && items.every((it) => it.source === 'gpx');
    if (res.result && gpxOnly && this.state.phase === 'home') {
      this.set({
        phase: 'result',
        result: res.result,
        resultRoadsPending: res.missingTiles.length > 0,
      });
    }
    return res;
  }

  /** 塗りのしきい値を変えて塗り直す */
  async setWalkedThreshold(threshold: number): Promise<void> {
    try {
      await this.withRecompute(() =>
        this.deps.engine.updateSettings({ walkedThreshold: threshold }),
      );
      this.toast('塗りを計算し直しました');
    } catch (e) {
      this.toast(`変えられませんでした(${message(e)})`);
    }
  }

  /** 「塗りをすべて計算し直す」 */
  async recomputeAll(): Promise<void> {
    try {
      await this.withRecompute((p) => this.deps.engine.recomputeAll(p));
      this.toast('塗りを計算し直しました');
    } catch (e) {
      this.toast(`計算し直せませんでした(${message(e)})`);
    }
  }

  /** バックアップを書き出した日時を残す(B-07 の判定) */
  async markExported(at: number): Promise<void> {
    try {
      await this.deps.engine.updateSettings({ lastExportedAt: at });
    } catch {
      // 残せなくても書き出しは済んでいる
    }
  }

  /** 近所の道路データを取り直す(道が変わっていれば engine が塗り直す) */
  refetchNeighborhood(): Promise<void> {
    const home = this.state.home;
    if (!home) return Promise.resolve();
    const ids = tilesForCircle(home.home, home.radiusM).map(tileId);
    const r = this.state.roads;
    this.set({ roads: { ...r, failed: 0 } });
    return this.requestTiles(ids);
  }

  storageUsage(): Promise<number | null> {
    return this.deps.storage?.usage() ?? Promise.resolve(null);
  }

  storagePersisted(): Promise<boolean | null> {
    return this.deps.storage?.persisted() ?? Promise.resolve(null);
  }

  persistStorage(): Promise<boolean> {
    return this.deps.storage?.persist() ?? Promise.resolve(false);
  }

  /** S-03 を閉じる */
  closeResult(): void {
    this.recorder.reset();
    this.set({ phase: 'home', result: null, resultRoadsPending: false, hold: null });
  }
}
