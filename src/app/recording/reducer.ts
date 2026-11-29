// 記録の状態(機能設計書「状態遷移」の散歩の図と 1 対 1)。純粋な reducer で、
// Wake Lock・位置の入力・engine の呼び出しは reducer の外(recorder)で行う
import type { LngLat } from '../../core/geo/haversine';
import { createProjection } from '../../core/geo/projection';
import type { Projection } from '../../core/geo/projection';
import type { RawPoint } from '../../core/track/filter';
import { judgePoint, RECORDING_FILTER } from '../../core/track/filter';
import type { Fix } from '../../infra/location/types';
import type { PointIn, WalkResult } from '../../worker/engine.api';

/** 点のまとまりを engine に渡す間隔と、これだけたまったらすぐ渡す点の数 */
export const FLUSH_INTERVAL_MS = 5_000;
export const FLUSH_MAX_POINTS = 20;
/** 画面が裏にあった時間がこれ以上なら、続き番号を 1 つ増やす */
export const NEW_PART_GAP_MS = 30_000;
/** 精度の悪い状態がこれだけ続いたら B-01 を出す */
export const POOR_ACCURACY_WARN_MS = 10_000;

/** 記録中の散歩の作業中の値 */
export interface Session {
  walkId: string;
  /** 点の整理に使う平面の原点(最初に受け取った位置) */
  origin: LngLat | null;
  nextSeq: number;
  part: number;
  /** 同じ続き番号で最後に残した点(局所平面)。新しい続き番号では null */
  lastKept: (RawPoint & { seq: number }) | null;
  /** engine に渡していない点(渡して返事がまだのものも含む) */
  buffer: PointIn[];
  lastFlushAt: number;
  /** 精度の悪い状態が始まった時刻 */
  poorSince: number | null;
  /** 直近の精度(B-01 の「±45m」) */
  lastAccuracyM: number | null;
}

export type RecState =
  | { kind: 'idle' }
  | ({ kind: 'recording' } & Session)
  | ({ kind: 'paused'; hiddenAt: number } & Session)
  /** 記録中のまま残った散歩(D-01) */
  | { kind: 'orphan'; walkId: string; lastSeq: number; lastPart: number }
  | ({ kind: 'finalizing' } & Session)
  | { kind: 'done'; result: WalkResult }
  | { kind: 'discarded'; walkId: string };

export type RecEvent =
  | { type: 'started'; walkId: string; at: number }
  | { type: 'orphanFound'; walkId: string; lastSeq: number; lastPart: number }
  /** D-01 で「続ける」: 続き番号を 1 つ増やして記録中に戻る */
  | { type: 'resumed'; at: number }
  | { type: 'fix'; fix: Fix }
  | { type: 'hidden'; at: number }
  | { type: 'visible'; at: number }
  /** engine が upToSeq までの点を受け取った */
  | { type: 'sent'; upToSeq: number; at: number }
  | { type: 'finishRequested' }
  | { type: 'finished'; result: WalkResult | null }
  | { type: 'reset' };

export const initialState: RecState = { kind: 'idle' };

function newSession(walkId: string, at: number, nextSeq = 0, part = 0): Session {
  return {
    walkId,
    origin: null,
    nextSeq,
    part,
    lastKept: null,
    buffer: [],
    lastFlushAt: at,
    poorSince: null,
    lastAccuracyM: null,
  };
}

/** 状態から作業中の値だけを取り出す(中断中の hiddenAt などを落とす) */
function pickSession(s: Session): Session {
  return {
    walkId: s.walkId,
    origin: s.origin,
    nextSeq: s.nextSeq,
    part: s.part,
    lastKept: s.lastKept,
    buffer: s.buffer,
    lastFlushAt: s.lastFlushAt,
    poorSince: s.poorSince,
    lastAccuracyM: s.lastAccuracyM,
  };
}

const projOf = (origin: LngLat): Projection => createProjection(origin);

