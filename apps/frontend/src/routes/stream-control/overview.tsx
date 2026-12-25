import { useComputed } from '@preact/signals';
import { useEffect, useMemo } from 'preact/hooks';
import {
  AllGroups,
  Cars,
  ClientPicker,
  FailureLine,
  NowShowing,
  QuickTargets,
  Stream,
} from '@/components/camera/camera-controls';
import { useCameraControl } from '@/components/camera/use-camera-control';
import { ObsPanel } from '@/components/obs/obs-panel';
import { ShotsPanel } from '@/components/shots/shots-panel';
import { createObsModel } from '@/models/obs.model';
import { LiveTag } from '@/components/layout/status-tags';
import { useDashboard, useRaceState } from '@/services/race-control.service';
import { StreamControlLayout } from './stream-control';

/** Stream Overview: shots, and the camera and OBS controls on a full page (Docs/Specs/stream-control-overview.md, layout B). */
export function StreamOverview() {
  const raceState = useRaceState();
  const dashboard = useDashboard();
  const race = useComputed(() => raceState.value.data);
  const camera = useComputed(() => dashboard.value.data?.camera ?? null);
  const cam = useCameraControl({ camera, active: true });
  const obs = useMemo(() => createObsModel(), []);
  useEffect(() => obs.subscribe(), [obs]);

  return (
    <StreamControlLayout page="overview" fill actions={<LiveTag dashboard={dashboard} />}>
      <div class="flex flex-col gap-4 lg:h-full lg:min-h-0 lg:gap-6">
        <ShotsPanel obs={obs} camera={camera} />
        <div class="flex flex-col gap-4 lg:grid lg:min-h-0 lg:flex-1 lg:grid-cols-[2fr_1fr] lg:gap-6">
          <section
            aria-label="Camera"
            class="ht-plate flex flex-col gap-3 lg:min-h-0 lg:overflow-y-auto"
          >
            {/* Capped by the window's height, so the controls under it stay in view. */}
            <div class="w-full lg:max-w-[calc((100dvh-30rem)*16/9)]">
              <Stream stream={cam.stream} onSave={cam.saveStream} />
            </div>
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
              <p class="m-0 text-sm">
                {cam.name} · <span class={cam.stateClass}>{cam.state}</span>
                <span class="text-text-muted">{cam.inCar}</span>
              </p>
              <ClientPicker clients={cam.clients} target={cam.target} onPick={cam.pickClient} />
            </div>
            <NowShowing value={cam.showing} />
            <FailureLine text={cam.failure} />
            <QuickTargets
              race={race}
              cars={cam.cars}
              canSwitch={cam.canSwitch}
              pressed={cam.pressed}
              onSwitch={cam.switchCar}
            />
            <AllGroups
              groups={cam.groups}
              group={cam.group}
              carNow={cam.carNow}
              canSwitch={cam.canSwitch}
              pressed={cam.pressed}
              onSwitch={cam.switchCar}
            />
          </section>
          <div class="flex flex-col gap-4 lg:min-h-0 lg:gap-6">
            <ObsPanel model={obs} />
            <section aria-label="Cars" class="ht-plate flex flex-col lg:min-h-0 lg:flex-1">
              <Cars
                cars={cam.cars}
                query={cam.query}
                canSwitch={cam.canSwitch}
                pressed={cam.pressed}
                onSwitch={cam.switchCar}
                detail={race}
                current={cam.carNow}
                fill
              />
            </section>
          </div>
        </div>
      </div>
    </StreamControlLayout>
  );
}
