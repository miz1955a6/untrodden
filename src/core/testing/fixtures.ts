// テスト用の手作りの道路網と軌跡(テスト方針書「手作りの道路網」)。座標は局所平面(m)で、実在の場所ではない
import type { RawPoint } from '../track/filter';
import type { LocalSegment } from '../match/segmentIndex';

export function seg(id: string, pts: [number, number][]): LocalSegment {
  const points = pts.map(([x, y]) => ({ x, y }));
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(
      cum[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y),
    );
  }
  return { id, points, cum, lengthM: cum[cum.length - 1]! };
}

/** 十字路: 原点で交わる東西と南北の道。区間は 4 本で各 100m */
export const crossroads = () => [
  seg('W', [
    [-100, 0],
    [0, 0],
  ]),
  seg('E', [
    [0, 0],
    [100, 0],
  ]),
  seg('S', [
    [0, -100],
    [0, 0],
  ]),
  seg('N', [
    [0, 0],
    [0, 100],
  ]),
];

/** 10m 離れて並ぶ 2 本の道(各 100m) */
export const parallelRoads = () => [
  seg('A', [
    [0, 0],
    [100, 0],
  ]),
  seg('B', [
    [0, 10],
    [100, 10],
  ]),
];

export interface WalkOptions {
  /** 秒速(m) */
  speed?: number;
  /** 点の間隔(m) */
  stepM?: number;
  accuracyM?: number;
  t0?: number;
  part?: number;
  /** 進行方向に直交する揺れ(m)。i 番目の点に offset(i) を足す */
  offset?: (i: number) => number;
}

/** 折れ線に沿って一定の速さで歩いた点の列を作る */
export function walkAlong(path: [number, number][], opt: WalkOptions = {}): RawPoint[] {
  const { speed = 1.2, stepM = 6, accuracyM = 8, t0 = 0, part = 0, offset } = opt;
  const out: RawPoint[] = [];
  let travelled = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const [ax, ay] = path[i]!;
    const [bx, by] = path[i + 1]!;
    const len = Math.hypot(bx - ax, by - ay);
    const ux = (bx - ax) / len;
    const uy = (by - ay) / len;
    const n = Math.max(1, Math.round(len / stepM));
    for (let k = i === 0 ? 0 : 1; k <= n; k++) {
      const along = (len * k) / n;
      const off = offset ? offset(out.length) : 0;
      out.push({
        x: ax + ux * along - uy * off,
        y: ay + uy * along + ux * off,
        t: t0 + ((travelled + along) / speed) * 1000,
        part,
        accuracyM,
      });
    }
    travelled += len;
  }
  return out;
}
