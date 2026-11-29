// 記録の進行役(機能設計書 F-02)。reducer の状態に合わせて、位置の入力・Wake Lock・engine を動かす
import type { LocationError, LocationSource } from '../../infra/location/types';
import type { WakeLockPort } from '../../infra/wakeLock';
import type { EngineApi, TileId, WalkResult } from '../../worker/engine.api';
import type { RecEvent, RecState } from './reducer';
import { initialState, NEW_PART_GAP_MS, reducer, shouldFlush } from './reducer';

/** 画面に知らせること(T-01、B-02 など) */
export type RecorderNotice =
  | { type: 'newlyWalked'; segmentIds: string[] }
  /** B-02: 画面をつけたままにできない */
  | { type: 'wakeLockFailed' }
  | { type: 'locationError'; error: LocationError }
  /** T-01「記録を再開しました(途切れ 3 分)」 */
  | { type: 'resumedAfterGap'; gapMs: number }
  /** 記録バー「道路データの準備中。後でまとめて塗ります」 */
  | { type: 'roadsPending' }
  /** engine に渡せなかった。点は手元に残し、次の機会に送り直す */
  | { type: 'sendFailed'; error: unknown };

export interface RecorderDeps {
  engine: Pick<EngineApi, 'startWalk' | 'appendPoints' | 'finishWalk'>;
  location: LocationSource;
  wakeLock: WakeLockPort;
  /** 足りないタイルを取りに行く(app/roads の RoadFetcher) */
  roads?: { request(tileIds: readonly TileId[]): unknown };
  now?: () => number;
  /** ms ごとに fn を呼び、止める関数を返す */
  every?: (ms: number, fn: () => void) => () => void;
  onChange?: (state: RecState) => void;
  onNotice?: (notice: RecorderNotice) => void;
}

/** 終了時に残りの点を送る回数 */
const FINISH_SEND_ATTEMPTS = 3;
/** 送るべきかを確かめる間隔 */
const TICK_MS = 1_000;

const defaultEvery = (ms: number, fn: () => void) => {
  const id = setInterval(fn, ms);
  return () => clearInterval(id);
};

export class Recorder {
  private s: RecState = initialState;
  private readonly now: () => number;
  private stopTick: (() => void) | null = null;
  private inflight: Promise<void> | null = null;

  constructor(private readonly deps: RecorderDeps) {
    this.now = deps.now ?? (() => Date.now());
  }

  get state(): RecState {
    return this.s;
  }

  private dispatch(ev: RecEvent): void {
    const next = reducer(this.s, ev);
    if (next !== this.s) {
      this.s = next;
      this.deps.onChange?.(next);
    }
  }

  private notice(n: RecorderNotice): void {
    this.deps.onNotice?.(n);
  }

  /** 「はじめる」 */
  async start(): Promise<void> {
    if (this.s.kind !== 'idle') return;
    const at = this.now();
    const { walkId } = await this.deps.engine.startWalk(at);
    this.dispatch({ type: 'started', walkId, at });
    await this.beginWatching();
  }

  /** 起動時に open が記録中の散歩を返したとき(D-01 を出す前) */
  foundOrphan(o: { walkId: string; lastSeq: number; lastPart: number }): void {
    this.dispatch({ type: 'orphanFound', ...o });
  }

  /** D-01「続ける」 */
  async resume(): Promise<void> {
    if (this.s.kind !== 'orphan') return;
    this.dispatch({ type: 'resumed', at: this.now() });
    await this.beginWatching();
  }

  private async beginWatching(): Promise<void> {
    if (!(await this.deps.wakeLock.acquire())) this.notice({ type: 'wakeLockFailed' });
    this.deps.location.start(
      (fix) => {
        this.dispatch({ type: 'fix', fix });
        void this.flush();
      },
      (error) => this.notice({ type: 'locationError', error }),
    );
    this.stopTick = (this.deps.every ?? defaultEvery)(TICK_MS, () => void this.flush());
  }

  /** 画面が裏に回った: 溜めている点をすぐ渡す(裏で終了されても失わないため) */
  async hidden(): Promise<void> {
    this.dispatch({ type: 'hidden', at: this.now() });
    await this.flush(true);
  }

  /** 画面が戻った: Wake Lock を取り直す。30 秒以上空いていたら続き番号を増やす */
  async visible(): Promise<void> {
    if (this.s.kind !== 'paused') return;
    const at = this.now();
    const gapMs = at - this.s.hiddenAt;
    this.dispatch({ type: 'visible', at });
    if (!(await this.deps.wakeLock.acquire())) this.notice({ type: 'wakeLockFailed' });
    if (gapMs >= NEW_PART_GAP_MS) this.notice({ type: 'resumedAfterGap', gapMs });
  }

  /** 溜めている点を engine に渡す。force なら間隔や数によらず渡す */
  flush(force = false): Promise<void> {
    if (this.inflight) return this.inflight;
    const s = this.s;
    if (s.kind !== 'recording' && s.kind !== 'paused' && s.kind !== 'finalizing') {
      return Promise.resolve();
    }
    if (s.buffer.length === 0 || (!force && !shouldFlush(s, this.now()))) return Promise.resolve();
    const points = s.buffer;
    const walkId = s.walkId;
    this.inflight = (async () => {
      try {
        const r = await this.deps.engine.appendPoints(walkId, points);
        this.dispatch({ type: 'sent', upToSeq: points[points.length - 1]!.seq, at: this.now() });
        if (r.newlyWalked.length > 0) {
          this.notice({ type: 'newlyWalked', segmentIds: r.newlyWalked });
        }
        if (r.missingTiles.length > 0) this.deps.roads?.request(r.missingTiles);
        if (!r.painted) this.notice({ type: 'roadsPending' });
      } catch (error) {
        this.notice({ type: 'sendFailed', error });
      } finally {
        this.inflight = null;
      }
    })();
    return this.inflight;
  }

  /**
   * 「長押しで終了」または D-01「終了して保存」。残りの点を渡してから確定する。
   * 点が 2 つ未満なら null(破棄)。残りの点を渡せなければ投げる(状態は確定中のまま。もう一度 finish を呼べる)
   */
  async finish(): Promise<WalkResult | null> {
    this.stopTick?.();
    this.stopTick = null;
    this.deps.location.stop();
    await this.deps.wakeLock.release();
    this.dispatch({ type: 'finishRequested' });
    if (this.s.kind !== 'finalizing') throw new Error('記録中の散歩がありません');
    for (let i = 0; i < FINISH_SEND_ATTEMPTS && this.s.buffer.length > 0; i++) {
      await this.flush(true);
    }
    if (this.s.buffer.length > 0) throw new Error('残りの点を保存できませんでした');
    const result = await this.deps.engine.finishWalk(this.s.walkId);
    this.dispatch({ type: 'finished', result });
    return result;
  }

  /** 結果画面を閉じた */
  reset(): void {
    this.dispatch({ type: 'reset' });
  }
}
