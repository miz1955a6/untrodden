import { describe, expect, it } from 'vitest';
import type { Fix } from '../../infra/location/types';
import type { WalkResult } from '../../worker/engine.api';
import type { RecEvent, RecState } from './reducer';
import {
  FLUSH_INTERVAL_MS,
  initialState,
  NEW_PART_GAP_MS,
  poorAccuracy,
  reducer,
  shouldFlush,
} from './reducer';

// 経度 0・緯度 0 付近の架空の点。0.00001° は約 1.1m
const fix = (i: number, t: number, accuracyM = 8): Fix => ({
  lngLat: [0.001 + i * 0.00006, 0.001],
  accuracyM,
  t,
});
const run = (events: RecEvent[], from: RecState = initialState) => events.reduce(reducer, from);
const started: RecEvent = { type: 'started', walkId: 'w', at: 0 };
const result: WalkResult = {
  walkId: 'w',
  newSegmentIds: [],
  percentBefore: null,
  percentAfter: null,
  firstNamedStreets: [],
  newCells: [],
};

describe('散歩の状態遷移', () => {
  it('はじめる → 画面が裏へ → 戻る → 終了 → 完了 → 待機', () => {
    const events: RecEvent[] = [
      started,
      { type: 'hidden', at: 1_000 },
      { type: 'visible', at: 2_000 },
      { type: 'finishRequested' },
      { type: 'finished', result },
      { type: 'reset' },
    ];
    const states = events.map((_, i) => run(events.slice(0, i + 1)).kind);
    expect(states).toEqual(['recording', 'paused', 'recording', 'finalizing', 'done', 'idle']);
  });

  it('点が 2 つ未満なら破棄になる', () => {
    const s = run([started, { type: 'finishRequested' }, { type: 'finished', result: null }]);
    expect(s).toEqual({ kind: 'discarded', walkId: 'w' });
    expect(reducer(s, { type: 'reset' })).toEqual(initialState);
  });

  it('記録中のまま残った散歩は、続けると次の通し番号と続き番号から再開する', () => {
    const orphan = run([{ type: 'orphanFound', walkId: 'w', lastSeq: 41, lastPart: 2 }]);
    expect(orphan.kind).toBe('orphan');
    const resumed = reducer(orphan, { type: 'resumed', at: 5 });
    expect(resumed).toMatchObject({ kind: 'recording', walkId: 'w', nextSeq: 42, part: 3 });
    const ended = reducer(orphan, { type: 'finishRequested' });
    expect(ended).toMatchObject({ kind: 'finalizing', walkId: 'w', buffer: [] });
  });

  it('その状態で起きないできごとは無視する', () => {
    expect(reducer(initialState, { type: 'fix', fix: fix(0, 0) })).toBe(initialState);
    expect(reducer(initialState, { type: 'finishRequested' })).toBe(initialState);
    const rec = run([started]);
    expect(reducer(rec, { type: 'started', walkId: 'x', at: 1 })).toBe(rec);
    expect(reducer(rec, { type: 'visible', at: 1 })).toBe(rec);
    expect(reducer(rec, { type: 'reset' })).toBe(rec);
  });
});

