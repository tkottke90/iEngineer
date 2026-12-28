// The timeline of `npm run sim -- --weekend` (Docs/Specs/session-phase-from-state.md): Practice, Qualify and Race, each
// walking through irsdk_SessionState. No step carries the green or a start bit, as for a server that missed the start.

export const STATE = { getInCar: 1, parade: 3, racing: 4, checkered: 5 };

// What iRacing sends with nothing out (fixtures/crash-telemetry/): startHidden | servicible.
const QUIET = 0x10040000;
const CHECKERED = 0x1;
const CAUTION = 0x4000;
const BLACK = 0x10000;

const step = (state, name, chip, flags = 0) => ({
  state,
  name,
  chip,
  flags: QUIET | flags,
  moving: state !== STATE.getInCar,
});

const getInCar = step(STATE.getInCar, 'get in car', 'Pre-session');
const racing = step(STATE.racing, 'racing', 'Green');
const checkered = step(STATE.checkered, 'checkered', 'Checkered', CHECKERED);

export const WEEKEND = [
  { sessionType: 'Practice', steps: [getInCar, racing, checkered] },
  { sessionType: 'Open Qualify', steps: [getInCar, racing, checkered] },
  {
    sessionType: 'Race',
    steps: [
      getInCar,
      step(STATE.parade, 'parade laps', 'Formation'),
      racing,
      step(STATE.racing, 'caution', 'Caution', CAUTION),
      racing,
      // Shown to the player's car only: the session's chip stays as it was.
      step(STATE.racing, 'black flag', 'Green', BLACK),
      racing,
      checkered,
    ],
  },
];
