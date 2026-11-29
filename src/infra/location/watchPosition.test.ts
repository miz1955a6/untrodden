import { describe, expect, it } from 'vitest';
import type { Fix, LocationError } from './types';
import { WATCH_OPTIONS, watchPositionSource } from './watchPosition';

function fakeGeo() {
  const calls: { options?: PositionOptions }[] = [];
  let ok: PositionCallback | null = null;
  let ng: PositionErrorCallback | null | undefined = null;
  const cleared: number[] = [];
  const geo = {
    watchPosition(s: PositionCallback, e?: PositionErrorCallback | null, o?: PositionOptions) {
      ok = s;
      ng = e;
      calls.push({ options: o });
      return 7;
    },
    clearWatch: (id: number) => void cleared.push(id),
  } as unknown as Geolocation;
  return {
    geo,
    calls,
    cleared,
    send: (lng: number, lat: number, accuracy: number, timestamp: number) =>
      ok?.({
        coords: { longitude: lng, latitude: lat, accuracy },
        timestamp,
      } as GeolocationPosition),
    error: (code: number) => ng?.({ code, message: 'x' } as GeolocationPositionError),
  };
}

describe('watchPosition の入力', () => {
  it('高精度・再利用なし・20 秒で監視し、位置を Fix にして渡す', () => {
    const g = fakeGeo();
    const src = watchPositionSource(g.geo);
    const fixes: Fix[] = [];
    const errors: LocationError[] = [];
    src.start(
      (f) => fixes.push(f),
      (e) => errors.push(e),
    );
    src.start(
      () => undefined,
      () => undefined,
    ); // 二重には始めない
    expect(g.calls).toEqual([{ options: WATCH_OPTIONS }]);
    expect(WATCH_OPTIONS).toEqual({ enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 });
    g.send(0.001, 0.002, 12, 1000);
    expect(fixes).toEqual([{ lngLat: [0.001, 0.002], accuracyM: 12, t: 1000 }]);
    g.error(1);
    g.error(3);
    g.error(9);
    expect(errors.map((e) => e.code)).toEqual(['denied', 'timeout', 'unavailable']);
    src.stop();
    src.stop();
    expect(g.cleared).toEqual([7]);
  });

  it('位置情報が無い端末ではすぐ unavailable', () => {
    const errors: LocationError[] = [];
    watchPositionSource(undefined).start(
      () => undefined,
      (e) => errors.push(e),
    );
    expect(errors.map((e) => e.code)).toEqual(['unavailable']);
  });
});
