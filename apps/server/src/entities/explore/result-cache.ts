/**
 * Results shared by the viewers who ask the same (Docs/Specs/live-session-charts.md §2): a hit while its key holds,
 * one run for requests that arrive together, the least recently used dropped past `max`. A failed run is not kept.
 * The key carries the data versions the result read, so a write that matters makes a new key.
 */
export class ResultCache<T> {
  readonly #entries = new Map<string, T>();
  readonly #running = new Map<string, Promise<T>>();

  constructor(private readonly max: number) {}

  get(key: string, run: () => Promise<T>): Promise<T> {
    const hit = this.#entries.get(key);
    if (hit !== undefined) {
      // Most recently used goes last.
      this.#entries.delete(key);
      this.#entries.set(key, hit);
      return Promise.resolve(hit);
    }
    const running = this.#running.get(key);
    if (running) return running;
    const started = run().then(
      (value) => {
        this.#running.delete(key);
        this.#entries.set(key, value);
        while (this.#entries.size > this.max)
          this.#entries.delete(this.#entries.keys().next().value as string);
        return value;
      },
      (err: unknown) => {
        this.#running.delete(key);
        throw err;
      },
    );
    this.#running.set(key, started);
    return started;
  }

  get size(): number {
    return this.#entries.size;
  }
}

/** JSON with every object's keys sorted, so two equal queries make one key. Maps and sets as sorted entries. */
export function stableKey(value: unknown): string {
  return JSON.stringify(normalise(value));
}

function normalise(value: unknown): unknown {
  if (value instanceof Map)
    return [...value].map(([k, v]) => [normalise(k), normalise(v)]).sort(byJson);
  if (value instanceof Set) return [...value].map(normalise).sort(byJson);
  if (Array.isArray(value)) return value.map(normalise);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
        .map((k) => [k, normalise((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

const byJson = (a: unknown, b: unknown) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1);
