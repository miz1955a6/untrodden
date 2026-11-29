// Overpass から 1 タイル分の応答を取る(外部データ仕様書「制限と失敗時」が正)。
// 混雑(429 / 502 / 503 / 504、または処理が上限に達したと書かれた応答)、通信の失敗、応答待ちの打ち切りは、
// 5 秒・15 秒空けて 2 回までやり直す。
// やり直すたびに宛先を次の公開インスタンスに替える
import { buildTileQuery, DEFAULT_OVERPASS_ENDPOINT, FALLBACK_OVERPASS_ENDPOINTS } from './query';

/** やり直すまでの待ち時間(ms) */
export const RETRY_DELAYS_MS = [5_000, 15_000] as const;

/**
 * 1 回の問い合わせで応答を待つ上限(ms)。混んだサーバーは処理の順番が来るまで問い合わせを待たせるため、
 * サーバー側の上限(20 秒)に、順番待ち(混雑時に 30 秒台の実測)と通信の分を足す
 */
export const REQUEST_TIMEOUT_MS = 90_000;

/**
 * Overpass は処理が時間やメモリの上限に達すると、200 のまま途中までの応答に remark を付けて返す。
 * 欠けた道路データを取得済みにしないよう、混雑と同じ扱いでやり直す
 */
const RUNTIME_ERROR = /"remark"\s*:\s*"runtime error/;

const RETRYABLE = new Set([429, 502, 503, 504]);

export type OverpassErrorKind = 'busy' | 'http' | 'network' | 'timeout';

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
  /** 最初に使う宛先 */
  endpoint?: string;
  /** やり直しで順に使う宛先。空にすると最初の宛先だけを使う */
  fallbacks?: readonly string[];
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** 応答を待つ上限(ms) */
  timeoutMs?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * タイルの応答の本文を ArrayBuffer のまま返す(engine へそのまま転送するため、ここでは解析しない)。
 * 失敗したら最後の失敗を OverpassError で投げる: busy = 混雑、http = やり直さない HTTP の失敗、
 * network = 通信できない、timeout = 応答待ちの打ち切り
 */
export async function fetchTileOsm(
  tileId: string,
  opt: OverpassClientOptions = {},
): Promise<ArrayBuffer> {
  const endpoints = [
    opt.endpoint ?? DEFAULT_OVERPASS_ENDPOINT,
    ...(opt.fallbacks ?? FALLBACK_OVERPASS_ENDPOINTS),
  ];
  const doFetch = opt.fetch ?? fetch;
  const sleep = opt.sleep ?? defaultSleep;
  const timeoutMs = opt.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const body = new URLSearchParams({ data: buildTileQuery(tileId) }).toString();

  for (let attempt = 0; ; attempt++) {
    const endpoint = endpoints[attempt % endpoints.length]!;
    let error: OverpassError;
    try {
      return await fetchOnce(doFetch, endpoint, body, timeoutMs);
    } catch (e) {
      error = e instanceof OverpassError ? e : new OverpassError('network', String(e));
    }
    if (error.kind === 'http' || attempt >= RETRY_DELAYS_MS.length) throw error;
    await sleep(RETRY_DELAYS_MS[attempt]!);
  }
}

async function fetchOnce(
  doFetch: typeof fetch,
  endpoint: string,
  body: string,
  timeoutMs: number,
): Promise<ArrayBuffer> {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);
  try {
    const res = await doFetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const kind = RETRYABLE.has(res.status) ? 'busy' : 'http';
      throw new OverpassError(kind, `Overpass が ${res.status} を返しました`, res.status);
    }
    // 本文の受け取り中に止まっても打ち切れるよう、ここまで時間を数える
    const buf = await res.arrayBuffer();
    // remark は応答の最後に付く。全体を文字にしないよう、末尾だけを見る
    const tail = new TextDecoder().decode(buf.slice(Math.max(0, buf.byteLength - 4096)));
    if (RUNTIME_ERROR.test(tail)) {
      throw new OverpassError('busy', 'Overpass の処理が上限に達しました(応答が途中までです)');
    }
    return buf;
  } catch (e) {
    if (e instanceof OverpassError) throw e;
    if (timedOut)
      throw new OverpassError('timeout', `${timeoutMs / 1000} 秒以内に応答がありません`);
    throw new OverpassError('network', e instanceof Error ? e.message : String(e));
  } finally {
    clearTimeout(timer);
  }
}
