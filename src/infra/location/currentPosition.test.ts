import { describe, expect, it } from 'vitest';
import { currentPosition } from './currentPosition';

const position = {
  coords: { longitude: 0.001, latitude: 0.002, accuracy: 12 },
  timestamp: 1_000,
} as GeolocationPosition;

describe('現在地を 1 回取る', () => {
  it('取れたら Fix にして返す', async () => {
    const geo = { getCurrentPosition: (ok: PositionCallback) => ok(position) } as Geolocation;
    expect(await currentPosition(geo)).toEqual({ lngLat: [0.001, 0.002], accuracyM: 12, t: 1_000 });
  });

  it('拒否されたら denied で失敗する', async () => {
    const geo = {
      getCurrentPosition: (_ok: PositionCallback, ng?: PositionErrorCallback | null) =>
        ng?.({ code: 1, message: 'no' } as GeolocationPositionError),
    } as Geolocation;
    await expect(currentPosition(geo)).rejects.toMatchObject({ code: 'denied' });
  });

  it('位置情報の無い端末では unavailable', async () => {
    await expect(currentPosition(undefined)).rejects.toMatchObject({ code: 'unavailable' });
  });
});
