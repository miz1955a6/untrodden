// 現在地を 1 回だけ取る(初回設定の位置情報の許可と、自宅の位置の初期値)
import type { Fix, LocationError } from './types';
import { toFix, toLocationError, WATCH_OPTIONS } from './watchPosition';

export function currentPosition(
  geo: Geolocation | undefined = globalThis.navigator?.geolocation,
): Promise<Fix> {
  return new Promise((resolve, reject: (e: LocationError) => void) => {
    if (!geo) {
      reject({ code: 'unavailable', message: 'この端末では位置情報を使えません' });
      return;
    }
    geo.getCurrentPosition(
      (p) => resolve(toFix(p)),
      (e) => reject(toLocationError(e)),
      WATCH_OPTIONS,
    );
  });
}