describe('受け取った位置の整理', () => {
  it('5m 以上動いた点だけを残し、通し番号を振る', () => {
    const s = run([
      started,
      { type: 'fix', fix: fix(0, 0) },
      { type: 'fix', fix: fix(0.5, 3_000) }, // 約 3m: 間引く
      { type: 'fix', fix: fix(1, 6_000) },
    ]);
    if (s.kind !== 'recording') throw new Error();
    expect(s.buffer.map((p) => [p.seq, p.part])).toEqual([
      [0, 0],
      [1, 0],
    ]);
    expect(s.nextSeq).toBe(2);
  });

  it('精度 30m 超と、秒速 4m 超の点は捨てる', () => {
    const s = run([
      started,
      { type: 'fix', fix: fix(0, 0) },
      { type: 'fix', fix: fix(1, 6_000, 45) },
      { type: 'fix', fix: fix(20, 7_000) }, // 1 秒で約 130m
    ]);
    if (s.kind !== 'recording') throw new Error();
    expect(s.buffer).toHaveLength(1);
  });

  it('同じ時刻で精度の良い点は、まだ渡していなければ入れ替える', () => {
    const s = run([
      started,
      { type: 'fix', fix: fix(0, 0, 20) },
      { type: 'fix', fix: { ...fix(0.1, 0), accuracyM: 5 } },
    ]);
    if (s.kind !== 'recording') throw new Error();
    expect(s.buffer).toHaveLength(1);
    expect(s.buffer[0]).toMatchObject({ seq: 0, accuracyM: 5 });
    expect(s.nextSeq).toBe(1);
    // 渡した後なら捨てる
    const sent = run(
      [
        { type: 'sent', upToSeq: 0, at: 1 },
        { type: 'fix', fix: { ...fix(0.2, 0), accuracyM: 3 } },
      ],
      s,
    );
    if (sent.kind !== 'recording') throw new Error();
    expect(sent.buffer).toHaveLength(0);
  });

  it('精度の悪い状態が 10 秒続いたら B-01 を出す', () => {
    const s = run([
      started,
      { type: 'fix', fix: fix(0, 0, 45) },
      { type: 'fix', fix: fix(1, 9_000, 50) },
    ]);
    expect(poorAccuracy(s, 9_000)).toBeNull();
    expect(poorAccuracy(s, 10_000)).toBe(50);
    const ok = reducer(s, { type: 'fix', fix: fix(2, 11_000, 8) });
    expect(poorAccuracy(ok, 20_000)).toBeNull();
  });
});

describe('途切れと受け渡し', () => {
  it('30 秒以上裏にあったら続き番号を増やし、前の点とつながない', () => {
    const base = run([started, { type: 'fix', fix: fix(0, 0) }]);
    const short = run(
      [
        { type: 'hidden', at: 1_000 },
        { type: 'visible', at: 1_000 + NEW_PART_GAP_MS - 1 },
      ],
      base,
    );
    expect(short).toMatchObject({ kind: 'recording', part: 0 });
    const long = run(
      [
        { type: 'hidden', at: 1_000 },
        { type: 'visible', at: 1_000 + NEW_PART_GAP_MS },
      ],
      base,
    );
    expect(long).toMatchObject({ kind: 'recording', part: 1, lastKept: null });
    // 新しい続き番号の最初の点は、直前の点からの距離や速さで捨てない
    const next = reducer(long, { type: 'fix', fix: fix(30, 32_000) });
    if (next.kind !== 'recording') throw new Error();
    expect(next.buffer.map((p) => [p.seq, p.part])).toEqual([
      [0, 0],
      [1, 1],
    ]);
  });

  it('5 秒おき、20 点たまったら、裏に回ったら渡す。返事が来た分だけ手元から消す', () => {
    let s = run([started, { type: 'fix', fix: fix(0, 0) }]);
    expect(shouldFlush(s, FLUSH_INTERVAL_MS - 1)).toBe(false);
    expect(shouldFlush(s, FLUSH_INTERVAL_MS)).toBe(true);
    for (let i = 1; i < 20; i++) s = reducer(s, { type: 'fix', fix: fix(i, i * 6_000) });
    expect(shouldFlush(s, 1)).toBe(true);
    s = reducer(s, { type: 'sent', upToSeq: 9, at: 100 });
    if (s.kind !== 'recording') throw new Error();
    expect(s.buffer[0]!.seq).toBe(10);
    expect(shouldFlush(s, 101)).toBe(false);
    expect(shouldFlush(reducer(s, { type: 'hidden', at: 101 }), 101)).toBe(true);
    expect(shouldFlush(initialState, 0)).toBe(false);
    expect(shouldFlush(reducer(s, { type: 'sent', upToSeq: 99, at: 1 }), 1e9)).toBe(false);
  });
});
