import { useEffect, useState } from 'preact/hooks';
import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { UpdateControl } from './UpdateControl.js';

const BTN =
  'ht-bare grid h-full w-11 place-items-center text-text-muted hover:bg-surface-alt hover:text-text';

/**
 * The borderless window's title bar: wordmark and version, the update and docs keys, and the window controls. The bar
 * and the text are the drag region; the keys and the buttons are not, so they click.
 */
export function TitleBar() {
  const [version, setVersion] = useState('');
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    getVersion().then(setVersion).catch(console.error);
    const win = getCurrentWindow();
    let unlisten: (() => void) | undefined;
    let unmounted = false;
    const sync = () =>
      win
        .isMaximized()
        .then((m) => !unmounted && setMaximized(m))
        .catch(console.error);
    sync();
    win
      .onResized(sync)
      .then((fn) => {
        if (unmounted) fn();
        else unlisten = fn;
      })
      .catch(console.error);
    return () => {
      unmounted = true;
      unlisten?.();
    };
  }, []);

  const win = () => getCurrentWindow();

  return (
    <div
      data-tauri-drag-region
      class="flex h-9 shrink-0 items-center border-b-3 border-border bg-void select-none"
    >
      <img
        data-tauri-drag-region
        src="/logo.svg"
        alt=""
        draggable={false}
        class="pointer-events-none ml-3 size-6"
      />
      <span
        data-tauri-drag-region
        class="pointer-events-none pl-2 text-sm font-bold tracking-[0.08em] uppercase"
      >
        iEngineer
        {version && (
          <span class="ml-2 text-[11px] font-normal tracking-normal text-text-muted normal-case">
            v{version}
          </span>
        )}
      </span>
      <span data-tauri-drag-region class="h-full flex-1" />
      <UpdateControl />
      <button
        type="button"
        class="ht-bare h-full px-3 text-[11px] font-bold tracking-[0.08em] text-text-muted uppercase hover:bg-surface-alt hover:text-text"
        onClick={() => invoke('open_docs').catch(console.error)}
      >
        Docs
      </button>
      <button type="button" aria-label="Minimize" class={BTN} onClick={() => win().minimize()}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0 5h10" stroke="currentColor" />
        </svg>
      </button>
      <button
        type="button"
        aria-label={maximized ? 'Restore' : 'Maximize'}
        class={BTN}
        onClick={() => win().toggleMaximize()}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
          {maximized ? (
            <path d="M2.5 2.5V.5h7v7h-2M.5 2.5h7v7h-7z" stroke="currentColor" />
          ) : (
            <rect x=".5" y=".5" width="9" height="9" stroke="currentColor" />
          )}
        </svg>
      </button>
      <button
        type="button"
        aria-label="Close"
        class={`${BTN} hover:bg-danger-500! hover:text-neutral-50!`}
        onClick={() => win().close()}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0 0l10 10M10 0L0 10" stroke="currentColor" />
        </svg>
      </button>
    </div>
  );
}
