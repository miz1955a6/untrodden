import { describe, expect, it } from 'vitest';
import { browserStorage } from './storage';

describe('保存領域', () => {
  it('navigator.storage の値をそのまま返す', async () => {
    const s = browserStorage({
      estimate: async () => ({ usage: 1234 }),
      persisted: async () => true,
      persist: async () => true,
    } as unknown as StorageManager);
    expect(await s.usage()).toBe(1234);
    expect(await s.persisted()).toBe(true);
    expect(await s.persist()).toBe(true);
  });

  it('使えない・失敗したときは「わからない」', async () => {
    const none = browserStorage(undefined);
    expect(await none.usage()).toBeNull();
    expect(await none.persisted()).toBeNull();
    expect(await none.persist()).toBe(false);
    const broken = browserStorage({
      estimate: async () => {
        throw new Error('x');
      },
      persisted: async () => {
        throw new Error('x');
      },
      persist: async () => {
        throw new Error('x');
      },
    } as unknown as StorageManager);
    expect(await broken.usage()).toBeNull();
    expect(await broken.persisted()).toBeNull();
    expect(await broken.persist()).toBe(false);
  });
});
