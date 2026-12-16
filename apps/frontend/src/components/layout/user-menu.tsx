import { useSignal } from '@preact/signals';
import { ChevronDown, LogOut, Settings } from 'lucide-preact';
import { useRef } from 'preact/hooks';
import { ConfirmDialog } from '@/components/dialog';
import { attempt } from '@/models/overlay-list.model';
import { iracingActions, LOGOUT_URL, refreshCurrentUser, useCurrentUser } from '@/services/user.service';
import { IracingAccount } from './iracing-account';

const MENU_ID = 'user-menu';

const ITEM =
  'flex items-center gap-3 rounded-theme px-3 py-2 text-sm font-semibold tracking-[0.05em] uppercase hover:bg-surface-alt focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500';

/**
 * The signed-in user's avatar; it opens a menu with their iRacing account, Preferences and Log out. A dot on the avatar
 * marks an iRacing account waiting to be linked.
 */
export function UserMenu() {
  const user = useCurrentUser().value;
  const menu = useRef<HTMLDivElement>(null);
  const unlinking = useSignal(false);
  const attention = Boolean(user?.iracingPending);
  // Choosing Preferences while already on it would leave the menu open.
  const close = () => menu.current?.hidePopover();

  return (
    <div>
      <button
        type="button"
        popovertarget={MENU_ID}
        aria-label={
          user
            ? `Account menu for ${user.displayName}${attention ? ', an iRacing account is waiting to be linked' : ''}`
            : 'Account menu'
        }
        // The hub may have linked an iRacing account since the page loaded.
        onClick={() => void refreshCurrentUser()}
        class="flex cursor-pointer items-center gap-2.5 rounded-theme py-1 pr-1 pl-1.5 hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
      >
        <span class="relative" aria-hidden="true">
          <span class="ht-avatar" data-tile={user?.tile ?? 'grey'}>
            {user?.initial}
          </span>
          {attention && (
            <span
              data-testid="iracing-attention"
              class="absolute -top-1.5 -right-1.5 size-3 rounded-full border-2 border-void bg-warning-500"
            />
          )}
        </span>
        {user && <span class="hidden max-w-40 truncate text-sm font-semibold md:inline">{user.shortName}</span>}
        <ChevronDown aria-hidden="true" class="size-4 text-text-muted" />
      </button>

      <div
        id={MENU_ID}
        ref={menu}
        popover="auto"
        class="ht-plate inset-auto top-16 right-3 m-0 min-w-60 bg-transparent px-2 py-3 text-text"
      >
        {user && (
          <div class="mb-2 border-b border-border-lo px-3 pb-3">
            <p class="m-0 font-semibold">{user.displayName}</p>
            {user.email && <p class="m-0 truncate text-sm text-text-muted">{user.email}</p>}
            <IracingAccount user={user} actions={iracingActions} onUnlink={() => (unlinking.value = true)} />
          </div>
        )}
        <ul aria-label="Account">
          <li>
            <a href="/preferences" class={ITEM} onClick={close}>
              <Settings aria-hidden="true" class="size-4 text-text-muted" />
              Preferences
            </a>
          </li>
          <li>
            <a href={LOGOUT_URL} class={ITEM}>
              <LogOut aria-hidden="true" class="size-4 text-text-muted" />
              Log out
            </a>
          </li>
        </ul>
      </div>
      {unlinking.value && user?.iracingId && (
        <ConfirmDialog
          title="Unlink your iRacing account?"
          confirmLabel="Unlink"
          pendingLabel="Unlinking…"
          onClose={() => (unlinking.value = false)}
          onConfirm={async () => {
            const outcome = await attempt(iracingActions.unlink, 'account');
            if (outcome.ok) unlinking.value = false;
            return outcome;
          }}
        >
          Race control's auto view stops following your car. Join an iRacing session from the desktop app to link it again.
        </ConfirmDialog>
      )}
    </div>
  );
}
