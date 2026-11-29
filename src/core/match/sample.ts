import type { XY } from '../geo/projection';
import { dist } from '../geo/projection';
import type { RawPoint } from '../track/filter';
import type { MatchConfig } from './config';

/** 測点。軌跡の点の間を細かく補った点で、当てはめの単位 */
export interface Sample extends XY {
  t: number;
  /** 両端の点の悪いほうの精度 */
  accuracyM: number;
  /** 進行方向の単位ベクトル。決められなければ null(当てはめない) */
  heading: XY | null;
  /** 途切れずにつながっているまとまりの番号。続き番号が変わるか、補間しない間があると変わる */
  chain: number;
}

type SampleConfig = Pick<
  MatchConfig,
  'sampleSpacingM' | 'maxInterpolateGapM' | 'headingBaseM' | 'defaultAccuracyM'
>;

/**
 * 軌跡の点(整理済み、時刻順)から測点を作る(塗り判定アルゴリズム仕様書「補間」)。
 * 同じ続き番号の隣り合う 2 点の間を sampleSpacingM 以下の間隔で等分し、
 * maxInterpolateGapM を超える間は補間せず途切れとして扱う
 */
export function makeSamples(points: readonly RawPoint[], cfg: SampleConfig): Sample[] {
  const chains = splitChains(points, cfg.maxInterpolateGapM);
  const out: Sample[] = [];
  chains.forEach((chain, chainNo) => {
    const acc = (p: RawPoint) => p.accuracyM ?? cfg.defaultAccuracyM;
    for (let i = 0; i < chain.length; i++) {
      const p = chain[i]!;
      const q = chain[i + 1];
      if (!q) {
        // まとまりの最後の点
        const heading = chain.length > 1 ? headingAt(chain, i - 1, cfg.headingBaseM) : null;
        out.push({ x: p.x, y: p.y, t: p.t, accuracyM: acc(p), heading, chain: chainNo });
        break;
      }
      const heading = headingAt(chain, i, cfg.headingBaseM);
      const n = Math.max(1, Math.ceil(dist(p, q) / cfg.sampleSpacingM));
      const accuracyM = Math.max(acc(p), acc(q));
      for (let k = 0; k < n; k++) {
        const u = k / n;
        out.push({
          x: p.x + (q.x - p.x) * u,
          y: p.y + (q.y - p.y) * u,
          t: p.t + (q.t - p.t) * u,
          accuracyM,
          heading,
          chain: chainNo,
        });
      }
    }
  });
  return out;
}

/** 続き番号の変わり目と、補間しない大きな間でまとまりに分ける */
function splitChains(points: readonly RawPoint[], maxGapM: number): RawPoint[][] {
  const chains: RawPoint[][] = [];
  let cur: RawPoint[] = [];
  for (const p of points) {
    const prev = cur[cur.length - 1];
    if (prev && (prev.part !== p.part || dist(prev, p) > maxGapM)) {
      chains.push(cur);
      cur = [];
    }
    cur.push(p);
  }
  if (cur.length) chains.push(cur);
  return chains;
}

/**
 * 点 i と i+1 の間の進行方向。前後に 1 点ずつ広げ、baseM 以上離れた点の対から求める
 * (立ち止まったときのぶれで方向が乱れるのを防ぐ)
 */
function headingAt(chain: readonly RawPoint[], i: number, baseM: number): XY | null {
  let a = i;
  let b = i + 1;
  let back = true;
  while (dist(chain[a]!, chain[b]!) < baseM) {
    const canBack = a > 0;
    const canFwd = b < chain.length - 1;
    if (!canBack && !canFwd) return null;
    if ((back && canBack) || !canFwd) a--;
    else b++;
    back = !back;
  }
  const pa = chain[a]!;
  const pb = chain[b]!;
  const d = dist(pa, pb);
  return { x: (pb.x - pa.x) / d, y: (pb.y - pa.y) / d };
}
