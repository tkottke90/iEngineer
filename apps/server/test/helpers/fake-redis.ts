/** Just enough Redis for string and hash keys, and the messages published. */
export function fakeRedis() {
  const kv = new Map<string, string>();
  const hashes = new Map<string, Record<string, string>>();
  const ttl = new Map<string, number>();
  const published: { channel: string; message: string }[] = [];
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
    hget: async (k: string, f: string) => hashes.get(k)?.[f] ?? null,
    hsetnx: async (k: string, f: string, v: string) => {
      const h = hashes.get(k) ?? {};
      if (f in h) return 0;
      hashes.set(k, { ...h, [f]: v });
      return 1;
    },
    hdel: async (k: string, f: string) => {
      const h = hashes.get(k);
      if (!h || !(f in h)) return 0;
      const { [f]: _gone, ...rest } = h;
      hashes.set(k, rest);
      return 1;
    },
    published,
    publish: async (channel: string, message: string) => {
      published.push({ channel, message });
      return 0;
    },
    expire: async (k: string, s: number) => void ttl.set(k, s),
  } as any;
}
