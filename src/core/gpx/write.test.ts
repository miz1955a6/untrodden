import { describe, expect, it } from 'vitest';
import type { TrackPoint, Walk } from '../model';
import { GPX_NS, gpxFileName, walkSourceHash, walkToGpx } from './write';

const walk: Walk = {
  id: 'w1',
  source: 'live',
  status: 'done',
  startedAt: Date.UTC(2026, 0, 2, 3, 4, 5),
  distanceM: 10,
  gapMs: 0,
  pointCount: 3,
  newSegmentIds: [],
  updatedAt: 0,
};

const pt = (seq: number, part: number, lng: number): TrackPoint => ({
  walkId: 'w1',
  seq,
  part,
  t: walk.startedAt + seq * 1000,
  lngLat: [lng, 0.001],
});

describe('GPX の書き出し', () => {
  it('続き番号ごとに trkseg を分け、seq の順に並べる', () => {
    const gpx = walkToGpx(walk, [pt(2, 1, 0.003), pt(0, 0, 0.001), pt(1, 0, 0.002)]);
    expect(gpx.match(/<trkseg>/g)).toHaveLength(2);
    const lons = [...gpx.matchAll(/lon="([\d.]+)"/g)].map((m) => m[1]);
    expect(lons).toEqual(['0.0010000', '0.0020000', '0.0030000']);
    expect(gpx).toContain('<time>2026-01-02T03:04:05.000Z</time>');
  });

  it('名前の日時は端末の時刻で、秒より細かい値を出さない', () => {
    const t = new Date(2026, 10, 29, 7, 2, 33).getTime();
    const gpx = walkToGpx({ ...walk, startedAt: t }, []);
    expect(gpx).toContain('<name>散歩 2026-11-29 07:02</name>');
  });

  it('取り込んだ散歩は元の名前を使い、記号を逃がす', () => {
    const gpx = walkToGpx({ ...walk, gpxName: 'A & B <朝>' }, []);
    expect(gpx).toContain('<name>A &amp; B &lt;朝&gt;</name>');
    expect(gpx).not.toContain('<trkseg>');
  });

  it('散歩の UUID を拡張に入れる(取り込み直したときに同じ散歩だと分かるように)', () => {
    const gpx = walkToGpx({ ...walk, id: 'a"b' }, [pt(0, 0, 0.001)]);
    expect(gpx).toContain(`<extensions><walk xmlns="${GPX_NS}" id="a&quot;b"/></extensions>`);
    expect(gpx.indexOf('<extensions>')).toBeLessThan(gpx.indexOf('<trkseg>'));
    expect(walkSourceHash('w1')).toBe('walk:w1');
  });

  it('ファイル名は端末の時刻の日付と時分', () => {
    const t = new Date(2026, 10, 29, 7, 2).getTime();
    expect(gpxFileName(t)).toBe('untrodden-2026-11-29-0702.gpx');
  });
});
