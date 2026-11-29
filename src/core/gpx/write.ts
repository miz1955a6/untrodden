// GPX 1.1 で 1 つの散歩を書き出す(S-04「GPX で書き出す」)。続き番号ごとに trkseg を分ける
import type { TrackPoint, Walk } from '../model';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 書き出した GPX に散歩の UUID を入れる拡張の名前空間 */
export const GPX_NS = 'https://miz1955a6.github.io/untrodden/gpx/1';

/**
 * 散歩の UUID から作る指紋。書き出した GPX をこのアプリに取り込み直したとき、
 * 元の散歩(アプリで記録したもの、GPX から取り込んだもの)と同じものだと分かるようにする
 */
export const walkSourceHash = (walkId: string) => `walk:${walkId}`;

const iso = (t: number) => new Date(t).toISOString();
const pad = (n: number) => String(n).padStart(2, '0');

/** 名前に使う端末の時刻(例: 2026-11-29 07:02)。取り込み一覧や他のアプリで読みやすいように */
const localDateTime = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export function walkToGpx(walk: Walk, points: readonly TrackPoint[]): string {
  const parts = new Map<number, TrackPoint[]>();
  for (const p of [...points].sort((a, b) => a.seq - b.seq)) {
    const list = parts.get(p.part);
    if (list) list.push(p);
    else parts.set(p.part, [p]);
  }
  const name = walk.gpxName ?? `散歩 ${localDateTime(walk.startedAt)}`;
  const segs = [...parts.values()].map((pts) =>
    [
      '    <trkseg>',
      ...pts.map(
        (p) =>
          `      <trkpt lat="${p.lngLat[1].toFixed(7)}" lon="${p.lngLat[0].toFixed(7)}"><time>${iso(p.t)}</time></trkpt>`,
      ),
      '    </trkseg>',
    ].join('\n'),
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="untrodden" xmlns="http://www.topografix.com/GPX/1/1">',
    `  <metadata><time>${iso(walk.startedAt)}</time></metadata>`,
    '  <trk>',
    `    <name>${esc(name)}</name>`,
    `    <extensions><walk xmlns="${GPX_NS}" id="${esc(walk.id)}"/></extensions>`,
    ...segs,
    '  </trk>',
    '</gpx>',
    '',
  ].join('\n');
}

/** 書き出すファイルの名前(例: untrodden-2026-11-29-0702.gpx。日時は端末の時刻) */
export function gpxFileName(startedAt: number): string {
  const d = new Date(startedAt);
  const p = (n: number) => String(n).padStart(2, '0');
  return `untrodden-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.gpx`;
}
