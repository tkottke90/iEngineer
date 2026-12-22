import { useComputed, useSignal, useSignalEffect } from '@preact/signals';
import { ChartLine, Video } from 'lucide-preact';
import { useCallback, useEffect, useRef } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { AppLayout } from '@/components/layout/app-layout';
import { LiveTag } from '@/components/layout/status-tags';
import {
  isUserInCar,
  RaceControlView,
  type RaceControlViewName,
} from '@/models/race-control-view.model';
import { useDashboard, useRaceState } from '@/services/race-control.service';
import { socket } from '@/services/socket';
import { useCurrentUser } from '@/services/user.service';
import { CarPicker } from './car-picker';
import { SchedulePicker } from './schedule-picker';
import { ScheduleView } from './schedule-view/schedule-view';
import { CameraDrawer } from './camera-drawer';
import { DriverView } from './driver-view';
import { InsightsDrawer } from './insights-drawer';
import { SpotterView } from './spotter-view';

const AUTO_KEY = 'iengineer.race-control.auto';

const VIEW_LABELS: Record<RaceControlViewName, string> = {
  driver: 'Driver',
  spotter: 'Spotter',
  schedule: 'Schedule',
};

function parseView(value: string | undefined): RaceControlViewName | null {
  return value === 'driver' || value === 'spotter' || value === 'schedule' ? value : null;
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
  const modelRef = useRef<RaceControlView | null>(null);
  modelRef.current ??= new RaceControlView(urlView ?? 'driver', false);
  const model = modelRef.current;
  const hasUser = useComputed(() => user.value !== null);
  // Streaming off (Docs/Specs/preferences.md §3) takes the camera drawer away; with no user yet it shows.
  const streaming = user.value?.preferences.streaming.enabled !== false;
  const canAuto = useComputed(() => Boolean(user.value?.iracingId));
  const cameraOpen = useSignal(false);
  const cameraButton = useRef<HTMLButtonElement>(null);
  const closeCamera = useCallback(() => {
    cameraOpen.value = false;
    cameraButton.current?.focus();
  }, [cameraOpen]);
  const insightsOpen = useSignal(false);
  const insightsButton = useRef<HTMLButtonElement>(null);
  const closeInsights = useCallback(() => {
    insightsOpen.value = false;
    insightsButton.current?.focus();
  }, [insightsOpen]);
  const raceData = useComputed(() => race.value.data);
  const camera = useComputed(() => dashboard.value.data?.camera ?? null);

  // Model → URL. Replace, so automatic switches do not fill the history.
  useSignalEffect(() => {
    const view = model.view.value;
    if (parseView(new URLSearchParams(location.search).get('view') ?? undefined) !== view) {
      route(`${path}?view=${view}`, true);
    }
  });

  // URL → model, for back/forward.
  useEffect(() => {
    if (urlView && urlView !== model.view.peek()) model.choose(urlView);
  }, [urlView, model]);

  // Auto only applies once we know who the user is; without an iRacing id it cannot tell when they are in the car.
  useSignalEffect(() => {
    if (user.value) model.setAuto(canAuto.value && readAuto());
  });

  useSignalEffect(() => {
    const u = user.value;
    const data = race.value.data;
    if (u && data) model.observe(isUserInCar(data, u.iracingId));
  });

  // The drawers belong to the Spotter view: leaving it (by hand or Auto) closes them.
  useSignalEffect(() => {
    if (model.view.value !== 'spotter') {
      cameraOpen.value = false;
      insightsOpen.value = false;
    }
  });

  const view = model.view.value;
  const subHeader = (
    <div class="flex w-full flex-wrap items-center gap-x-6 gap-y-2">
      <div role="group" aria-label="View" class="flex gap-2">
        {(['driver', 'spotter', 'schedule'] as const).map((name) => (
          <button
            key={name}
            type="button"
            class="ht-navkey cursor-pointer"
            aria-pressed={view === name}
            onClick={() => model.choose(name)}
          >
            {VIEW_LABELS[name]}
          </button>
        ))}
      </div>
      <label class="flex items-center gap-2 text-xs font-semibold tracking-widest text-text-muted uppercase">
        <theme-input
          type="checkbox"
          checked={model.auto.value}
          disabled={!canAuto.value}
          onChange={(e) => {
            const on = e.currentTarget.checked;
            writeAuto(on);
            model.setAuto(on);
          }}
        />
        Auto
        {hasUser.value && !canAuto.value && (
          <span class="font-normal tracking-normal normal-case">· Needs your iRacing ID</span>
        )}
      </label>
      <SchedulePicker
        schedules={socket.liveSchedules}
        scheduleId={socket.liveScheduleId}
        onPick={(id) => socket.pickSchedule(id)}
      />
      {/* It steers only the Driver and Spotter feeds; on a phone it would push the view's buttons to a third row. */}
      {view !== 'schedule' && (
        <CarPicker
          race={raceData}
          scope={socket.scope}
          onSelect={(carIdx) => socket.select(carIdx)}
        />
      )}
      <span class="ml-auto flex items-center gap-4">
        {view === 'spotter' && (
          <>
            {/* One drawer at a time (Docs/Specs/race-control-insights-drawer.md): opening one closes the other. */}
            <button
              ref={insightsButton}
              type="button"
              class="ht-navkey flex cursor-pointer items-center gap-2"
              aria-expanded={insightsOpen.value}
              aria-controls="insights-drawer"
              onClick={() => {
                if (insightsOpen.value) return closeInsights();
                cameraOpen.value = false;
                insightsOpen.value = true;
              }}
            >
              <ChartLine size={16} aria-hidden="true" />
              Insights
            </button>
            {streaming && (
              <button
                ref={cameraButton}
                type="button"
                class="ht-navkey flex cursor-pointer items-center gap-2"
                aria-expanded={cameraOpen.value}
                aria-controls="camera-drawer"
                onClick={() => {
                  if (cameraOpen.value) return closeCamera();
                  insightsOpen.value = false;
                  cameraOpen.value = true;
                }}
              >
                <Video size={16} aria-hidden="true" />
                Camera
              </button>
            )}
          </>
        )}
        <LiveTag dashboard={dashboard} />
      </span>
    </div>
  );

  return (
    <AppLayout subHeader={subHeader} fill={view === 'spotter'}>
      <h1 class="sr-only">Race Control · {VIEW_LABELS[view]}</h1>
      {view === 'driver' && <DriverView race={race} dashboard={dashboard} />}
      {view === 'spotter' && (
        <SpotterView
          race={race}
          dashboard={dashboard}
          scope={socket.scope}
          connection={socket.statusSignal}
        />
      )}
      {view === 'schedule' && <ScheduleView scheduleId={socket.liveScheduleId.value} />}
      {streaming && (
        <CameraDrawer
          open={cameraOpen.value && view === 'spotter'}
          onClose={closeCamera}
          race={raceData}
          camera={camera}
        />
      )}
      <InsightsDrawer
        open={insightsOpen.value && view === 'spotter'}
        onClose={closeInsights}
        scope={socket.scope.value}
        race={raceData}
      />
    </AppLayout>
  );
}
