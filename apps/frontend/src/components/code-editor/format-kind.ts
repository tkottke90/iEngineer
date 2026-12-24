// Kept out of cm.ts and the formatter package, so asking does not load either.

/** How a file is formatted; null when it is not. */
export function formatKind(path: string): 'template' | 'css' | null {
  const ext = path.split('.').pop()?.toLowerCase();
  if (ext === 'css') return 'css';
  return ext === 'njk' || ext === 'html' ? 'template' : null;
}
