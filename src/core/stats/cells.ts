// 区画の制覇(機能設計書 F-10)。保存せず、その都度 segments と segmentProgress から求める
import type { Segment, SegmentProgress } from '../model';
import { midpointAlong } from '../road/neighborhood';
import { tileId, tileOf } from '../tiles/tiles';
import { isCounted } from './stats';

/** マスの縮尺。1 辺は緯度 35° で約 250m(道路データのタイルを縦横 4 つずつに分けたもの) */
export const CELL_ZOOM = 17;
/** 属する区間の長さの合計がこれ未満のマスは数えない(m) */
export const MIN_CELL_LENGTH_M = 200;
/** 残りがこの区間数以下なら「あと少し」 */
export const NEAR_REMAINING = 3;
/** 「未踏へ」で、あと少しのマスの未踏を選ぶときに、最寄りの未踏より遠回りしてよい長さ(m) */
export const NEAR_CELL_DETOUR_M = 500;

export type CellSegment = Pick<Segment, 'id' | 'lengthM' | 'inRange' | 'excluded' | 'coords'>;
type ProgressOf = (segmentId: string) => SegmentProgress | undefined;

export interface CellState {
  /** `17/{x}/{y}` */
  id: string;
  total: number;
  walked: number;
  totalLengthM: number;
  conquered: boolean;
  /** 制覇した日時(属する区間の一番遅い初塗り) */
  conqueredAt?: number;
  /** まだ制覇していないが、1 区間以上塗っていて残りが 3 区間以下 */
  near: boolean;
}

/** 区間が属するマス(形に沿った中点が入るマス) */
export const cellOfSegment = (s: Pick<Segment, 'coords'>) =>
  tileId(tileOf(midpointAlong(s.coords), CELL_ZOOM));

/**
 * 対象のマス(属する区間の合計が 200m 以上)ごとの状態。
 * excludeWalkId を渡すと、その散歩が初めて塗った区間を塗っていないものとして数える(散歩の前)
 */
export function cellStates(
  segments: Iterable<CellSegment>,
  progressOf: ProgressOf,
  excludeWalkId?: string,
): Map<string, CellState> {
  const acc = new Map<string, CellState & { lastAt: number }>();
  for (const s of segments) {
    if (!isCounted(s)) continue;
    const id = cellOfSegment(s);
    let c = acc.get(id);
    if (!c) {
      c = { id, total: 0, walked: 0, totalLengthM: 0, conquered: false, near: false, lastAt: 0 };
      acc.set(id, c);
    }
    c.total++;
    c.totalLengthM += s.lengthM;
    const p = progressOf(s.id);
    if (p?.walked && (excludeWalkId === undefined || p.firstWalkId !== excludeWalkId)) {
      c.walked++;
      c.lastAt = Math.max(c.lastAt, p.firstWalkedAt ?? 0);
    }
  }
  const out = new Map<string, CellState>();
  for (const { lastAt, ...c } of acc.values()) {
    if (c.totalLengthM < MIN_CELL_LENGTH_M) continue;
    c.conquered = c.walked === c.total;
    if (c.conquered) c.conqueredAt = lastAt;
    c.near = !c.conquered && c.walked > 0 && c.total - c.walked <= NEAR_REMAINING;
    out.set(c.id, c);
  }
  return out;
}

/** 制覇したマスの数と、対象のマスの数 */
export function cellTotals(states: Map<string, CellState>): { conquered: number; total: number } {
  let conquered = 0;
  for (const c of states.values()) if (c.conquered) conquered++;
  return { conquered, total: states.size };
}

/** その散歩で初めて制覇したマス(ID の昇順) */
export function newlyConquered(
  segments: readonly CellSegment[],
  progressOf: ProgressOf,
  walkId: string,
): string[] {
  const before = cellStates(segments, progressOf, walkId);
  const after = cellStates(segments, progressOf);
  return [...after.values()]
    .filter((c) => c.conquered && !before.get(c.id)?.conquered)
    .map((c) => c.id)
    .sort();
}
