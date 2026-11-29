import { describe, expect, it } from 'vitest';
import { fetchTileOsm, OverpassError, REQUEST_TIMEOUT_MS, RETRY_DELAYS_MS } from './client';
import { DEFAULT_OVERPASS_ENDPOINT, FALLBACK_OVERPASS_ENDPOINTS } from './query';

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
    expect(sent.get('data')).toContain('[out:json][timeout:20][maxsize:67108864];');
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

  it('502 と 503 も混雑としてやり直す', async () => {
    const f = fakeFetch([502, 503, 200]);
    const s = fakeSleep();
    await fetchTileOsm(TILE, { fetch: f.fn, sleep: s.sleep });
    expect(f.calls).toHaveLength(3);
  });

  it('やり直すたびに宛先を次の公開インスタンスに替える', async () => {
    const f = fakeFetch([429, 504, 200]);
    const s = fakeSleep();
    await fetchTileOsm(TILE, { fetch: f.fn, sleep: s.sleep });
    expect(f.calls.map((c) => c.url)).toEqual([
      DEFAULT_OVERPASS_ENDPOINT,
      ...FALLBACK_OVERPASS_ENDPOINTS,
    ]);
  });

  it('通信の失敗もやり直し、3 回ともだめなら network で失敗する', async () => {
    const net = fakeFetch([new TypeError('Failed to fetch')]);
    const s = fakeSleep();
    await expect(fetchTileOsm(TILE, { fetch: net.fn, sleep: s.sleep })).rejects.toMatchObject({
      kind: 'network',
    });
    expect(net.calls).toHaveLength(3);
    expect(s.waits).toEqual([...RETRY_DELAYS_MS]);
  });

  it('そのほかの HTTP の失敗はやり直さない', async () => {
    const http = fakeFetch([400]);
    const s = fakeSleep();
    await expect(fetchTileOsm(TILE, { fetch: http.fn, sleep: s.sleep })).rejects.toMatchObject({
      kind: 'http',
      status: 400,
    });
    expect(http.calls).toHaveLength(1);
    expect(s.waits).toEqual([]);
  });

  it('応答が来なければ打ち切ってやり直す', async () => {
    let calls = 0;
    const hang = (async (_url: string, init: RequestInit) => {
      calls++;
      if (calls === 2) return new Response('{"elements":[]}');
      return new Promise<Response>((_, reject) => {
        init.signal!.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        );
      });
    }) as unknown as typeof fetch;
    const s = fakeSleep();
    const body = await fetchTileOsm(TILE, { fetch: hang, sleep: s.sleep, timeoutMs: 10 });
    expect(new TextDecoder().decode(body)).toBe('{"elements":[]}');
    expect(calls).toBe(2);
    expect(s.waits).toEqual([RETRY_DELAYS_MS[0]]);
  });

  it('3 回とも応答が来なければ timeout で失敗する', async () => {
    const hang = ((_url: string, init: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init.signal!.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        );
      })) as unknown as typeof fetch;
    const s = fakeSleep();
    await expect(
      fetchTileOsm(TILE, { fetch: hang, sleep: s.sleep, timeoutMs: 10 }),
    ).rejects.toMatchObject({ kind: 'timeout' });
    // 混んだサーバーの順番待ち(30 秒台)より長く待つ
    expect(REQUEST_TIMEOUT_MS).toBe(90_000);
  });

  it('処理が上限に達したと書かれた 200 の応答は、途中までなので混雑としてやり直す', async () => {
    const partial =
      '{"elements":[{"type":"node","id":1,"lat":0,"lon":0}],\n"remark": "runtime error: Query timed out in \\"query\\" at line 3 after 21 seconds."}';
    const bodies = [partial, '{"elements":[]}'];
    let i = 0;
    const fn = (async () =>
      new Response(bodies[Math.min(i++, bodies.length - 1)], {
        status: 200,
      })) as unknown as typeof fetch;
    const s = fakeSleep();
    const body = await fetchTileOsm(TILE, { fetch: fn, sleep: s.sleep });
    expect(new TextDecoder().decode(body)).toBe('{"elements":[]}');
    expect(i).toBe(2);
    expect(s.waits).toEqual([RETRY_DELAYS_MS[0]]);

    i = 0;
    const always = (async () => new Response(partial, { status: 200 })) as unknown as typeof fetch;
    await expect(fetchTileOsm(TILE, { fetch: always, sleep: s.sleep })).rejects.toMatchObject({
      kind: 'busy',
    });
  });

  it('runtime error でない remark は、そのまま受け取る', async () => {
    const ok = '{"elements":[],"remark":"note"}';
    const fn = (async () => new Response(ok, { status: 200 })) as unknown as typeof fetch;
    expect(new TextDecoder().decode(await fetchTileOsm(TILE, { fetch: fn }))).toBe(ok);
  });

  it('宛先を差し替えられる', async () => {
    const f = fakeFetch([200]);
    await fetchTileOsm(TILE, { fetch: f.fn, endpoint: 'https://overpass.example/api/interpreter' });
    expect(f.calls[0]!.url).toBe('https://overpass.example/api/interpreter');
  });

  it('代わりの宛先を空にすると、やり直しも最初の宛先に送る', async () => {
    const f = fakeFetch([429, 200]);
    const s = fakeSleep();
    await fetchTileOsm(TILE, { fetch: f.fn, sleep: s.sleep, fallbacks: [] });
    expect(f.calls.map((c) => c.url)).toEqual([
      DEFAULT_OVERPASS_ENDPOINT,
      DEFAULT_OVERPASS_ENDPOINT,
    ]);
  });
});
