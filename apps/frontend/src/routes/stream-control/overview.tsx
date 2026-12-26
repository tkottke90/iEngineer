import { useComputed, useSignal } from '@preact/signals';
import { useCallback, useEffect, useMemo, useRef } from 'preact/hooks';
import {
  AllGroups,
  Cars,
  ClientPicker,
  FailureLine,
  KEY,
  NowShowing,
  QuickTargets,
  Stream,
} from '@/components/camera/camera-controls';
import { useCameraControl } from '@/components/camera/use-camera-control';
import { ShotsPanel } from '@/components/shots/shots-panel';
import { TriggersButton, TriggersDrawer } from '@/components/triggers/triggers-drawer';
import { createTriggersModel } from '@/models/triggers.model';
import { createObsModel } from '@/models/obs.model';
import { LiveTag } from '@/components/layout/status-tags';
import { useDashboard, useRaceState } from '@/services/race-control.service';
import { cn } from '@/utilities/cn';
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
  const hasObs = useComputed(() => obs.configured.value.length > 0);

  const triggers = useMemo(() => createTriggersModel(), []);
  useEffect(() => triggers.subscribe(), [triggers]);
  const triggersOpen = useSignal(false);
  const triggersButton = useRef<HTMLButtonElement>(null);
  const closeTriggers = useCallback(() => {
    triggersOpen.value = false;
    triggersButton.current?.focus();
  }, [triggersOpen]);

  return (
    <StreamControlLayout
      page="overview"
      fill
      actions={
        <>
          {hasObs.value && (
            <TriggersButton model={triggers} open={triggersOpen} buttonRef={triggersButton} />
          )}
          <LiveTag dashboard={dashboard} />
        </>
      }
    >
      {triggersOpen.value && <TriggersDrawer model={triggers} onClose={closeTriggers} />}
      {/* Phones dissolve the columns and order the panels themselves, shots first. Wide screens are two columns: stream, shots and camera groups on the left. */}
      <div class="flex flex-col gap-4 lg:grid lg:h-full lg:min-h-0 lg:grid-cols-3 lg:grid-rows-[minmax(0,1fr)] lg:gap-6">
        <div class="contents lg:col-span-2 lg:flex lg:min-h-0 lg:flex-col lg:gap-6 lg:overflow-y-auto">
          <div class="order-1 shrink-0 empty:hidden lg:order-2">
            <ShotsPanel obs={obs} camera={camera} />
          </div>
          {/* As tall as the video. Its width is capped by the window's height, so the shots stay in view. */}
          <section
            aria-label="Stream"
            class="ht-plate order-2 flex w-full shrink-0 flex-col lg:order-1 lg:max-w-[calc((100dvh-29rem)*16/9+3rem)] lg:self-center"
          >
            <Stream stream={cam.stream} onSave={cam.saveStream} />
          </section>
          <section aria-label="Camera groups" class="ht-plate order-4 shrink-0 lg:order-3">
            <AllGroups
              groups={cam.groups}
              group={cam.group}
              carNow={cam.carNow}
              canSwitch={cam.canSwitch}
              pressed={cam.pressed}
              onSwitch={cam.switchCar}
            />
          </section>
        </div>
        <div class="contents lg:flex lg:min-h-0 lg:flex-col lg:gap-6">
          <section aria-label="Camera" class="ht-plate order-3 flex flex-col gap-3 lg:order-none">
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
              <p class="m-0 text-sm">
                {cam.name} · <span class={cam.stateClass}>{cam.state}</span>
                <span class="text-text-muted">{cam.inCar}</span>
              </p>
              <ClientPicker clients={cam.clients} target={cam.target} onPick={cam.pickClient} />
              {/* Lit while iRacing's own interface is on the racing PC's screen. */}
              <button
                type="button"
                class={cn(KEY, 'ml-auto')}
                aria-pressed={cam.uiVisible.value === true}
                disabled={!cam.uiAvailable.value}
                title={
                  cam.uiVisible.value === null
                    ? 'The racing PC does not report iRacing’s interface'
                    : cam.uiVisible.value
                      ? 'Hide iRacing’s on-screen interface'
                      : 'Show iRacing’s on-screen interface'
                }
                onClick={() => void cam.toggleUi()}
              >
                iRacing UI
              </button>
            </div>
            <NowShowing value={cam.showing} />
            <FailureLine text={cam.failure} />
            <FailureLine text={cam.uiFailure} />
            <QuickTargets
              race={race}
              cars={cam.cars}
              canSwitch={cam.canSwitch}
              pressed={cam.pressed}
              onSwitch={cam.switchCar}
              followSupported={cam.followSupported}
            />
          </section>
          <section
            aria-label="Cars"
            class="ht-plate order-5 flex flex-col lg:order-none lg:min-h-0 lg:flex-1"
          >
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
