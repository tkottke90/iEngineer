// The schedules database.sql seeds, as the suites refer to them. Keep the two in step: a name changed there is changed
// here.

export const SCHEDULES = {
  draft: { name: 'Nürburgring 24 Hours' },
  signupOpen: { name: 'Watkins Glen 6 Hours', owner: 'Alex Moreau' },
  final: { name: 'Petit Le Mans' },
  live: { name: 'Sebring 12 Hours', inTheCar: 'Tom Becker' },
} as const;
