/** Stream Control's answers: the race of `race.ts`, with the user's OBS, saved shots and triggers. */
import type { ObsView, ShotsView, TriggerRule, TriggersView } from '@iracing-engineer/types';
import { CAMERA_DASHBOARD, raceApi, raceChannels } from './race-control';
import { NOW } from './race';

export { NOW };
export { SCOPE } from './race-control';

const SCENES = ['Race', 'Pit lane', 'Replay', 'Weather'];
const TRANSITIONS = ['Cut', 'Fade', 'Stinger'];

export const OBS: ObsView = {
  clients: [
    {
      clientId: 'rig-windows',
      online: true,
      state: {
        v: 1,
        status: 'connected',
        computerName: 'RACE-PC',
        currentScene: 'Race',
        scenes: SCENES,
        transitions: TRANSITIONS,
        currentTransition: 'Fade',
        transitionDurationMs: 300,
      },
      setup: { computerName: 'RACE-PC', scenes: SCENES, transitions: TRANSITIONS },
    },
  ],
  lastResult: null,
};

export const SHOTS: ShotsView = {
  saved: [
    {
      id: 1,
      name: 'Pit stop',
      content: {
        obs: { scene: 'Pit lane', transition: 'Fade', durationMs: 400 },
        camera: { groupName: 'Chase', car: { role: 'us' } },
      },
    },
    {
      id: 2,
      name: 'Battle ahead',
      content: { obs: { scene: 'Race' }, camera: { groupName: 'TV1', car: { role: 'ahead' } } },
    },
    {
      id: 3,
      name: 'Onboard',
      content: { obs: null, camera: { groupName: 'Cockpit', car: { role: 'us' } } },
    },
  ],
  savedError: null,
  computers: { obs: null, camera: null },
  since: NOW - 252_000,
  canGoBack: true,
  linedUp: null,
};

/** A saved shot whose scene has since been removed from OBS. */
export const SHOTS_MISSING: ShotsView = {
  ...SHOTS,
  saved: [
    ...SHOTS.saved,
    { id: 4, name: 'Podium', content: { obs: { scene: 'Podium' }, camera: null } },
  ],
};

export const SHOTS_LINED_UP: ShotsView = {
  ...SHOTS,
  linedUp: { ruleName: 'Pit entry', content: SHOTS.saved[0]!.content, at: NOW - 4_000 },
};

const rule = (
  id: number,
  name: string,
  condition: TriggerRule['condition'],
  shotId: number,
  more: Partial<TriggerRule> = {},
): TriggerRule => ({
  id,
  name,
  condition,
  shotId,
  mode: 'switch',
  enabled: true,
  problem: null,
  ...more,
});

export const TRIGGERS: TriggersView = {
  armed: true,
  sceneDelayMs: 200,
  error: null,
  last: {
    ruleName: 'Pit entry',
    shotName: 'Pit stop',
    at: NOW - 42_000,
    outcome: 'switched',
    detail: null,
  },
  rules: [
    rule(1, 'Repairs', { type: 'repairs', seconds: 30 }, 1),
    rule(2, 'Pit entry', { type: 'pit_enter' }, 1),
    rule(3, 'Back on track', { type: 'pit_leave' }, 3),
    rule(4, 'Rain', { type: 'rain_start' }, 2, { mode: 'line_up', enabled: false }),
  ],
};

/** One rule's shot was deleted, and nothing reports the weather another watches. */
export const TRIGGERS_PROBLEM: TriggersView = {
  ...TRIGGERS,
  rules: [
    rule(1, 'Repairs', { type: 'repairs', seconds: 30 }, 9, { problem: 'shot_deleted' }),
    rule(2, 'Pit entry', { type: 'pit_enter' }, 1),
    rule(3, 'Wet track', { type: 'wet' }, 2, { problem: 'no_data' }),
  ],
};

export const streamApi = (): Record<string, unknown> => raceApi(undefined, CAMERA_DASHBOARD);

export const streamChannels = (
  shots: ShotsView = SHOTS,
  triggers: TriggersView = TRIGGERS,
): Record<string, unknown> => ({
  ...raceChannels(undefined, CAMERA_DASHBOARD),
  obs: OBS,
  shots,
  triggers,
});
