import { describe, expect, it } from 'vitest';
import type { Walk } from '../../core/model';
import type { GpxTrack } from '../../infra/gpx/parse';
import { alongFirstStreet } from '../../worker/testing/world';
import { alreadyImported, overlapping, sourceHashOf, toCandidate } from './gpxImport';

const T0 = Date.UTC(2026, 0, 2, 3, 0, 0);
const track = (): GpxTrack => {
  const pts = alongFirstStreet().map((p) => ({ lngLat: p.lngLat, t: T0 + p.t }));
  const half = Math.floor(pts.length / 2);
  return { name: null, segments: [pts.slice(0, half), pts.slice(half)] };
};

describe('GPX の軌跡を取り込む形にする', () => {
  it('trkseg を続き番号にし、通し番号を振り、指紋を付ける', () => {
    const c = toCandidate(track(), 'walk.gpx');
    expect(c.name).toBe('walk.gpx');
    expect(c.walk!.source).toBe('gpx');
    expect(c.walk!.gpxName).toBe('walk.gpx');
    const pts = c.walk!.points;
    expect(pts.map((p) => p.seq)).toEqual(pts.map((_, i) => i));
    expect(new Set(pts.map((p) => p.part))).toEqual(new Set([0, 1]));
    expect(c.startedAt).toBe(T0);
    expect(c.distanceM).toBeGreaterThan(400);
    expect(c.walk!.sourceHash).toBe(sourceHashOf(pts));
  });

  it('5m 未満の点と速すぎる点は除く', () => {
    const t = track();
    const p0 = t.segments[0]![0]!;
    t.segments[0]!.splice(1, 0, { lngLat: [p0.lngLat[0] + 0.00001, p0.lngLat[1]], t: p0.t! + 1 });
    t.segments[0]!.splice(2, 0, { lngLat: [p0.lngLat[0] + 0.01, p0.lngLat[1]], t: p0.t! + 2 });
    expect(toCandidate(t, 'x').pointCount).toBe(toCandidate(track(), 'x').pointCount);
  });

  it('時刻の無い軌跡と点が少なすぎる軌跡は取り込まない', () => {
    const noTime = toCandidate({ name: 'a', segments: [[{ lngLat: [0, 0], t: null }]] }, 'f');
    expect(noTime.walk).toBeNull();
    expect(noTime.reason).toMatch(/時刻/);
    const one = toCandidate({ name: 'b', segments: [[{ lngLat: [0, 0], t: 1 }]] }, 'f');
    expect(one.walk).toBeNull();
    expect(one.reason).toMatch(/少なすぎる/);
  });

  it('このアプリが書き出した GPX は、指紋の代わりに元の散歩の UUID を使う', () => {
    const c = toCandidate({ ...track(), walkId: 'w-1' }, 'x');
    expect(c.walk!.sourceHash).toBe('walk:w-1');
  });

  it('取り込み済みの散歩を見つける(同じ GPX、書き出した元の散歩。削除したものは除く)', () => {
    const gpxC = toCandidate(track(), 'x');
    const exported = toCandidate({ ...track(), walkId: 'w-1' }, 'x');
    const w = (id: string, sourceHash?: string, deletedAt?: number) =>
      ({ id, sourceHash, deletedAt }) as Walk;
    expect(alreadyImported(gpxC, [w('a', gpxC.walk!.sourceHash)])?.id).toBe('a');
    expect(alreadyImported(gpxC, [w('a', gpxC.walk!.sourceHash, 1)])).toBeNull();
    expect(alreadyImported(exported, [w('w-1')])?.id).toBe('w-1');
    expect(alreadyImported(exported, [w('w-1', undefined, 1)])).toBeNull();
    // 書き出した GPX を取り込んだ散歩も、もう一度は取り込まない
    expect(alreadyImported(exported, [w('b', 'walk:w-1')])?.id).toBe('b');
    expect(alreadyImported(gpxC, [w('w-1')])).toBeNull();
  });

  it('時間が重なる散歩を見つける(削除したものは除く)', () => {
    const c = toCandidate(track(), 'x');
    const w = (startedAt: number, endedAt: number, deletedAt?: number) =>
      ({ id: `${startedAt}`, startedAt, endedAt, deletedAt }) as Walk;
    expect(overlapping(c, [w(T0 - 10, T0 + 10)])?.id).toBe(`${T0 - 10}`);
    expect(overlapping(c, [w(T0 - 10, T0 + 10, 1)])).toBeNull();
    expect(overlapping(c, [w(c.endedAt! + 1, c.endedAt! + 2)])).toBeNull();
    expect(overlapping({ ...c, startedAt: null }, [w(T0, T0)])).toBeNull();
  });
});

describe('GPX ファイルを読む', () => {
  it('軌跡が無ければ GpxError、複数あれば番号を付ける', async () => {
    const { DOMParser } = await import('@xmldom/xmldom');
    globalThis.DOMParser = DOMParser as unknown as typeof globalThis.DOMParser;
    const { readGpxFile, GpxError } = await import('./gpxImport');
    expect(() => readGpxFile('<gpx></gpx>', 'a.gpx')).toThrow(GpxError);
    const seg = '<trkseg><trkpt lat="0" lon="0"><time>2026-01-01T00:00:00Z</time></trkpt></trkseg>';
    const cs = readGpxFile(`<gpx><trk>${seg}</trk><trk>${seg}</trk></gpx>`, 'a.gpx');
    expect(cs.map((c) => c.name)).toEqual(['a.gpx (1)', 'a.gpx (2)']);
  });
});
