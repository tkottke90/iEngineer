import { useState } from 'preact/hooks';
import { Live } from './pages/Live.js';
import { Replay } from './pages/Replay.js';
import { Setup } from './pages/Setup.js';
import { UpdateBanner } from './pages/UpdateBanner.js';
import { VersionMismatchBanner } from './pages/VersionMismatchBanner.js';

type Page = 'live' | 'replay' | 'settings';

export function App() {
  const [page, setPage] = useState<Page>('live');

  return (
    <div class="app">
      <VersionMismatchBanner />
      <UpdateBanner />
      <nav class="tabs">
        <button class={page === 'live' ? 'active' : ''} onClick={() => setPage('live')}>
          Live
        </button>
        <button class={page === 'replay' ? 'active' : ''} onClick={() => setPage('replay')}>
          Replay
        </button>
        <button class={page === 'settings' ? 'active' : ''} onClick={() => setPage('settings')}>
          Settings
        </button>
      </nav>
      <main>
        {page === 'live' && <Live />}
        {page === 'replay' && <Replay />}
        {page === 'settings' && <Setup />}
      </main>
    </div>
  );
}
