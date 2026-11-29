import type { MatchConfig } from './config';
import { MATCH_VERSION } from './config';
import type { Sample } from './sample';
import type { LocalSegment, SegmentIndex } from './segmentIndex';

/** 測点 1 つが区間に当てはまったこと */
export interface Hit {
  /** 測点の番号(samples の添字) */
  sample: number;
  segmentId: string;
  /** 区間の始点からの位置(m) */
  s: number;
  /** 測点と足の距離(m) */
  d: number;
}

/**
 * 当てはめ方の継ぎ目(機能設計書「拡張への備え」)。差し替えたら version を上げる。
 * 通った部分の合併・通過率・塗りは Matcher の外(core/coverage)にある
 */
export interface Matcher {
  readonly version: number;
  match(samples: readonly Sample[], index: SegmentIndex): Hit[];
}

type GeoConfig = Pick<
  MatchConfig,
  'searchRadiusMinM' | 'searchRadiusMaxM' | 'maxAngleDeg' | 'endOvershootM' | 'tieMarginM'
>;

/** 幾何的な当てはめ(塗り判定アルゴリズム仕様書「道への当てはめ」) */
export function createGeometricMatcher(cfg: GeoConfig): Matcher {
  const cosMax = Math.cos((cfg.maxAngleDeg * Math.PI) / 180);
  return {
    version: MATCH_VERSION,
    match(samples, index) {
      const hits: Hit[] = [];
      samples.forEach((p, i) => {
        if (!p.heading) return;
        const r = Math.min(cfg.searchRadiusMaxM, Math.max(cfg.searchRadiusMinM, p.accuracyM));
        const passed: Hit[] = [];
        for (const seg of index.search(p.x, p.y, r)) {
          const f = footOn(seg, p, cfg.endOvershootM);
          if (!f || f.d > r) continue;
          // 道は向きを持たないので 0〜90° に折り返す(|cos θ| ≥ cos 45°)
          if (Math.abs(f.dirX * p.heading.x + f.dirY * p.heading.y) < cosMax) continue;
          passed.push({ sample: i, segmentId: seg.id, s: f.s, d: f.d });
        }
        if (passed.length === 0) return;
        const best = Math.min(...passed.map((h) => h.d));
        for (const h of passed) if (h.d - best <= cfg.tieMarginM) hits.push(h);
      });
      return hits;
    },
  };
}

interface Foot {
  d: number;
  s: number;
  dirX: number;
  dirY: number;
}

/**
 * 区間の形の各辺に垂線を下ろし、一番近い足を採る。
 * 足が区間の端から overshoot を超えてはみ出すなら null(s は 0〜長さに収める)
 */
export function footOn(
  seg: LocalSegment,
  p: { x: number; y: number },
  overshoot: number,
): Foot | null {
  const n = seg.points.length - 1;
  let best: (Foot & { outside: boolean }) | null = null;
  for (let i = 0; i < n; i++) {
    const a = seg.points[i]!;
    const b = seg.points[i + 1]!;
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const len = Math.hypot(vx, vy);
    if (len === 0) continue;
    const ux = vx / len;
    const uy = vy / len;
    const raw = (p.x - a.x) * ux + (p.y - a.y) * uy;
    // 内側の辺は辺の上に収める。最初と最後の辺だけ端から overshoot まではみ出してよい
    const lo = i === 0 ? -overshoot : 0;
    const hi = i === n - 1 ? len + overshoot : len;
    const along = Math.min(Math.max(raw, lo), hi);
    const d = Math.hypot(p.x - (a.x + ux * along), p.y - (a.y + uy * along));
    if (!best || d < best.d) {
      const s = Math.min(Math.max(seg.cum[i]! + along, 0), seg.lengthM);
      best = { d, s, dirX: ux, dirY: uy, outside: raw < lo || raw > hi };
    }
  }
  // 一番近いのが「端から overshoot を超えた先」なら、行き止まりの先や曲がった先の別の道とみなす
  if (!best || best.outside) return null;
  return { d: best.d, s: best.s, dirX: best.dirX, dirY: best.dirY };
}