/** 受け取った位置を整理し、残すなら buffer に足す(F-02「受け取った点の整理」) */
function acceptFix(s: Session, fix: Fix): Session {
  const poorSince = fix.accuracyM > RECORDING_FILTER.maxAccuracyM! ? (s.poorSince ?? fix.t) : null;
  const base = { ...s, poorSince, lastAccuracyM: fix.accuracyM };
  const origin = s.origin ?? fix.lngLat;
  const xy = projOf(origin).toXY(fix.lngLat);
  const p = { ...xy, t: fix.t, part: s.part, accuracyM: fix.accuracyM, seq: s.nextSeq };
  const verdict = judgePoint(p, s.lastKept ?? undefined, RECORDING_FILTER);
  const point: PointIn = {
    seq: s.nextSeq,
    part: s.part,
    t: fix.t,
    lngLat: [fix.lngLat[0], fix.lngLat[1]],
    accuracyM: fix.accuracyM,
  };
  if (verdict === 'keep') {
    return {
      ...base,
      origin,
      nextSeq: s.nextSeq + 1,
      lastKept: p,
      buffer: [...s.buffer, point],
    };
  }
  if (verdict === 'replace' && s.lastKept) {
    // 同じ時刻でより精度の良い点。まだ渡していなければ入れ替える(渡した後なら捨てる)
    const i = s.buffer.findIndex((b) => b.seq === s.lastKept!.seq);
    if (i < 0) return base;
    const buffer = [...s.buffer];
    buffer[i] = { ...point, seq: s.lastKept.seq };
    return { ...base, origin, lastKept: { ...p, seq: s.lastKept.seq }, buffer };
  }
  return base;
}

function session(state: RecState): Session | null {
  return state.kind === 'recording' || state.kind === 'paused' || state.kind === 'finalizing'
    ? state
    : null;
}

export function reducer(state: RecState, ev: RecEvent): RecState {
  switch (ev.type) {
    case 'started':
      if (state.kind !== 'idle') return state;
      return { kind: 'recording', ...newSession(ev.walkId, ev.at) };

    case 'orphanFound':
      if (state.kind !== 'idle') return state;
      return { kind: 'orphan', walkId: ev.walkId, lastSeq: ev.lastSeq, lastPart: ev.lastPart };

    case 'resumed':
      if (state.kind !== 'orphan') return state;
      return {
        kind: 'recording',
        ...newSession(state.walkId, ev.at, state.lastSeq + 1, state.lastPart + 1),
      };

    case 'fix':
      if (state.kind !== 'recording') return state;
      return { ...state, ...acceptFix(state, ev.fix) };

    case 'hidden':
      if (state.kind !== 'recording') return state;
      return { ...state, kind: 'paused', hiddenAt: ev.at };

    case 'visible': {
      if (state.kind !== 'paused') return state;
      const rest = pickSession(state);
      if (ev.at - state.hiddenAt < NEW_PART_GAP_MS) return { kind: 'recording', ...rest };
      // 途切れた前後を線でつながない
      return { kind: 'recording', ...rest, part: state.part + 1, lastKept: null, poorSince: null };
    }

    case 'sent': {
      const s = session(state);
      if (!s) return state;
      return {
        ...state,
        buffer: s.buffer.filter((p) => p.seq > ev.upToSeq),
        lastFlushAt: ev.at,
      } as RecState;
    }

    case 'finishRequested': {
      if (state.kind === 'orphan') {
        return { kind: 'finalizing', ...newSession(state.walkId, 0, state.lastSeq + 1) };
      }
      if (state.kind !== 'recording' && state.kind !== 'paused') return state;
      return { kind: 'finalizing', ...pickSession(state), poorSince: null };
    }

    case 'finished':
      if (state.kind !== 'finalizing') return state;
      return ev.result
        ? { kind: 'done', result: ev.result }
        : { kind: 'discarded', walkId: state.walkId };

    case 'reset':
      return state.kind === 'done' || state.kind === 'discarded' ? initialState : state;
  }
}

/** いま engine に点を渡すべきか(5 秒おき、または 20 点たまったら) */
export function shouldFlush(state: RecState, now: number): boolean {
  if (state.kind !== 'recording' && state.kind !== 'paused') return false;
  if (state.buffer.length === 0) return false;
  return (
    state.buffer.length >= FLUSH_MAX_POINTS ||
    now - state.lastFlushAt >= FLUSH_INTERVAL_MS ||
    state.kind === 'paused'
  );
}

/** B-01 を出すか。出すなら直近の精度(m)を返す */
export function poorAccuracy(state: RecState, now: number): number | null {
  if (state.kind !== 'recording' || state.poorSince === null) return null;
  return now - state.poorSince >= POOR_ACCURACY_WARN_MS ? state.lastAccuracyM : null;
}
