import { useComputed } from '@preact/signals';
import { INPUT } from '@/components/camera/camera-controls';
import {
  styleDraftOf,
  styleProblem,
  type StyleDraft,
  type StyleEditor,
} from '@/models/style-editor.model';
import { Setting } from '../bundle-editor/setting';
import { UsedBy } from './styles';

/** A style's name and slug, drafts until Save, and the overlays using it (Docs/Specs/stream-control-styles.md §2). */
export function StyleSettingsPanel({ editor }: { editor: StyleEditor }) {
  const draft = editor.settings.value;
  const saved = useComputed(() => (editor.meta.value ? styleDraftOf(editor.meta.value) : null));
  const problem = useComputed(() =>
    editor.settings.value ? styleProblem(editor.settings.value) : null,
  );
  if (!draft) return null;

  const changed = (key: keyof StyleDraft) =>
    saved.value !== null && saved.value[key] !== draft[key];
  const set = (key: keyof StyleDraft) => (e: Event) =>
    editor.setSetting(key, (e.currentTarget as HTMLInputElement).value);

  return (
    <section aria-label="Settings" class="flex flex-col gap-3">
      <h2 class="ht-plate-title">Settings</h2>
      {/* Disabled as a whole for a viewer. */}
      <fieldset
        disabled={editor.readOnly.value}
        class="m-0 flex min-w-0 flex-col gap-3 border-0 p-0"
      >
        <Setting label="Name" changed={changed('name')}>
          <input name="name" class={INPUT} value={draft.name} onInput={set('name')} />
        </Setting>
        <Setting label="Slug" changed={changed('slug')}>
          <input
            name="slug"
            class={INPUT}
            value={draft.slug}
            spellcheck={false}
            onInput={set('slug')}
          />
          <span class="text-xs font-normal tracking-normal normal-case">
            Changing it changes the style's file URLs; attached overlays follow it.
          </span>
        </Setting>
      </fieldset>
      {problem.value && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {problem}
        </p>
      )}
      <UsedBy overlays={editor.usedBy.value} />
    </section>
  );
}
