import { useState } from 'preact/hooks';
import { Live } from './pages/Live.js';
import { Setup } from './pages/Setup.js';

type Page = 'live' | 'settings';

export function App() {
  const [page, setPage] = useState<Page>('live');

  return (
    <div class="app">
      <nav class="tabs">
        <button class={page === 'live' ? 'active' : ''} onClick={() => setPage('live')}>
          Live
        </button>
        <button class={page === 'settings' ? 'active' : ''} onClick={() => setPage('settings')}>
          Settings
        </button>
      </nav>
      <main>
        {page === 'live' && <Live />}
        {page === 'settings' && <Setup />}
      </main>
    </div>
  );
}
