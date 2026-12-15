import { ChevronDown, LogOut, Settings } from 'lucide-preact';
import { useRef } from 'preact/hooks';
import { LOGOUT_URL, useCurrentUser } from '@/services/user.service';

const MENU_ID = 'user-menu';

const ITEM =
  'flex items-center gap-3 rounded-theme px-3 py-2 text-sm font-semibold tracking-[0.05em] uppercase hover:bg-surface-alt focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500';

/** The signed-in user's avatar; it opens a menu with Preferences and Log out. */
export function UserMenu() {
  const user = useCurrentUser().value;
  const menu = useRef<HTMLDivElement>(null);
  // Choosing Preferences while already on it would leave the menu open.
  const close = () => menu.current?.hidePopover();

  return (
    <div>
      <button
        type="button"
        popovertarget={MENU_ID}
        aria-label={user ? `Account menu for ${user.displayName}` : 'Account menu'}
        class="flex cursor-pointer items-center gap-2.5 rounded-theme py-1 pr-1 pl-1.5 hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
      >
        <span class="ht-avatar" data-tile={user?.tile ?? 'grey'} aria-hidden="true">
          {user?.initial}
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
            <p class="m-0 mt-2 flex items-baseline gap-2 text-sm">
              <span class="text-[0.6875rem] font-semibold tracking-widest text-text-muted uppercase">iRacing ID</span>
              <span>{user.iracingId ?? '-'}</span>
            </p>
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
    </div>
  );
}
