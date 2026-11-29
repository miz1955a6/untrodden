// 保存領域の使用量と保護(navigator.storage)。使えない環境では「わからない」を返す
export interface StoragePort {
  /** 使っている量(バイト)。わからなければ null */
  usage(): Promise<number | null>;
  /** 消されにくくする許可が取れているか。わからなければ null */
  persisted(): Promise<boolean | null>;
  /** 許可を求める。取れたら true */
  persist(): Promise<boolean>;
}

export function browserStorage(
  sm: StorageManager | undefined = globalThis.navigator?.storage,
): StoragePort {
  return {
    async usage() {
      try {
        const e = await sm?.estimate?.();
        return e?.usage ?? null;
      } catch {
        return null;
      }
    },
    async persisted() {
      try {
        return sm?.persisted ? await sm.persisted() : null;
      } catch {
        return null;
      }
    },
    async persist() {
      try {
        return sm?.persist ? await sm.persist() : false;
      } catch {
        return false;
      }
    },
  };
}
