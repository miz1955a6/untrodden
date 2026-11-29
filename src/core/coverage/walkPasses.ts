import type { MatchConfig } from '../match/config';
import type { Matcher } from '../match/matcher';
import { makeSamples } from '../match/sample';
import type { SegmentIndex } from '../match/segmentIndex';
import type { RawPoint } from '../track/filter';
import { filterPoints } from '../track/filter';
import type { Pass } from './runs';
import { hitsToPasses } from './runs';

/**
 * 1 回の散歩の点(局所平面、時刻順)から、区間ごとの通った部分を求める。
 * 点の除外 → 測点づくり → 当てはめ → 並び → 通った部分、の順に進む。
 * 記録時に整理済みの点でも、GPX と再計算のためにここで同じ規則を通す
 */
export function walkPasses(
  points: readonly RawPoint[],
  index: SegmentIndex,
  matcher: Matcher,
  cfg: MatchConfig,
): Pass[] {
  const cleaned = filterPoints(
    points.map((p) => (p.accuracyM === undefined ? { ...p, accuracyM: cfg.defaultAccuracyM } : p)),
    { maxAccuracyM: cfg.maxAccuracyM, maxSpeedMps: cfg.maxSpeedMps, minSpacingM: 0 },
  );
  const samples = makeSamples(cleaned, cfg);
  const hits = matcher.match(samples, index);
  return hitsToPasses(samples, hits, index, cfg);
}
