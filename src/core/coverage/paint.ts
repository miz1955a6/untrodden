import type { Interval, SegmentProgress } from '../model';
import type { MatchConfig } from '../match/config';
import { mergeIntervals, totalLength } from './intervals';
import type { Pass } from './runs';

type PaintConfig = Pick<
  MatchConfig,
  'walkedThreshold' | 'shortSegmentM' | 'shortSegmentThreshold' | 'passThreshold'
>;

export interface WalkRef {
  id: string;
}

export interface PaintResult {
  /** 変わった区間の塗りの状態 */
  updated: Map<string, SegmentProgress>;
  /** この散歩で初めて塗った区間(塗った順) */
  newlyWalked: string[];
}

/** 区間の長さに応じた塗る通過率 */
export function walkedThresholdFor(lengthM: number, cfg: PaintConfig): number {
  return lengthM < cfg.shortSegmentM ? cfg.shortSegmentThreshold : cfg.walkedThreshold;
}

export function emptyProgress(segmentId: string): SegmentProgress {
  return { segmentId, covered: [], coverage: 0, walked: false, passCount: 0 };
}

/**
 * 1 回の散歩の通った部分を、散歩の前の塗りの状態に積み上げる
 * (塗り判定アルゴリズム仕様書「通った部分の積み上げと塗る規則」3〜4)。
 *
 * - before は散歩の前の状態。引数は書き換えない
 * - passes は散歩全体の通った部分。記録中は点が届くたびに散歩の始めから作り直して渡す。
 *   同じ before と同じ点なら、まとめて渡しても何回に分けても同じ結果になる
 * - 初めて塗った時刻は、通過率がしきい値を超えた並びの最後の時刻
 */
export function paintWalk(
  before: (segmentId: string) => SegmentProgress | undefined,
  lengthOf: (segmentId: string) => number | undefined,
  passes: readonly Pass[],
  walk: WalkRef,
  cfg: PaintConfig,
): PaintResult {
  const updated = new Map<string, SegmentProgress>();
  const walkOwn = new Map<string, Interval[]>();
  const newlyWalked: string[] = [];

  for (const pass of passes) {
    const len = lengthOf(pass.segmentId);
    if (len === undefined || len <= 0) continue;
    const cur = updated.get(pass.segmentId) ?? cloneProgress(before(pass.segmentId), pass.segmentId);
    cur.covered = mergeIntervals([...cur.covered, pass.interval]);
    cur.coverage = Math.min(1, totalLength(cur.covered) / len);
    if (!cur.walked && cur.coverage >= walkedThresholdFor(len, cfg)) {
      cur.walked = true;
      cur.firstWalkId = walk.id;
      cur.firstWalkedAt = pass.endT;
      newlyWalked.push(pass.segmentId);
    }
    updated.set(pass.segmentId, cur);
    const own = walkOwn.get(pass.segmentId);
    if (own) own.push(pass.interval);
    else walkOwn.set(pass.segmentId, [pass.interval]);
  }

  // 1 回の散歩だけで半分以上を通ったら passCount を 1 増やす
  for (const [id, own] of walkOwn) {
    const len = lengthOf(id)!;
    if (totalLength(mergeIntervals(own)) / len >= cfg.passThreshold) updated.get(id)!.passCount++;
  }

  return { updated, newlyWalked };
}

function cloneProgress(p: SegmentProgress | undefined, segmentId: string): SegmentProgress {
  if (!p) return emptyProgress(segmentId);
  return { ...p, covered: p.covered.map(([a, b]): Interval => [a, b]) };
}
