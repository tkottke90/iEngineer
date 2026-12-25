import type { CameraPanelState, FollowTarget } from '@iracing-engineer/types';
import { batch, signal, useComputed, useSignal, type ReadonlySignal } from '@preact/signals';
import { useCallback, useEffect, useMemo, useRef } from 'preact/hooks';
import { attempt, type Outcome } from '@/models/overlay-list.model';
import { requestUi, useCameraSwitch } from '@/services/camera.service';
import { accountActions, useCurrentUser } from '@/services/user.service';
import { useStableComputed } from '@/utilities/signals';
import {
  clientName,
  nowShowing,
  outcomeLine,
  pickClient,
  pushRecent,
  readCameraPrefs,
  selectedGroup,
  streamOf,
  writeCameraPref,
  type CameraPrefs,
} from './camera.utils';

/** How long iRacing gets to follow an applied switch before the controls say it did not. */
const APPLY_CHECK_MS = 3_000;

/** A car number, or a target iRacing picks the car for. */
export type SwitchTo = string | { follow: FollowTarget };

/** Switches to `to` with camera `group` (the selected group when omitted); `control` names the button pressed. */
export type SwitchCar = (control: string, to: SwitchTo, group?: number) => void;

export interface CameraControlInputs {
  camera: ReadonlySignal<CameraPanelState | null>;
  /** False stops the applied-but-unchanged check (the drawer closing). */
  active: boolean;
}

/**
 * The camera control's behaviour, shared by the Spotter's Camera drawer and Stream Overview: which client is targeted,
 * what it shows, switching, and why a switch failed (Docs/Specs/stream-control-overview.md).
 */
