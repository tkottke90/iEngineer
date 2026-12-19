import type { Viewers } from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { X } from 'lucide-preact';
import { useEffect, useMemo } from 'preact/hooks';
import { INPUT, KEY } from '@/components/camera/camera-controls';
import { Field, Modal } from '@/components/dialog';
import type { Outcome } from '@/models/overlay-list.model';
import { ShareModel } from '@/models/share.model';
import type { ViewerSet } from '@/services/overlays.service';
import { useCurrentUser } from '@/services/user.service';

export interface ShareDialogProps {
  /** The overlay's or style's name. */
  name: string;
  /** Who it is shared with now. */
  current: () => Promise<Viewers>;
  save: (viewers: ViewerSet) => Promise<Outcome<unknown>>;
  onClose: () => void;
}

/**
 * Share an overlay or style with people and the owner's OIDC groups, as viewers (Docs/Specs/overlay-ownership.md §3).
 * Saves on its own, apart from the editor's Save.
 */
export function ShareDialog({ name, current, save, onClose }: ShareDialogProps) {
  const user = useCurrentUser().value;
  const share = useMemo(
    () => (user ? new ShareModel(current, save, { id: user.id, groups: user.groups }) : null),
    // The dialog shares one item for its life: only the signed-in user arriving makes a new model.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user],
  );
  const pending = useSignal(false);
  useEffect(() => {
    void share?.load();
  }, [share]);

  const status = share?.status.value ?? 'loading';
  return (
    <Modal title={`Share ${name}`} onClose={onClose}>
      <p class="mt-0 mb-4 text-sm text-text-muted">
        Viewers can open it, make their own copy and use it in OBS. Only you can edit, share or
        delete it.
      </p>
      {status === 'loading' && <p class="text-sm text-text-muted">Loading…</p>}
      {share && status === 'error' && (
        <p role="alert" class="text-sm text-danger-500">
          {share.error}
        </p>
      )}
      {share && status === 'ready' && (
        <form
          class="flex flex-col gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            pending.value = true;
            const outcome = await share.submit();
            pending.value = false;
            if (outcome.ok) onClose();
          }}
        >
          <Field label="People">
            <input
              type="search"
              name="people"
              class={INPUT}
              placeholder="Search by name"
              autocomplete="off"
              value={share.query}
              onInput={(e) => (share.query.value = e.currentTarget.value)}
            />
          </Field>
          {share.matches.value.length > 0 && (
            <ul aria-label="Matching people" class="m-0 flex list-none flex-col p-0">
              {share.matches.value.map((u) => (
                <li key={u.id}>
                  <button
                    type="button"
                    class="w-full cursor-pointer rounded-theme border-0 bg-transparent px-2 py-1 text-left text-sm text-text hover:bg-surface-alt"
                    onClick={() => share.add(u)}
                  >
                    {u.displayName}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {share.query.value.trim() !== '' && share.matches.value.length === 0 && (
            <p class="m-0 text-xs text-text-muted">Nobody else by that name.</p>
          )}
          {share.picked.value.length > 0 ? (
            <ul aria-label="Shared with" class="m-0 flex list-none flex-wrap gap-2 p-0">
              {share.picked.value.map((u) => (
                <li
                  key={u.id}
                  class="flex items-center gap-1 rounded-theme border border-chip-ring bg-chip py-0.5 pr-1 pl-2 text-sm"
                >
                  {u.displayName}
                  <button
                    type="button"
                    aria-label={`Remove ${u.displayName}`}
                    class="flex cursor-pointer border-0 bg-transparent p-0.5 text-text-muted hover:text-text"
                    onClick={() => share.remove(u.id)}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p class="m-0 text-xs text-text-muted">Not shared with anyone by name.</p>
          )}
          <fieldset class="m-0 flex flex-col gap-1 border-0 p-0">
            <legend class="mb-1 p-0 text-xs font-semibold tracking-widest text-text-muted uppercase">
              Groups
            </legend>
            {share.groupOptions.value.length === 0 && (
              <p class="m-0 text-xs text-text-muted">You are in no groups.</p>
            )}
            {share.groupOptions.value.map((g) => (
              <label key={g.name} class="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="group"
                  value={g.name}
                  checked={share.groups.value.includes(g.name)}
                  // A group the owner has left can only be unticked.
                  disabled={!g.mine && !share.groups.value.includes(g.name)}
                  onChange={() => share.toggleGroup(g.name)}
                />
                {g.name}
                {!g.mine && <span class="text-xs text-text-muted">(not in your groups)</span>}
              </label>
            ))}
          </fieldset>
          {share.error.value && (
            <p role="alert" class="m-0 text-sm text-danger-500">
              {share.error}
            </p>
          )}
          <div class="flex justify-end gap-2">
            <button type="button" class={KEY} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" class={KEY} disabled={pending.value || !share.changed.value}>
              {pending.value ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
