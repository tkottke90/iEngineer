import { useEffect, useReducer, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { AppLayout } from '@/components/layout/app-layout';
import { StatusTag } from '@/components/layout/status-tags';
import { connectionState, liveState } from '@/dashboard/status';
import { isUserInCar, RaceControlView, type RaceControlViewName } from '@/models/race-control-view.model';
import { useDashboard, useRaceState } from '@/services/race-control.service';
import { useCurrentUser } from '@/services/user.service';
import { DriverView } from './driver-view';

const AUTO_KEY = 'iengineer.race-control.auto';
const LIVE_LABEL = { on: 'Live', alert: 'Stale', off: 'Idle' } as const;

function parseView(value: string | undefined): RaceControlViewName | null {
  return value === 'driver' || value === 'spotter' ? value : null;
}

// Per-browser: the rig and a spotter's laptop want different answers. Storage can be unavailable (private windows).
function readAuto(): boolean {
  try {
    return localStorage.getItem(AUTO_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeAuto(on: boolean): void {
  try {
    localStorage.setItem(AUTO_KEY, String(on));
  } catch {
    // Not remembered; the toggle still works for this page.
  }
}

export function RaceControl() {
  const { path, query, route } = useLocation();
  const race = useRaceState();
  const dashboard = useDashboard();
  const user = useCurrentUser();
  const urlView = parseView(query.view);

  // Built once from the URL; after that the URL follows the model, and back/forward is handled below.
  const [model] = useState(() => new RaceControlView(urlView ?? 'driver', false));
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const canAuto = Boolean(user?.iracingId);

  // Model → URL. Replace, so automatic switches do not fill the history.
  useEffect(
    () =>
      model.subscribe(() => {
        rerender(0);
        if (parseView(new URLSearchParams(location.search).get('view') ?? undefined) !== model.view) {
          route(`${path}?view=${model.view}`, true);
        }
      }),
    [model, path, route],
  );

  // URL → model, for back/forward.
  useEffect(() => {
    if (urlView && urlView !== model.view) model.choose(urlView);
  }, [urlView, model]);

  // Auto only applies once we know who the user is; without an iRacing id it cannot tell when they are in the car.
  useEffect(() => {
    if (user) model.setAuto(canAuto && readAuto());
  }, [user, canAuto, model]);

  useEffect(() => {
    if (user && race.data) model.observe(isUserInCar(race.data, user.iracingId));
  }, [user, race.data, model]);

  const connection = connectionState(dashboard);
  const live = dashboard.data ? liveState(dashboard.data) : 'off';
  const tag = connection ?? { state: live, label: LIVE_LABEL[live] };

  const subHeader = (
    <div class="flex w-full flex-wrap items-center gap-x-6 gap-y-2">
      <div role="group" aria-label="View" class="flex gap-2">
        {(['driver', 'spotter'] as const).map((name) => (
          <button
            key={name}
            type="button"
            class="ht-navkey cursor-pointer"
            aria-pressed={model.view === name}
            onClick={() => model.choose(name)}
          >
            {name === 'driver' ? 'Driver' : 'Spotter'}
          </button>
        ))}
      </div>
      <label class="flex items-center gap-2 text-xs font-semibold tracking-widest text-text-muted uppercase">
        <theme-input
          type="checkbox"
          checked={model.auto}
          disabled={!canAuto}
          onChange={(e) => {
            const on = e.currentTarget.checked;
            writeAuto(on);
            model.setAuto(on);
          }}
        />
        Auto
        {user && !canAuto && <span class="font-normal tracking-normal normal-case">· Needs your iRacing ID</span>}
      </label>
      <span class="ml-auto">
        <StatusTag state={tag.state}>{tag.label}</StatusTag>
      </span>
    </div>
  );

  return (
    <AppLayout subHeader={subHeader}>
      <h1 class="sr-only">Race Control · {model.view === 'driver' ? 'Driver' : 'Spotter'}</h1>
      {model.view === 'driver' ? (
        <DriverView race={race} dashboard={dashboard} />
      ) : (
        <section aria-labelledby="spotter-title" class="ht-plate max-w-xl">
          <h2 id="spotter-title" class="ht-plate-title">
            Spotter
          </h2>
          <p class="mt-3 text-text-muted">Spotter view is coming next.</p>
        </section>
      )}
    </AppLayout>
  );
}