export function useCameraControl({ camera, active }: CameraControlInputs) {
  // Storage is read once; the prefs, search and last outcome outlive closing the drawer.
  const prefs = useMemo(() => signal<CameraPrefs>(readCameraPrefs()), []);
  const query = useSignal('');
  const pressed = useSignal<string | null>(null);
  const { pending, result, switchTo } = useCameraSwitch();

  const clients = useComputed(() => camera.value?.clients ?? []);
  // Each push brings a new array; keeping the old one while equal stops the groups re-rendering (and rewriting an open
  // dropdown) five times a second.
  const groups = useStableComputed(() => camera.value?.groups ?? []);
  const cars = useComputed(() => camera.value?.cars ?? []);
  const target = useComputed(() => pickClient(clients.value, prefs.value.clientId));
  const name = useComputed(() =>
    target.value ? clientName(target.value.clientId, clients.value.length) : 'Racing PC',
  );
  const current = useComputed(() => target.value?.current ?? null);
  const group = useComputed(() =>
    selectedGroup(current.value, prefs.value.recentGroups, groups.value),
  );
  const carNow = useComputed(() => current.value?.carNumber ?? null);
  const canSwitch = useComputed(
    () =>
      Boolean(camera.value?.available && target.value?.available) &&
      pending.value === null &&
      group.value !== null,
  );
  const state = useComputed(() => {
    const t = target.value;
    return t ? (t.available ? 'Ready' : (t.reason ?? 'Unavailable')) : 'Not connected';
  });
  const stateClass = useComputed(() =>
    target.value?.available ? 'text-brand-500' : 'text-danger-500',
  );
  const inCar = useComputed(() => (target.value?.inCar ? ' · driver in the car' : ''));
  const showing = useComputed(() => nowShowing(current.value, cars.value));

  // An applied switch the camera has not followed after APPLY_CHECK_MS: the request, and whether the time is up.
  const awaited = useSignal<{ carNumber: string; group: number } | null>(null);
  const overdue = useSignal(false);
  const checkTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stopCheck = useCallback(() => {
    clearTimeout(checkTimer.current);
    batch(() => {
      awaited.value = null;
      overdue.value = false;
    });
  }, [awaited, overdue]);
  useEffect(() => stopCheck, [active, stopCheck]);

  const failure = useComputed((): string | null => {
    const t = target.value;
    if (!t) return 'No racing client connected';
    if (!t.available) return t.reason ?? `${name.value} can't take a command`;
    if (!camera.value?.available) return camera.value?.reason ?? 'Camera unavailable';
    const asked = awaited.value;
    const now = current.value;
    if (
      asked &&
      overdue.value &&
      (now?.carNumber !== asked.carNumber || now.group !== asked.group)
    ) {
      return `${name.value} applied it, but iRacing still shows ${showing.value}`;
    }
    return result.value ? outcomeLine(result.value, name.value) : null;
  });

  const save = <K extends keyof CameraPrefs>(key: K, value: CameraPrefs[K]) => {
    prefs.value = { ...prefs.peek(), [key]: value };
    writeCameraPref(key, value);
  };

  const user = useCurrentUser();
  const stream = useComputed(() =>
    streamOf(prefs.value.streamUrl, user.value?.preferences.streaming.url ?? null),
  );

  /**
   * Saves the stream URL (Docs/Specs/preferences.md §3): for this browser only, or for the account, which also drops
   * this browser's own so the saved one plays. Null removes the URL that is playing.
   */
  const saveStream = async (
    url: string | null,
    browserOnly: boolean,
  ): Promise<Outcome<unknown>> => {
    if (url === null && stream.peek().source === 'browser') {
      save('streamUrl', null);
      return { ok: true, value: null };
    }
    if (browserOnly && url !== null) {
      save('streamUrl', url);
      return { ok: true, value: url };
    }
    const outcome = await attempt(
      () => accountActions.setPreferences({ streaming: { url } }),
      'account',
    );
    if (outcome.ok) save('streamUrl', null);
    return outcome;
  };

  const uiVisible = useComputed(() => target.value?.uiVisible ?? null);
  const uiPending = useSignal(false);
  const uiFailure = useSignal<string | null>(null);
  const toggleUi = async () => {
    const t = target.peek();
    if (!t || t.uiVisible === undefined || uiPending.peek()) return;
    batch(() => {
      uiPending.value = true;
      uiFailure.value = null;
    });
    const outcome = await requestUi({ targetClientId: t.clientId, visible: !t.uiVisible });
    batch(() => {
      uiPending.value = false;
      uiFailure.value = outcomeLine(outcome, name.peek());
    });
  };

  const switchCar: SwitchCar = async (control, to, toGroup = group.peek() ?? undefined) => {
    const t = target.peek();
    if (!t || toGroup === undefined) return;
    stopCheck();
    pressed.value = control;
    const carNumber = typeof to === 'string' ? to : null;
    const outcome = await switchTo({
      targetClientId: t.clientId,
      ...(typeof to === 'string' ? { carNumber: to } : to),
      group: toGroup,
    });
    const applied = outcome.kind === 'result' && outcome.result.outcome === 'applied';
    const recentGroups = applied
      ? pushRecent(prefs.peek().recentGroups, toGroup, groups.peek())
      : null;
    batch(() => {
      pressed.value = null;
      if (recentGroups) prefs.value = { ...prefs.peek(), recentGroups };
      // A followed target's car is iRacing's choice, so there is nothing to check it against.
      if (applied && carNumber !== null) awaited.value = { carNumber, group: toGroup };
    });
    if (recentGroups) writeCameraPref('recentGroups', recentGroups);
    if (applied && carNumber !== null) {
      checkTimer.current = setTimeout(() => {
        overdue.value = true;
      }, APPLY_CHECK_MS);
    }
  };

  return {
    prefs,
    query,
    pressed,
    clients,
    groups,
    cars,
    target,
    name,
    current,
    group,
    carNow,
    canSwitch,
    state,
    stateClass,
    inCar,
    showing,
    failure,
    switchCar,
    followSupported: useComputed(() => target.value?.followSupported === true),
    uiVisible,
    uiFailure,
    uiAvailable: useComputed(
      () => Boolean(target.value?.available) && uiVisible.value !== null && !uiPending.value,
    ),
    toggleUi,
    pickClient: (clientId: string) => save('clientId', clientId),
    stream,
    saveStream,
  };
}

export type CameraControl = ReturnType<typeof useCameraControl>;
