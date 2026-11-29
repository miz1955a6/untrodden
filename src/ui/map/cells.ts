// 区画の制覇(機能設計書 F-10)の地図用データ。IndexedDB を読み、core と同じ関数でマスの状態を求める
import type { CellState } from '../../core/stats/cells';
import { cellStates } from '../../core/stats/cells';
import { parseTileId, tileBounds } from '../../core/tiles/tiles';
import type { UntroddenDB } from '../../infra/db/db';

type Position = [number, number];

export interface CellFeature {
  type: 'Feature';
  id: string;
  properties: Omit<CellState, 'conqueredAt'> & { conqueredAt: number | null };
  geometry: { type: 'Polygon'; coordinates: Position[][] };
}

function square(id: string): Position[][] {
  const b = tileBounds(parseTileId(id));
  return [
    [
      [b.west, b.south],
      [b.east, b.south],
      [b.east, b.north],
      [b.west, b.north],
      [b.west, b.south],
    ],
  ];
}

export async function readCells(db: UntroddenDB) {
  const [segments, progress] = await Promise.all([
    db.segments.toArray(),
    db.segmentProgress.toArray(),
  ]);
  const byId = new Map(progress.map((p) => [p.segmentId, p]));
  const states = cellStates(segments, (id) => byId.get(id));
  const features: CellFeature[] = [...states.values()].map((c) => ({
    type: 'Feature',
    id: c.id,
    properties: { ...c, conqueredAt: c.conqueredAt ?? null },
    geometry: { type: 'Polygon', coordinates: square(c.id) },
  }));
  return { type: 'FeatureCollection' as const, features };
}

const md = (t: number) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
};

/** マスの吹き出しの中身 */
export function cellInfo(c: {
  total: number;
  walked: number;
  conquered: boolean;
  conqueredAt: number | null;
}): HTMLElement {
  const box = document.createElement('div');
  const title = document.createElement('strong');
  const detail = document.createElement('div');
  if (c.conquered) {
    title.textContent = c.conqueredAt ? `制覇 ${md(c.conqueredAt)}` : '制覇';
    detail.textContent = `このマスの ${c.total} 区間をすべて歩きました`;
  } else {
    title.textContent = `このマス ${c.walked} / ${c.total} 区間`;
    detail.textContent = `あと ${c.total - c.walked} 区間で制覇`;
  }
  box.append(title, detail);
  return box;
}
