// 画面をつけたままにする(Screen Wake Lock)。ホーム画面版の iPhone では iOS 18.4 以上で動く
export interface WakeLockPort {
  /** 取れたら true。取れなければ false(B-02 を出して記録は続ける) */
  acquire(): Promise<boolean>;
  release(): Promise<void>;
}

export function screenWakeLock(
  wl: WakeLock | undefined = globalThis.navigator?.wakeLock,
): WakeLockPort {
  let sentinel: WakeLockSentinel | null = null;
  return {
    async acquire() {
      if (!wl) return false;
      if (sentinel && !sentinel.released) return true;
      try {
        sentinel = await wl.request('screen');
        return true;
      } catch {
        sentinel = null;
        return false;
      }
    },
    async release() {
      const s = sentinel;
      sentinel = null;
      if (s && !s.released) await s.release().catch(() => undefined);
    },
  };
}
