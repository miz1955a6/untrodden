import { describe, expect, it } from 'vitest';
import { screenWakeLock } from './wakeLock';

function fakeWakeLock(fail = false) {
  const sentinels: { released: boolean; release(): Promise<void> }[] = [];
  const wl = {
    async request() {
      if (fail) throw new Error('NotAllowedError');
      const s = {
        released: false,
        async release() {
          this.released = true;
        },
      };
      sentinels.push(s);
      return s;
    },
  } as unknown as WakeLock;
  return { wl, sentinels };
}

describe('画面の常時点灯', () => {
  it('取れたら true。取ったままなら取り直さず、離せば次は取り直す', async () => {
    const f = fakeWakeLock();
    const lock = screenWakeLock(f.wl);
    expect(await lock.acquire()).toBe(true);
    expect(await lock.acquire()).toBe(true);
    expect(f.sentinels).toHaveLength(1);
    await lock.release();
    expect(f.sentinels[0]!.released).toBe(true);
    // 画面が裏に回ると OS が離す
    expect(await lock.acquire()).toBe(true);
    f.sentinels[1]!.released = true;
    expect(await lock.acquire()).toBe(true);
    expect(f.sentinels).toHaveLength(3);
  });

  it('取れない端末や拒まれたときは false', async () => {
    expect(await screenWakeLock(undefined).acquire()).toBe(false);
    expect(await screenWakeLock(fakeWakeLock(true).wl).acquire()).toBe(false);
    await screenWakeLock(undefined).release();
  });
});
