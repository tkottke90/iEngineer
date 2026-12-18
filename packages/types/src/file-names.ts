// An uploaded file's name made safe for an overlay or style path: the server takes only letters, digits, ".", "_" and
// "-", and no segment may start with "_" or "." (validatePath in apps/server/src/entities/overlays/files.ts). The
// browser renames before uploading and the server applies the same rule, so both agree on the saved name.

const MAX_STEM = 100;

const stripAccents = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');

/** `Schedule view@1x.png` → `Schedule-view-1x.png`; `photo (1).PNG` → `photo-1.png`; `_x.css` → `x.css`. */
export function uploadName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext =
    dot > 0
      ? stripAccents(base.slice(dot + 1))
          .replace(/[^A-Za-z0-9]/g, '')
          .toLowerCase()
      : '';
  const clean =
    stripAccents(stem)
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/-*\.-*/g, '.')
      .replace(/^[._-]+|[._-]+$/g, '')
      .slice(0, MAX_STEM)
      .replace(/[._-]+$/, '') || 'file';
  return ext ? `${clean}.${ext}` : clean;
}
