// 塗り判定の確認項目 U-01〜U-10(テスト方針書)
import { describe, expect, it } from 'vitest';
import type { SegmentProgress } from '../model';
import { DEFAULT_MATCH_CONFIG } from '../match/config';
import { createGeometricMatcher } from '../match/matcher';
import type { LocalSegment } from '../match/segmentIndex';
import { buildSegmentIndex } from '../match/segmentIndex';
import { crossroads, parallelRoads, seg, walkAlong } from '../testing/fixtures';
import type { RawPoint } from '../track/filter';
import { paintWalk } from './paint';
import { walkPasses } from './walkPasses';

const cfg = DEFAULT_MATCH_CONFIG;
const matcher = createGeometricMatcher(cfg);

function paint(
  segments: LocalSegment[],
  points: RawPoint[],
  before = new Map<string, SegmentProgress>(),
  walkId = 'w1',
) {
  const index = buildSegmentIndex(segments);
  const passes = walkPasses(points, index, matcher, cfg);
  const res = paintWalk(
    (id) => before.get(id),
    (id) => index.get(id)?.lengthM,
    passes,
    { id: walkId },
    cfg,
  );
  const after = new Map(before);
  for (const [id, p] of res.updated) after.set(id, p);
  return { ...res, after, passes };
}

describe('塗り判定', () => {
  it('U-01 道に沿って 100m をまっすぐ歩くと、その区間が塗られる', () => {
    const r = paint(crossroads(), walkAlong([[-100, 0], [0, 0]]));
    const w = r.after.get('W')!;
    expect(w.coverage).toBe(1);
    expect(w.walked).toBe(true);
    expect(w.firstWalkId).toBe('w1');
    expect(w.passCount).toBe(1);
    expect(r.newlyWalked).toEqual(['W']);
  });

  it('U-02 十字路を直進で通り抜けても、交差する脇道は塗られない', () => {
    const r = paint(crossroads(), walkAlong([[-100, 0], [100, 0]]));
    expect(r.newlyWalked.sort()).toEqual(['E', 'W']);
    expect(r.after.get('N')).toBeUndefined();
    expect(r.after.get('S')).toBeUndefined();
  });

  it('U-03 10m 離れた平行道路の片方を歩くと、歩いた側だけ塗られる', () => {
    const r = paint(parallelRoads(), walkAlong([[0, 0], [100, 0]], { offset: (i) => (i % 2 ? 1.5 : -1.5) }));
    expect(r.newlyWalked).toEqual(['A']);
    expect(r.after.get('B')?.walked ?? false).toBe(false);
  });

  it('U-04 区間の途中まで歩いて引き返すと塗られず、往復した部分は一度だけ数える', () => {
    const r = paint([seg('L', [[0, 0], [100, 0]])], walkAlong([[0, 0], [50, 0], [0, 0]]));
    const p = r.after.get('L')!;
    expect(p.walked).toBe(false);
    expect(p.coverage).toBeGreaterThan(0.45);
    expect(p.coverage).toBeLessThan(0.6);
    expect(p.covered).toHaveLength(1);
  });

  it('U-05 1 日目に前半、2 日目に後半を歩くと、2 日目の処理後に塗られる', () => {
    // 塗り判定アルゴリズム仕様書の例: 120m の区間を 1 日目に 0〜50m、2 日目に 45〜95m
    const segs = [seg('L', [[0, 0], [120, 0]])];
    const day1 = paint(segs, walkAlong([[0, 0], [50, 0]]), undefined, 'd1');
    expect(day1.after.get('L')!.walked).toBe(false);
    const day2 = paint(segs, walkAlong([[45, 0], [95, 0]], { t0: 86_400_000 }), day1.after, 'd2');
    const p = day2.after.get('L')!;
    expect(p.walked).toBe(true);
    expect(p.firstWalkId).toBe('d2');
    expect(p.covered).toEqual([[0, 97.5]]);
    expect(day2.newlyWalked).toEqual(['L']);
    // どちらの日も 1 回では 50% 未満なので passCount は 0 のまま
    expect(p.passCount).toBe(0);
  });

  it('U-06 15m の短い区間を 10m 歩くと塗られる(しきい値 50%)', () => {
    const r = paint([seg('S', [[0, 0], [15, 0]])], walkAlong([[-2, 0], [10, 0]], { stepM: 3 }));
    expect(r.after.get('S')!.walked).toBe(true);
  });

  it('U-07 交差点の 6m 手前で止まっても、区間の端まで歩いたものとして扱う', () => {
    const r = paint([seg('L', [[0, 0], [100, 0]])], walkAlong([[0, 0], [94, 0]]));
    expect(r.after.get('L')!.covered).toEqual([[0, 100]]);
  });

  it('U-08 精度の悪い点(誤差 40m)が混じっても、その点は捨てられ結果に影響しない', () => {
    const clean = walkAlong([[0, 0], [100, 0]]);
    const noisy = clean.map((p, i) => (i === 8 ? { ...p, y: 35, accuracyM: 40 } : p));
    const a = paint([seg('L', [[0, 0], [100, 0]])], clean);
    const b = paint([seg('L', [[0, 0], [100, 0]])], noisy);
    expect(b.after.get('L')).toEqual(a.after.get('L'));
  });

  it('U-09 70m の途切れは補間せず、その前後だけで判定する', () => {
    const before = walkAlong([[0, 0], [15, 0]]);
    const after = walkAlong([[85, 0], [100, 0]], { t0: 60_000 });
    const r = paint([seg('L', [[0, 0], [100, 0]])], [...before, ...after]);
    const p = r.after.get('L')!;
    expect(p.walked).toBe(false);
    for (const [a, b] of p.covered) expect(b <= 30 || a >= 70).toBe(true);
  });

  it('U-10 道と 60° の角度で横切っても塗られない', () => {
    const rad = (60 * Math.PI) / 180;
    const dx = Math.cos(rad) * 60;
    const dy = Math.sin(rad) * 60;
    const r = paint([seg('L', [[0, 0], [100, 0]])], walkAlong([[50 - dx, -dy], [50 + dx, dy]]));
    expect(r.after.get('L')).toBeUndefined();
  });
});

