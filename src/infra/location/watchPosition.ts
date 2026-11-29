// 画面をつけたまま位置を受け取る(F-02「開始」): 高精度、古い位置の再利用なし、応答待ち 20 秒
import type { Fix, LocationError, LocationErrorCode, LocationSource } from './types';

export const WATCH_OPTIONS: PositionOptions = Object.freeze({
  enableHighAccuracy: true,
  maximumAge: 0,
  timeout: 20_000,
});

const CODES: Record<number, LocationErrorCode> = { 1: 'denied', 2: 'unavailable', 3: 'timeout' };

export function toFix(p: GeolocationPosition): Fix {
  return {
    lngLat: [p.coords.longitude, p.coords.latitude],
    accuracyM: p.coords.accuracy,
    t: p.timestamp,
  };
}

export function toLocationError(e: GeolocationPositionError): LocationError {
  return { code: CODES[e.code] ?? 'unavailable', message: e.message };
}

/** navigator.geolocation の watchPosition による入力 */
export function watchPositionSource(
  geo: Geolocation | undefined = globalThis.navigator?.geolocation,
): LocationSource {
  let watchId: number | null = null;
  return {
    start(onFix, onError) {
      if (!geo) {
        onError({ code: 'unavailable', message: 'この端末では位置情報を使えません' });
        return;
      }
      if (watchId !== null) return;
      watchId = geo.watchPosition(
        (p) => onFix(toFix(p)),
        (e) => onError(toLocationError(e)),
        WATCH_OPTIONS,
      );
    },
    stop() {
      if (watchId !== null && geo) geo.clearWatch(watchId);
      watchId = null;
    },
  };
}
