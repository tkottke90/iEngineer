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
import { ShotsPanel } from '@/components/shots/shots-panel';
import { createObsModel } from '@/models/obs.model';
import { LiveTag } from '@/components/layout/status-tags';
import { useDashboard, useRaceState } from '@/services/race-control.service';
import { StreamControlLayout } from './stream-control';

/** Stream Overview: shots and the camera controls on a full page (Docs/Specs/stream-control-overview.md, layout B). */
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
      {/* Phones stack these in source order, shots first. Wide screens are two columns, the stream above the shots. */}
      <div class="flex flex-col gap-4 lg:grid lg:h-full lg:min-h-0 lg:grid-cols-3 lg:grid-rows-[minmax(0,1fr)] lg:gap-6">
        <div class="flex flex-col gap-4 lg:col-span-2 lg:min-h-0 lg:gap-6 lg:overflow-y-auto">
          <div class="shrink-0 empty:hidden lg:order-2">
            <ShotsPanel obs={obs} camera={camera} />
          </div>
          {/* As tall as the video. Its width is capped by the window's height, so the shots stay in view. */}
          <section
            aria-label="Stream"
            class="ht-plate flex w-full shrink-0 flex-col lg:max-w-[calc((100dvh-29rem)*16/9+3rem)] lg:self-center"
          >
            <Stream stream={cam.stream} onSave={cam.saveStream} />
          </section>
        </div>
        <div class="flex flex-col gap-4 lg:min-h-0 lg:gap-6">
          <section aria-label="Camera" class="ht-plate flex flex-col gap-3">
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
    </StreamControlLayout>
  );
}
