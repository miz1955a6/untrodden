import { DOMParser } from '@xmldom/xmldom';
import { describe, expect, it } from 'vitest';
import { walkToGpx } from '../../core/gpx/write';
import type { Walk } from '../../core/model';
import { GpxError, parseGpx } from './parse';

const parser = new DOMParser() as unknown as globalThis.DOMParser;

const gpx = (body: string) =>
  `<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">${body}</gpx>`;

describe('GPX の読み込み', () => {
  it('trk ごとに分け、trkseg ごとに区切り、時刻を読む', () => {
    const tracks = parseGpx(
      gpx(`
      <trk><name>朝の散歩</name>
        <trkseg>
          <trkpt lat="0.001" lon="0.002"><ele>3</ele><time>2026-01-02T03:04:05Z</time></trkpt>
          <trkpt lat="0.0011" lon="0.0021"><time>2026-01-02T03:04:10Z</time></trkpt>
        </trkseg>
        <trkseg><trkpt lat="0.002" lon="0.003"></trkpt></trkseg>
      </trk>
      <trk><trkseg></trkseg></trk>`),
      parser,
    );
    expect(tracks).toHaveLength(1);
    expect(tracks[0]!.name).toBe('朝の散歩');
    expect(tracks[0]!.segments).toEqual([
      [
        { lngLat: [0.002, 0.001], t: Date.UTC(2026, 0, 2, 3, 4, 5) },
        { lngLat: [0.0021, 0.0011], t: Date.UTC(2026, 0, 2, 3, 4, 10) },
      ],
      [{ lngLat: [0.003, 0.002], t: null }],
    ]);
  });

  it('座標のおかしい点は飛ばし、名前の無い trk は null', () => {
    const tracks = parseGpx(
      gpx(
        `<trk><trkseg><trkpt lat="91" lon="0"/><trkpt lat="x" lon="0"/><trkpt lat="0" lon="0"/></trkseg></trk>`,
      ),
      parser,
    );
    expect(tracks).toEqual([{ name: null, segments: [[{ lngLat: [0, 0], t: null }]] }]);
  });

  it('このアプリが書き出した GPX は元の散歩の UUID を読む', () => {
    const walk: Walk = {
      id: 'walk-uuid-1',
      source: 'live',
      status: 'done',
      startedAt: Date.UTC(2026, 0, 2, 3, 4, 5),
      distanceM: 0,
      gapMs: 0,
      pointCount: 1,
      newSegmentIds: [],
      updatedAt: 0,
    };
    const text = walkToGpx(walk, [
      { walkId: walk.id, seq: 0, part: 0, t: walk.startedAt, lngLat: [0.002, 0.001] },
    ]);
    expect(parseGpx(text, parser)[0]!.walkId).toBe('walk-uuid-1');
    // 他のアプリの GPX には無い
    const other = parseGpx(gpx('<trk><trkseg><trkpt lat="0" lon="0"/></trkseg></trk>'), parser);
    expect(other[0]!.walkId).toBeUndefined();
  });

  it('GPX でなければ GpxError', () => {
    expect(() => parseGpx('<kml></kml>', parser)).toThrow(GpxError);
    expect(() => parseGpx('', parser)).toThrow(GpxError);
  });
});
