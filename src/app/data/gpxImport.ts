// GPX の軌跡を取り込む散歩の形にする(F-05)。時刻の無い点は捨て、記録時と同じ整理(精度以外)をする
import { haversineM } from '../../core/geo/haversine';
import { createProjection } from '../../core/geo/projection';
import { walkSourceHash } from '../../core/gpx/write';
import type { Walk } from '../../core/model';
import { filterPoints, GPX_FILTER } from '../../core/track/filter';
import type { GpxTrack } from '../../infra/gpx/parse';
import { GpxError, parseGpx } from '../../infra/gpx/parse';
import type { ImportedWalk, PointIn } from '../../worker/engine.api';

export interface GpxCandidate {
  /** 取り込めないときは null(時刻の無い軌跡、点が 2 つ未満) */
  walk: ImportedWalk | null;
  name: string;
  startedAt: number | null;
  endedAt: number | null;
  distanceM: number;
  pointCount: number;
  /** 取り込めない理由 */
  reason?: string;
}

/** 開始時刻・点の数・最初と最後の座標から作る指紋(同じ GPX の二重取り込みを弾く) */
export function sourceHashOf(points: readonly PointIn[]): string {
  const f = points[0]!;
  const l = points[points.length - 1]!;
  const c = (p: PointIn) => `${p.lngLat[0].toFixed(6)},${p.lngLat[1].toFixed(6)}`;
  return `gpx1:${f.t}:${points.length}:${c(f)}:${c(l)}`;
}

export function toCandidate(track: GpxTrack, fallbackName: string): GpxCandidate {
  const name = track.name ?? fallbackName;
  const timed = track.segments.map((seg) =>
    seg.filter((p): p is { lngLat: PointIn['lngLat']; t: number } => p.t !== null),
  );
  const first = timed.flat()[0];
  if (!first) {
    return {
      walk: null,
      name,
      startedAt: null,
      endedAt: null,
      distanceM: 0,
      pointCount: 0,
      reason: '時刻が入っていないため取り込めません',
    };
  }
  const proj = createProjection(first.lngLat);
  const raw = timed
    .flatMap((seg, part) => seg.map((p) => ({ ...p, part, ...proj.toXY(p.lngLat) })))
    .sort((a, b) => a.t - b.t || a.part - b.part);
  const kept = filterPoints(raw, GPX_FILTER);
  // 空になった trkseg を詰めて、続き番号を 0 から振り直す
  const partMap = new Map<number, number>();
  const points: PointIn[] = kept.map((p, seq) => {
    if (!partMap.has(p.part)) partMap.set(p.part, partMap.size);
    return { seq, part: partMap.get(p.part)!, t: p.t, lngLat: p.lngLat };
  });
  let distanceM = 0;
  for (let i = 1; i < points.length; i++) {
    if (points[i]!.part === points[i - 1]!.part) {
      distanceM += haversineM(points[i - 1]!.lngLat, points[i]!.lngLat);
    }
  }
  const base = {
    name,
    startedAt: points[0]?.t ?? first.t,
    endedAt: points.at(-1)?.t ?? first.t,
    distanceM,
    pointCount: points.length,
  };
  if (points.length < 2) {
    return { ...base, walk: null, reason: '点が少なすぎるため取り込めません' };
  }
  return {
    ...base,
    walk: {
      source: 'gpx',
      gpxName: name,
      // このアプリが書き出した GPX は元の散歩の UUID で見分ける(点を整理し直すと指紋が変わりうるため)
      sourceHash: track.walkId ? walkSourceHash(track.walkId) : sourceHashOf(points),
      startedAt: points[0]!.t,
      endedAt: points.at(-1)!.t,
      points,
    },
  };
}

/**
 * もう取り込んである散歩。同じ GPX を取り込んだ散歩か、このアプリが書き出した GPX の元の散歩。
 * 無ければ null(engine の importWalks も同じ基準で弾く)
 */
export function alreadyImported(c: GpxCandidate, walks: readonly Walk[]): Walk | null {
  const h = c.walk?.sourceHash;
  if (!h) return null;
  return (
    walks.find((w) => !w.deletedAt && (w.sourceHash === h || walkSourceHash(w.id) === h)) ?? null
  );
}

/** 時間が重なる既存の散歩(B-03)。無ければ null */
export function overlapping(c: GpxCandidate, walks: readonly Walk[]): Walk | null {
  if (c.startedAt === null || c.endedAt === null) return null;
  return (
    walks.find(
      (w) =>
        !w.deletedAt && w.startedAt <= c.endedAt! && (w.endedAt ?? w.startedAt) >= c.startedAt!,
    ) ?? null
  );
}

/** ファイルの中身を読み、軌跡ごとの候補にする。GPX でなければ GpxError */
export function readGpxFile(text: string, fileName: string): GpxCandidate[] {
  const tracks = parseGpx(text);
  if (tracks.length === 0) throw new GpxError('軌跡が入っていません');
  return tracks.map((t, i) =>
    toCandidate(t, tracks.length > 1 ? `${fileName} (${i + 1})` : fileName),
  );
}

export { GpxError };
