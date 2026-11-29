// 再計算の決定性(テスト方針書「そのほかの部品」)
import { describe, expect, it } from 'vitest';
import type { SegmentProgress } from '../model';
import { DEFAULT_MATCH_CONFIG } from '../match/config';
import { createGeometricMatcher } from '../match/matcher';
import { buildSegmentIndex } from '../match/segmentIndex';
import { crossroads, walkAlong } from '../testing/fixtures';
import type { RawPoint } from '../track/filter';
import { paintWalk } from './paint';
import { walkPasses } from './walkPasses';

const cfg = DEFAULT_MATCH_CONFIG;
const matcher = createGeometricMatcher(cfg);
const index = buildSegmentIndex(crossroads());

interface W {
  id: string;
  points: RawPoint[];
}

function recompute(walks: W[]) {
  const progress = new Map<string, SegmentProgress>();
  const newByWalk = new Map<string, string[]>();
  for (const w of walks) {
    const res = paintWalk(
      (id) => progress.get(id),
      (id) => index.get(id)?.lengthM,
      walkPasses(w.points, index, matcher, cfg),
      { id: w.id },
      cfg,
    );
    for (const [id, p] of res.updated) progress.set(id, p);
    newByWalk.set(w.id, res.newlyWalked);
  }
  return { progress, newByWalk };
}

const walks: W[] = [
  { id: 'a', points: walkAlong([[-100, 0], [80, 0]]) },
  { id: 'b', points: walkAlong([[0, -100], [0, 100]], { t0: 3_600_000 }) },
  { id: 'c', points: walkAlong([[0, 0], [100, 0]], { t0: 7_200_000 }) },
];

const sorted = (m: Map<string, SegmentProgress>) =>
  [...m.values()].sort((x, y) => (x.segmentId < y.segmentId ? -1 : 1));

describe('再計算の決定性', () => {
  it('同じ散歩の一式を同じ順に処理すれば、何回処理しても同じ結果', () => {
    expect(recompute(walks)).toEqual(recompute(walks));
  });

  it('順番を入れ替えても、通った部分と塗り済みかどうかは変わらない', () => {
    const fwd = sorted(recompute(walks).progress);
    const rev = sorted(recompute([...walks].reverse()).progress);
    expect(rev.map((p) => [p.segmentId, p.covered, p.walked])).toEqual(
      fwd.map((p) => [p.segmentId, p.covered, p.walked]),
    );
  });

  it('順番を入れ替えると firstWalkId と newSegmentIds だけが変わる', () => {
    const fwd = recompute(walks);
    const rev = recompute([...walks].reverse());
    expect(fwd.progress.get('E')!.firstWalkId).toBe('a');
    expect(rev.progress.get('E')!.firstWalkId).toBe('c');
    expect(fwd.newByWalk.get('c')).toEqual([]);
    expect(rev.newByWalk.get('c')).toEqual(['E']);
  });

  it('記録中に点を少しずつ渡しても、最後にまとめて渡したときと同じ結果', () => {
    // engine は点が届くたびに、散歩の前の状態から散歩の始めまでの点で作り直す
    const pts = walkAlong([[-100, 0], [100, 0]]);
    const whole = recompute([{ id: 'w', points: pts }]);
    const seen: string[] = [];
    for (let n = 5; n < pts.length + 5; n += 5) {
      const step = recompute([{ id: 'w', points: pts.slice(0, n) }]);
      for (const id of step.newByWalk.get('w')!) if (!seen.includes(id)) seen.push(id);
    }
    expect(seen).toEqual(whole.newByWalk.get('w'));
  });
});
