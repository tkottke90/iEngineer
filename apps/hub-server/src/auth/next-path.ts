/** Only same-site relative paths, so `?next=` can't redirect off the hub. */
export function safeNext(next: unknown): string {
  return typeof next === 'string' && /^\/(?!\/)/.test(next) && !next.includes('\\')
    ? next
    : '/overlays';
}
