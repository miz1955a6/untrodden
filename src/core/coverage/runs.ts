import type { Interval } from '../model';
import type { MatchConfig } from '../match/config';
import type { Hit } from '../match/matcher';
import type { Sample } from '../match/sample';
import type { SegmentIndex } from '../match/segmentIndex';

/** 1 つの区間に続けて当てはまった測点の並びから作った、通った部分 */
export interface Pass {
  segmentId: string;
  interval: Interval;
  /** 並びの最後の測点の時刻 */
  endT: number;
}

type RunConfig = Pick<
  MatchConfig,
  | 'runBreakMisses'
  | 'runBreakJumpM'
  | 'minRunSamples'
  | 'shortRunSegmentM'
  | 'minRunSamplesShort'
  | 'endSnapM'
  | 'sampleSpacingM'
>;

interface OpenRun {
  chain: number;
  count: number;
  sMin: number;
  sMax: number;
  lastS: number;
  /** 最後に当てはまった測点の番号 */
  lastSample: number;
  endT: number;
}

/**
 * 当てはめの結果を「並び」にまとめ、通った部分にする
 * (塗り判定アルゴリズム仕様書「通った部分の積み上げと塗る規則」1〜2)。
 * 返す順は並びが終わった時刻の順(同時刻は区間 ID 順)
 */
export function hitsToPasses(
  samples: readonly Sample[],
  hits: readonly Hit[],
  index: SegmentIndex,
  cfg: RunConfig,
): Pass[] {
  const bySample = new Map<number, Hit[]>();
  for (const h of hits) {
    const list = bySample.get(h.sample);
    if (list) list.push(h);
    else bySample.set(h.sample, [h]);
  }

  const passes: Pass[] = [];
  const open = new Map<string, OpenRun>();

  const close = (segmentId: string, run: OpenRun) => {
    open.delete(segmentId);
    const seg = index.get(segmentId);
    if (!seg) return;
    const min = seg.lengthM < cfg.shortRunSegmentM ? cfg.minRunSamplesShort : cfg.minRunSamples;
    if (run.count < min) return; // 一瞬かすっただけの道は塗らない
    const pad = cfg.sampleSpacingM / 2;
    let a = run.sMin - pad;
    let b = run.sMax + pad;
    // 端の近くまで来ていたら端まで延ばす(交差点で曲がると端が欠けやすいため)
    if (a <= cfg.endSnapM) a = 0;
    if (seg.lengthM - b <= cfg.endSnapM) b = seg.lengthM;
    passes.push({ segmentId, interval: [Math.max(0, a), Math.min(seg.lengthM, b)], endT: run.endT });
  };

  samples.forEach((p, i) => {
    // 続き番号が変わったら(または補間しない間を挟んだら)すべての並びを切る
    for (const [id, run] of open) if (run.chain !== p.chain) close(id, run);

    const here = bySample.get(i) ?? [];
    const hitIds = new Set<string>();
    for (const h of here) {
      hitIds.add(h.segmentId);
      const run = open.get(h.segmentId);
      if (run && Math.abs(h.s - run.lastS) < cfg.runBreakJumpM) {
        run.count++;
        run.sMin = Math.min(run.sMin, h.s);
        run.sMax = Math.max(run.sMax, h.s);
        run.lastS = h.s;
        run.lastSample = i;
        run.endT = p.t;
        continue;
      }
      if (run) close(h.segmentId, run); // s が飛んだら別の並び
      open.set(h.segmentId, {
        chain: p.chain,
        count: 1,
        sMin: h.s,
        sMax: h.s,
        lastS: h.s,
        lastSample: i,
        endT: p.t,
      });
    }
    // 当てはまらない測点が続いたら切る
    for (const [id, run] of open) {
      if (!hitIds.has(id) && i - run.lastSample >= cfg.runBreakMisses) close(id, run);
    }
  });
  for (const [id, run] of [...open]) close(id, run);

  return passes.sort((a, b) => a.endT - b.endT || cmp(a.segmentId, b.segmentId));
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
