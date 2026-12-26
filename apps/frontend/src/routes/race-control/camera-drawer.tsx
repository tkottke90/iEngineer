import type { CameraPanelState, RaceState } from '@iracing-engineer/types';
import type { ReadonlySignal } from '@preact/signals';
import { X } from 'lucide-preact';
import { useEffect, useRef } from 'preact/hooks';
import {
  Cars,
  ClientPicker,
  FailureLine,
  NowShowing,
  QuickTargets,
  RecentGroups,
  Stream,
} from '@/components/camera/camera-controls';
import { useCameraControl } from '@/components/camera/use-camera-control';

interface CameraDrawerProps {
  open: boolean;
  onClose: () => void;
  race: ReadonlySignal<RaceState | null>;
  camera: ReadonlySignal<CameraPanelState | null>;
}

/** Switches the game camera and shows the stream, beside the Spotter view (Docs/Specs/race-control-camera-drawer.md). */
export function CameraDrawer({ open, onClose, race, camera }: CameraDrawerProps) {
  const cam = useCameraControl({ camera, active: open });
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    closeButton.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    // A non-modal <dialog> (rendered open, never showModal()): the page beside it stays live and usable. The resets
    // undo the browser's dialog defaults: left:0 and margin:auto would pin it left and centre it, height:fit-content
    // would shrink it, and the white background and border would cover the plate.
    <dialog
      open
      id="camera-drawer"
      aria-label="Camera"
      class="ht-plate fixed inset-y-0 right-0 left-auto z-40 m-0 flex h-auto max-h-none w-[90%] max-w-none flex-col gap-4 overflow-y-auto border-0 bg-transparent text-text md:w-[50%]"
    >
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <h2 class="ht-plate-title">Camera</h2>
          <p class="mt-1 mb-0 text-sm">
            {cam.name} · <span class={cam.stateClass}>{cam.state}</span>
            <span class="text-text-muted">{cam.inCar}</span>
          </p>
        </div>
        <button
          ref={closeButton}
          type="button"
          aria-label="Close camera"
          class="cursor-pointer rounded-theme-sm p-1 text-text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-brand-500"
          onClick={onClose}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <ClientPicker clients={cam.clients} target={cam.target} onPick={cam.pickClient} />

      <Stream stream={cam.stream} onSave={cam.saveStream} />

      <NowShowing value={cam.showing} />
      <FailureLine text={cam.failure} />

      <QuickTargets
        race={race}
        cars={cam.cars}
        canSwitch={cam.canSwitch}
        pressed={cam.pressed}
        onSwitch={cam.switchCar}
        followSupported={cam.followSupported}
      />
      <RecentGroups
        prefs={cam.prefs}
        groups={cam.groups}
        group={cam.group}
        carNow={cam.carNow}
        canSwitch={cam.canSwitch}
        pressed={cam.pressed}
        onSwitch={cam.switchCar}
      />
      <Cars
        cars={cam.cars}
        query={cam.query}
        canSwitch={cam.canSwitch}
        pressed={cam.pressed}
        onSwitch={cam.switchCar}
      />
    </dialog>
  );
}
