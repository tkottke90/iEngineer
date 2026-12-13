/** Just enough Redis for string and hash keys. */
export function fakeRedis() {
  const kv = new Map<string, string>();
  const hashes = new Map<string, Record<string, string>>();
  const ttl = new Map<string, number>();
  return {
    kv,
    hashes,
    ttl,
    set: async (k: string, v: string) => void kv.set(k, v),
    get: async (k: string) => kv.get(k) ?? null,
    del: async (k: string) => void kv.delete(k),
    hset: async (k: string, f: Record<string, string>) =>
      void hashes.set(k, { ...hashes.get(k), ...f }),
    hgetall: async (k: string) => hashes.get(k) ?? {},
    expire: async (k: string, s: number) => void ttl.set(k, s),
  } as any;
}
