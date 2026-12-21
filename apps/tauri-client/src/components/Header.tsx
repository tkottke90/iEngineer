import type { AccountStatus } from '../generated/AccountStatus.js';
import type { AppConfig } from '../generated/AppConfig.js';
import type { ConnectionStatus } from '../generated/ConnectionStatus.js';
import type { PublisherStatus } from '../generated/PublisherStatus.js';
import { useTauriValue } from '../useTauri.js';
import { StatusTag } from './StatusTag.js';

export type Page = 'live' | 'replay' | 'settings';

const NAV: { page: Page; label: string }[] = [
  { page: 'live', label: 'Status' },
  { page: 'replay', label: 'Replay' },
  { page: 'settings', label: 'Settings' },
];

/** Camera control as the config holds it; read again whenever any view or the tray changes a setting. */
function useCameraControl(): boolean | null {
  const config = useTauriValue<AppConfig>('get_config', 'config://changed', true);
  return config ? config.camera_control_enabled : null;
}

function HeaderTags() {
  const iracing = useTauriValue<ConnectionStatus>('get_iracing_status', 'iracing://status-changed');
  const publisher = useTauriValue<PublisherStatus>(
    'get_publisher_status',
    'redis://publisher-status',
  );
  const account = useTauriValue<AccountStatus>('account_status', 'account://changed');
  const camera = useCameraControl();

  const mismatch = account?.state === 'versionMismatch';
  const hub = mismatch ? 'alert' : publisher?.state === 'connected' ? 'on' : 'off';

  return (
    <div class="ml-auto flex items-center gap-4">
      <StatusTag state={iracing === 'Connected' ? 'on' : 'off'}>iRacing</StatusTag>
      <StatusTag state={hub}>{mismatch ? 'Hub: not sending' : 'Hub'}</StatusTag>
      <StatusTag state={camera ? 'on' : 'off'}>{camera ? 'Camera on' : 'Camera off'}</StatusTag>
    </div>
  );
}

/** Navkeys on the left, connection tags on the right: the frontend's header bar. */
export function Header({ page, onNavigate }: { page: Page; onNavigate: (page: Page) => void }) {
  return (
    <header class="flex shrink-0 items-center gap-4 border-b-3 border-border bg-linear-to-b from-surface-raised to-surface px-4 py-2">
      <nav aria-label="Sections" class="flex gap-2.5">
        {NAV.map((item) => (
          <button
            key={item.page}
            type="button"
            class="ht-navkey"
            aria-current={page === item.page ? 'page' : undefined}
            onClick={() => onNavigate(item.page)}
          >
            {item.label}
          </button>
        ))}
      </nav>
      <HeaderTags />
    </header>
  );
}
