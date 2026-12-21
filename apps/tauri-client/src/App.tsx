import { useState } from 'preact/hooks';
import { Header, type Page } from './components/Header.js';
import { TitleBar } from './components/TitleBar.js';
import { UpdateFailedAlert } from './components/UpdateControl.js';
import { Live } from './pages/Live.js';
import { Replay } from './pages/Replay.js';
import { Setup } from './pages/Setup.js';
import { VersionMismatchBanner } from './pages/VersionMismatchBanner.js';

export function App() {
  const [page, setPage] = useState<Page>('live');

  return (
    <div class="flex h-full flex-col">
      <TitleBar />
      <Header page={page} onNavigate={setPage} />
      <main class="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4">
        <VersionMismatchBanner />
        <UpdateFailedAlert />
        {page === 'live' && <Live />}
        {page === 'replay' && <Replay />}
        {page === 'settings' && <Setup />}
      </main>
    </div>
  );
}
