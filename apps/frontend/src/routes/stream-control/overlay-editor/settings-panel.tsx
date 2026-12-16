import { useComputed, useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { INPUT, KEY } from '@/components/camera/camera-controls';
import { Field } from '@/components/dialog';
import { draftOf, settingsProblem, type OverlayEditor, type SettingsDraft } from '@/models/overlay-editor.model';
import { copyText } from '@/utilities/clipboard';

/** An overlay's settings, drafts until Save (Docs/Specs/stream-control-overlay-editor.md §4). */
export function SettingsPanel({ editor }: { editor: OverlayEditor }) {
  const draft = editor.settings.value;
  const meta = editor.meta.value;
  const saved = useComputed(() => (editor.meta.value ? draftOf(editor.meta.value) : null));
  const problem = useComputed(() => (editor.settings.value ? settingsProblem(editor.settings.value) : null));
  const copied = useSignal(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  if (!draft || !meta) return null;

  const changed = (key: keyof SettingsDraft) => saved.value !== null && saved.value[key] !== draft[key];
  const set =
    <K extends 'name' | 'slug' | 'width' | 'height' | 'pollMs'>(key: K) =>
    (e: Event) =>
      editor.setSetting(key, (e.currentTarget as HTMLInputElement).value);
  const poll = Number(draft.pollMs);
  const url = `${location.origin}/o/${meta.slug}/`;

  return (
    <section aria-label="Settings" class="flex flex-col gap-3">
      <h2 class="ht-plate-title">Settings</h2>
      <Setting label="Name" changed={changed('name')}>
        <input name="name" class={INPUT} value={draft.name} onInput={set('name')} />
      </Setting>
      <Setting label="Slug" changed={changed('slug')}>
        <input name="slug" class={INPUT} value={draft.slug} spellcheck={false} onInput={set('slug')} />
        <span class="text-xs font-normal tracking-normal normal-case">Changing it changes the OBS URL.</span>
      </Setting>
      <div class="grid grid-cols-2 gap-3">
        <Setting label="Width" changed={changed('width')}>
          <input name="width" class={INPUT} inputMode="numeric" placeholder="Any" value={draft.width} onInput={set('width')} />
        </Setting>
        <Setting label="Height" changed={changed('height')}>
          <input name="height" class={INPUT} inputMode="numeric" placeholder="Any" value={draft.height} onInput={set('height')} />
        </Setting>
      </div>
      <Setting label="Poll interval (ms)" changed={changed('pollMs')}>
        <input name="pollMs" class={INPUT} inputMode="numeric" value={draft.pollMs} onInput={set('pollMs')} />
        {Number.isFinite(poll) && poll > 0 && (
          <span class="text-xs font-normal tracking-normal normal-case">Updates every {(poll / 1000).toFixed(1)} s.</span>
        )}
      </Setting>
      <label class="flex items-center gap-2 text-xs font-semibold tracking-widest text-text-muted uppercase">
        <input
          type="checkbox"
          name="live"
          checked={draft.live}
          onChange={(e) => editor.setSetting('live', e.currentTarget.checked)}
        />
        Live data {changed('live') && <Dot />}
      </label>
      <Setting label="Style" changed={changed('styleSlug')}>
        <select
          name="styleSlug"
          class={INPUT}
          value={draft.styleSlug ?? ''}
          onChange={(e) => editor.setSetting('styleSlug', e.currentTarget.value || null)}
        >
          <option value="">No style</option>
          {editor.styles.value.map((s) => (
            <option key={s.slug} value={s.slug}>
              {s.name}
            </option>
          ))}
        </select>
      </Setting>
      {problem.value && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {problem}
        </p>
      )}
      <div class="flex flex-col gap-1">
        <span class="text-xs font-semibold tracking-widest text-text-muted uppercase">OBS URL</span>
        <span class="text-xs break-all">{url}</span>
        <button
          type="button"
          class={`${KEY} self-start`}
          onClick={async () => {
            clearTimeout(copyTimer.current);
            copied.value = await copyText(url);
            copyTimer.current = setTimeout(() => {
              copied.value = false;
            }, 2_000);
          }}
        >
          {copied.value ? 'Copied' : 'Copy URL'}
        </button>
      </div>
    </section>
  );
}

function Dot() {
  return (
    <span class="text-brand-500" aria-label="unsaved">
      ●
    </span>
  );
}

function Setting({ label, changed, children }: { label: string; changed: boolean; children: ComponentChildren }) {
  return (
    <Field
      label={
        <>
          {label} {changed && <Dot />}
        </>
      }
    >
      {children}
    </Field>
  );
}
