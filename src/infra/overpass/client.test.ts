import { describe, expect, it } from 'vitest';
import { fetchTileOsm, OverpassError, RETRY_DELAYS_MS } from './client';
import { DEFAULT_OVERPASS_ENDPOINT } from './query';

const TILE = '15/16384/16383';

function fakeFetch(statuses: (number | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const s = statuses[Math.min(calls.length - 1, statuses.length - 1)]!;
    if (s instanceof Error) throw s;
    return new Response(s === 200 ? '{"elements":[]}' : 'error', { status: s });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

function fakeSleep() {
  const waits: number[] = [];
  return { waits, sleep: async (ms: number) => void waits.push(ms) };
}

describe('Overpass からの取得', () => {
  it('POST で data= に問い合わせを入れ、本文を ArrayBuffer のまま返す', async () => {
    const f = fakeFetch([200]);
    const body = await fetchTileOsm(TILE, { fetch: f.fn });
    expect(new TextDecoder().decode(body)).toBe('{"elements":[]}');
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.url).toBe(DEFAULT_OVERPASS_ENDPOINT);
    expect(f.calls[0]!.init.method).toBe('POST');
    const sent = new URLSearchParams(String(f.calls[0]!.init.body));
    expect(sent.get('data')).toContain('[out:json][timeout:60];');
  });

  it('429 と 504 は 5 秒・15 秒空けて 2 回までやり直す', async () => {
    const f = fakeFetch([429, 504, 200]);
    const s = fakeSleep();
    await fetchTileOsm(TILE, { fetch: f.fn, sleep: s.sleep });
    expect(f.calls).toHaveLength(3);
    expect(s.waits).toEqual([...RETRY_DELAYS_MS]);
    expect(s.waits).toEqual([5_000, 15_000]);
  });

  it('3 回とも混雑なら busy で失敗する', async () => {
    const f = fakeFetch([429]);
    const s = fakeSleep();
    const err = await fetchTileOsm(TILE, { fetch: f.fn, sleep: s.sleep }).catch((e) => e);
    expect(err).toBeInstanceOf(OverpassError);
    expect(err).toMatchObject({ kind: 'busy', status: 429 });
    expect(f.calls).toHaveLength(3);
  });

  it('そのほかの HTTP の失敗と通信の失敗はやり直さない', async () => {
    const http = fakeFetch([400]);
    const s = fakeSleep();
    await expect(fetchTileOsm(TILE, { fetch: http.fn, sleep: s.sleep })).rejects.toMatchObject({
      kind: 'http',
      status: 400,
    });
    expect(http.calls).toHaveLength(1);
    const net = fakeFetch([new TypeError('Failed to fetch')]);
    await expect(fetchTileOsm(TILE, { fetch: net.fn, sleep: s.sleep })).rejects.toMatchObject({
      kind: 'network',
    });
    expect(net.calls).toHaveLength(1);
    expect(s.waits).toEqual([]);
  });

  it('宛先を差し替えられる', async () => {
    const f = fakeFetch([200]);
    await fetchTileOsm(TILE, { fetch: f.fn, endpoint: 'https://overpass.example/api/interpreter' });
    expect(f.calls[0]!.url).toBe('https://overpass.example/api/interpreter');
  });
});
