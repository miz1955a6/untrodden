import type { Interval } from '../model';

/** 重なるか接する範囲を 1 つにまとめる(開始の昇順で返す) */
export function mergeIntervals(list: readonly Interval[]): Interval[] {
  const sorted = list
    .filter(([a, b]) => b > a)
    .map(([a, b]): Interval => [a, b])
    .sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const out: Interval[] = [];
  for (const cur of sorted) {
    const last = out[out.length - 1];
    if (last && cur[0] <= last[1]) last[1] = Math.max(last[1], cur[1]);
    else out.push(cur);
  }
  return out;
}

/** 合併済みの範囲の長さの合計 */
export function totalLength(merged: readonly Interval[]): number {
  return merged.reduce((sum, [a, b]) => sum + (b - a), 0);
}
