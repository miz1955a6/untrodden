// 踏破率と集計(機能設計書 F-04)。保存せず、その都度 segments と segmentProgress から求める
import type { Segment, SegmentProgress } from '../model';

export type StatSegment = Pick<Segment, 'id' | 'lengthM' | 'inRange' | 'excluded' | 'name'>;
type ProgressOf = (segmentId: string) => SegmentProgress | undefined;

/** 踏破率の対象: 近所の区間で、孤立した切れ端ではない */
export const isCounted = (s: Pick<Segment, 'inRange' | 'excluded'>) => s.inRange && !s.excluded;

export interface NeighborhoodTotals {
  segmentCount: number;
  totalLengthM: number;
  walkedLengthM: number;
}

/**
 * 近所の区間の数・総延長・塗り済みの長さ。
 * excludeWalkId を渡すと、その散歩が初めて塗った区間を塗っていないものとして数える(散歩の前の踏破率)
 */
export function neighborhoodTotals(
  segments: Iterable<StatSegment>,
  progressOf: ProgressOf,
  excludeWalkId?: string,
): NeighborhoodTotals {
  let segmentCount = 0;
  let totalLengthM = 0;
  let walkedLengthM = 0;
  for (const s of segments) {
    if (!isCounted(s)) continue;
    segmentCount++;
    totalLengthM += s.lengthM;
    const p = progressOf(s.id);
    if (p?.walked && (excludeWalkId === undefined || p.firstWalkId !== excludeWalkId)) {
      walkedLengthM += s.lengthM;
    }
  }
  return { segmentCount, totalLengthM, walkedLengthM };
}

/** 踏破率(%)。小数第 1 位まで */
export function percentOf(t: Pick<NeighborhoodTotals, 'totalLengthM' | 'walkedLengthM'>): number {
  if (t.totalLengthM <= 0) return 0;
  return Math.round((t.walkedLengthM / t.totalLengthM) * 1000) / 10;
}

/** 近所の外で塗った区間の数と長さ */
export function outsideTotals(
  segments: Iterable<StatSegment>,
  progressOf: ProgressOf,
): { walkedSegments: number; walkedLengthM: number } {
  let walkedSegments = 0;
  let walkedLengthM = 0;
  for (const s of segments) {
    if (s.inRange) continue;
    if (progressOf(s.id)?.walked) {
      walkedSegments++;
      walkedLengthM += s.lengthM;
    }
  }
  return { walkedSegments, walkedLengthM };
}

/** 散歩の前後で初めて超えた節目(5% 刻み)。超えていなければ undefined */
export function crossedMilestone(before: number, after: number, step = 5): number | undefined {
  const b = Math.floor(before / step);
  const a = Math.floor(after / step);
  return a > b && a > 0 ? a * step : undefined;
}

/**
 * 初踏破の通り: その散歩で塗った区間のうち、名前があり、
 * 同じ名前の区間をほかの散歩で 1 つも塗っていないもの(塗った順、重複なし)
 */
export function firstNamedStreets(
  newSegmentIds: readonly string[],
  segments: Iterable<StatSegment>,
  progressOf: ProgressOf,
  walkId: string,
): string[] {
  const nameOf = new Map<string, string>();
  const before = new Set<string>();
  for (const s of segments) {
    if (!s.name) continue;
    nameOf.set(s.id, s.name);
    const p = progressOf(s.id);
    if (p?.walked && p.firstWalkId !== walkId) before.add(s.name);
  }
  const out: string[] = [];
  for (const id of newSegmentIds) {
    const name = nameOf.get(id);
    if (name && !before.has(name) && !out.includes(name)) out.push(name);
  }
  return out;
}

/** その時刻を含む週の月曜 0 時(端末の時間帯) */
export function startOfWeek(now: number): number {
  const d = new Date(now);
  const sinceMonday = (d.getDay() + 6) % 7;
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - sinceMonday);
  return d.getTime();
}

/** since 以降に初めて塗った区間の数(近所の外も含む) */
export function newSegmentsSince(progress: Iterable<SegmentProgress>, since: number): number {
  let n = 0;
  for (const p of progress) if (p.walked && (p.firstWalkedAt ?? -Infinity) >= since) n++;
  return n;
}
