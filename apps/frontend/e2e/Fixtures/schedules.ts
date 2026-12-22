// The schedules database.sql seeds, as the suites refer to them. Keep the two in step: a name changed there is changed
// here.

export const SCHEDULES = {
  draft: { name: 'Nürburgring 24 Hours' },
  signupOpen: { name: 'Watkins Glen 6 Hours', owner: 'Alex Moreau' },
  final: { name: 'Petit Le Mans' },
  /** Jordan's, signup open, all four members: a schedule half signed up. */
  planner: { name: 'Spa 8 Hours', slots: 8, driversFilled: 5, spottersFilled: 3 },
  live: {
    name: 'Sebring 12 Hours',
    /** The iRacing subsession it is linked to, and the team's car in it. */
    sessionBase: '90000001',
    carIdx: 12,
    /** As session_cars has it. */
    carNumber: '12',
    lapTimeS: 125,
    /** Who is in the car, and their iRacing customer id. */
    inTheCar: 'Tom Becker',
    inTheCarId: '900004',
  },
} as const;
