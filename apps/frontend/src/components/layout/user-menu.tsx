import { BookOpen, ChevronDown, Download, LogOut, Settings } from 'lucide-preact';
import { useRef } from 'preact/hooks';
import {
  iracingActions,
  LOGOUT_URL,
  refreshCurrentUser,
  useCurrentUser,
} from '@/services/user.service';
import { IracingAccount } from './iracing-account';

/** Set by vite.config.ts from package.json. */
declare const __APP_VERSION__: string;

const MENU_ID = 'user-menu';
// The docs of the installed release (one copy per minor version), not the newest one's.
const DOCS_URL = `https://docs.iengineer.racing/v/${__APP_VERSION__.split('.').slice(0, 2).join('.')}/`;

const ITEM =
  'flex items-center gap-3 rounded-theme px-3 py-2 text-sm font-semibold tracking-[0.05em] uppercase hover:bg-surface-alt focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500';

/**
 * The signed-in user's avatar; it opens a menu with their iRacing account, Get client, Preferences, Documentation and Log out. A dot on the avatar
 * marks an iRacing account waiting to be linked.
 */
export function UserMenu() {
  const user = useCurrentUser().value;
  const menu = useRef<HTMLDivElement>(null);
  const attention = Boolean(user?.iracingPending);
  // Choosing a page while already on it would leave the menu open.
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
        {user && (
          <span class="hidden max-w-40 truncate text-sm font-semibold md:inline">
            {user.shortName}
          </span>
        )}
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
            <IracingAccount user={user} actions={iracingActions} />
          </div>
        )}
        <ul aria-label="Account">
          <li>
            <a href="/get-client" class={ITEM} onClick={close}>
              <Download aria-hidden="true" class="size-4 text-text-muted" />
              Get client
            </a>
          </li>
          <li>
            <a href="/preferences" class={ITEM} onClick={close}>
              <Settings aria-hidden="true" class="size-4 text-text-muted" />
              Preferences
            </a>
          </li>
          <li>
            <a href={DOCS_URL} target="_blank" rel="noreferrer" class={ITEM} onClick={close}>
              <BookOpen aria-hidden="true" class="size-4 text-text-muted" />
              Documentation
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
