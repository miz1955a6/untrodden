// GPX の文字列を軌跡に分ける(F-05)。trk ごとに 1 つ、trkseg ごとに区切る。座標と時刻だけを読む
import type { LngLat } from '../../core/geo/haversine';
import { GPX_NS } from '../../core/gpx/write';

export interface GpxPoint {
  lngLat: LngLat;
  /** 時刻が無ければ null */
  t: number | null;
}

export interface GpxTrack {
  name: string | null;
  /** このアプリが書き出した GPX なら元の散歩の UUID。他のアプリの GPX には無い */
  walkId?: string;
  segments: GpxPoint[][];
}

export class GpxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GpxError';
  }
}

type Parser = { parseFromString(text: string, type: string): Document };

const byTag = (el: Element | Document, tag: string) => Array.from(el.getElementsByTagName(tag));

function readPoint(el: Element): GpxPoint | null {
  const lat = Number(el.getAttribute('lat'));
  const lon = Number(el.getAttribute('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return null;
  }
  const time = byTag(el, 'time')[0]?.textContent?.trim();
  const t = time ? Date.parse(time) : NaN;
  return { lngLat: [lon, lat], t: Number.isFinite(t) ? t : null };
}

/** 読めなければ GpxError を投げる。点の無い trk は返さない */
export function parseGpx(text: string, parser: Parser = new globalThis.DOMParser()): GpxTrack[] {
  let doc: Document;
  try {
    doc = parser.parseFromString(text, 'application/xml');
  } catch {
    throw new GpxError('GPX として読めません');
  }
  if (!doc?.documentElement || doc.documentElement.nodeName !== 'gpx') {
    throw new GpxError('GPX として読めません');
  }
  if (byTag(doc, 'parsererror').length > 0) throw new GpxError('GPX として読めません');
  const tracks: GpxTrack[] = [];
  for (const trk of byTag(doc, 'trk')) {
    const name = byTag(trk, 'name')[0]?.textContent?.trim() || null;
    const walkId = trk.getElementsByTagNameNS(GPX_NS, 'walk')[0]?.getAttribute('id') || null;
    const segments = byTag(trk, 'trkseg')
      .map((seg) => byTag(seg, 'trkpt').flatMap((p) => readPoint(p) ?? []))
      .filter((s) => s.length > 0);
    if (segments.length > 0) tracks.push({ name, ...(walkId ? { walkId } : {}), segments });
  }
  return tracks;
}
