import { KEY } from '@/components/camera/camera-controls';
import type { EditorHandle } from './code-editor';
import { formatKind } from './format-kind';

interface FormatButtonProps {
  path: string;
  readOnly: boolean;
  handle: { current: EditorHandle | null };
}

/** Formats the open file; absent for a type with no formatter. */
export function FormatButton({ path, readOnly, handle }: FormatButtonProps) {
  if (!formatKind(path)) return null;
  return (
    <button
      type="button"
      class={KEY}
      disabled={readOnly}
      title="Shift-Alt-F"
      onClick={() => handle.current?.format()}
    >
      Format
    </button>
  );
}
