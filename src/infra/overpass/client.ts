// Overpass から 1 タイル分の応答を取る。混雑(429)と時間切れ(504)だけ、5 秒・15 秒空けて 2 回までやり直す
import { buildTileQuery, DEFAULT_OVERPASS_ENDPOINT } from './query';

/** やり直すまでの待ち時間(ms) */
export const RETRY_DELAYS_MS = [5_000, 15_000] as const;

const RETRYABLE = new Set([429, 504]);

export type OverpassErrorKind = 'busy' | 'http' | 'network';

export class OverpassError extends Error {
  readonly kind: OverpassErrorKind;
  readonly status?: number;
  constructor(kind: OverpassErrorKind, message: string, status?: number) {
    super(message);
    this.name = 'OverpassError';
    this.kind = kind;
    if (status !== undefined) this.status = status;
  }
}

export interface OverpassClientOptions {
  endpoint?: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * タイルの応答の本文を ArrayBuffer のまま返す(engine へそのまま転送するため、ここでは解析しない)。
 * 失敗したら OverpassError を投げる: busy = やり直しても 429 / 504、http = そのほかの HTTP の失敗、network = 通信できない
 */
export async function fetchTileOsm(
  tileId: string,
  opt: OverpassClientOptions = {},
): Promise<ArrayBuffer> {
  const endpoint = opt.endpoint ?? DEFAULT_OVERPASS_ENDPOINT;
  const doFetch = opt.fetch ?? fetch;
  const sleep = opt.sleep ?? defaultSleep;
  const body = new URLSearchParams({ data: buildTileQuery(tileId) });

  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await doFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      });
    } catch (e) {
      throw new OverpassError('network', e instanceof Error ? e.message : String(e));
    }
    if (res.ok) return res.arrayBuffer();
    if (RETRYABLE.has(res.status) && attempt < RETRY_DELAYS_MS.length) {
      await sleep(RETRY_DELAYS_MS[attempt]!);
      continue;
    }
    const kind = RETRYABLE.has(res.status) ? 'busy' : 'http';
    throw new OverpassError(kind, `Overpass が ${res.status} を返しました`, res.status);
  }
}