describe('塗りの細かな規則', () => {
  it('一瞬かすっただけ(測点 2 つ)の道は塗らない', () => {
    // 20m の区間を横切る直前に 2 測点分だけ道に沿う
    const r = paint([seg('L', [[0, 0], [200, 0]])], walkAlong([[0, 30], [0, 0], [6, 0], [6, -40]], { stepM: 5 }));
    expect(r.after.get('L')).toBeUndefined();
  });

  it('精度が悪い測点ほど探索半径を広げる(上限 25m)', () => {
    const segs = [seg('L', [[0, 0], [100, 0]])];
    const far = walkAlong([[0, 20], [100, 20]], { accuracyM: 25 });
    const near = walkAlong([[0, 20], [100, 20]], { accuracyM: 10 });
    expect(paint(segs, far).after.get('L')?.walked).toBe(true);
    expect(paint(segs, near).after.get('L')).toBeUndefined();
  });

  it('塗った時刻は通過率がしきい値を超えた並びの最後の時刻', () => {
    const pts = walkAlong([[0, 0], [100, 0]], { t0: 1000 });
    const r = paint([seg('L', [[0, 0], [100, 0]])], pts);
    expect(r.after.get('L')!.firstWalkedAt).toBe(pts[pts.length - 1]!.t);
  });

  it('行き止まりの先へ 5m を超えてはみ出した測点は当てない', () => {
    const r = paint([seg('L', [[0, 0], [40, 0]])], walkAlong([[60, 0], [100, 0]]));
    expect(r.after.get('L')).toBeUndefined();
  });
});
