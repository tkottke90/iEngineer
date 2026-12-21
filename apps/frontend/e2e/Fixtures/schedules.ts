// The schedules database.sql seeds, as the suites refer to them. Keep the two in step: a name changed there is changed
// here.

export const SCHEDULES = {
  draft: { name: 'Nürburgring 24 Hours' },
  signupOpen: { name: 'Watkins Glen 6 Hours', owner: 'Alex Moreau' },
  final: { name: 'Petit Le Mans' },
  live: {
    name: 'Sebring 12 Hours',
    /** The iRacing subsession it is linked to, and the team's car in it. */
    sessionBase: '90000001',
    carIdx: 12,
    lapTimeS: 125,
    /** Who is in the car, and their iRacing customer id. */
    inTheCar: 'Tom Becker',
    inTheCarId: '900004',
  },
} as const;
