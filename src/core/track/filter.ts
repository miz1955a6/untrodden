import type { XY } from '../geo/projection';
import { dist } from '../geo/projection';

/** 整理の対象になる点。座標は局所平面(m) */
export interface RawPoint extends XY {
  part: number;
  t: number;
  accuracyM?: number;
}

export interface FilterOptions {
  /** これより精度の悪い点を除く。undefined なら精度で除かない(GPX) */
  maxAccuracyM?: number;
  /** 直前に残した点からの速さの上限(m/秒) */
  maxSpeedMps: number;
  /** 直前に残した点からこれ未満の点は残さない(記録時の間引き)。0 なら間引かない */
  minSpacingM: number;
}

/** 記録時(F-02): 精度 30m、秒速 4m、5m 間引き */
export const RECORDING_FILTER: Readonly<FilterOptions> = Object.freeze({
  maxAccuracyM: 30,
  maxSpeedMps: 4,
  minSpacingM: 5,
});

/** GPX 取り込み(F-05): 精度の情報がないことが多いので精度では除かない */
export const GPX_FILTER: Readonly<FilterOptions> = Object.freeze({
  maxSpeedMps: 4,
  minSpacingM: 5,
});

export type FilterVerdict = 'keep' | 'replace' | 'drop';

/**
 * 1 点ずつの判定。last は同じ続き番号で直前に残した点。
 * - 'replace': 同じ時刻の点で、精度がより良いので last と入れ替える
 */
export function judgePoint<P extends RawPoint>(
  p: P,
  last: P | undefined,
  opt: FilterOptions,
): FilterVerdict {
  if (
    opt.maxAccuracyM !== undefined &&
    p.accuracyM !== undefined &&
    p.accuracyM > opt.maxAccuracyM
  ) {
    return 'drop';
  }
  if (!last || last.part !== p.part) return 'keep';
  if (p.t <= last.t) {
    if (p.t < last.t) return 'drop';
    const better = (p.accuracyM ?? Infinity) < (last.accuracyM ?? Infinity);
    return better ? 'replace' : 'drop';
  }
  const d = dist(last, p);
  if (d / ((p.t - last.t) / 1000) > opt.maxSpeedMps) return 'drop';
  if (d < opt.minSpacingM) return 'drop';
  return 'keep';
}

/** 点の列を整理する(時刻の古い順に並んでいること) */
export function filterPoints<P extends RawPoint>(points: readonly P[], opt: FilterOptions): P[] {
  const out: P[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    const v = judgePoint(p, last, opt);
    if (v === 'keep') out.push(p);
    else if (v === 'replace') out[out.length - 1] = p;
  }
  return out;
}
