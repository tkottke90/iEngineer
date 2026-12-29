# Screenshots

Taken from the e2e stack's seeded data by the suites in `apps/frontend/e2e/Screenshots/` (design: `Docs/Specs/e2e-screenshots.md`).

| Image                                       | Shows                                                                                                                                                                                                               |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schedule-planner-desktop.png`              | Spa 8 Hours as its owner plans it: the setup, the signup slots half filled by four members, their preferences and team                                                                                              |
| `schedule-planner-phone.png`                | The same schedule's signup slots on a phone                                                                                                                                                                         |
| `schedule-planner-large-team-desktop.png`   | Daytona 24 Hours with a team of eight: the signup slots half filled, and the whole team with what each has taken                                                                                                    |
| `schedule-planner-large-team-phone.png`     | The same schedule's signup slots on a phone                                                                                                                                                                         |
| `race-control-schedule-on-plan-desktop.png` | Bathurst 12 Hour live, 4 h 15 m in with routine stops: on plan, who is in the car, who is next, and the plan against the forecast                                                                                   |
| `race-control-schedule-desktop.png`         | Sebring 12 Hours live after two repair stops: off plan and behind it, the incident's phases and cost above the plan against the forecast, and the ways to adjust                                                    |
| `race-control-schedule-repair-desktop.png`  | Bathurst 12 Hour with a 30 min repair half done (12:43 left): the repair block to scale in the forecast row, the cursor flag in it, the later slots pushed back by it, and the default way to adjust                |
| `race-control-schedule-preview-desktop.png` | The same repair with the alternative way to adjust selected: its forecast row (labelled Preview) has the next driver straight after the repair, and its card has the green border and fill with its Preview key lit |
| `spotter-desktop.png`                       | The Spotter mid-race: the track, ahead and behind, around us, standings, the pit plan and the events feed                                                                                                           |
| `spotter-phone.png`                         | The Spotter on a phone                                                                                                                                                                                              |
| `driver-desktop.png`                        | Race Control's Driver view mid-race: position, delta, fuel with its tank gauge and last lap, pit in, the gaps, the inputs and the stint                                                                             |
| `driver-phone.png`                          | The Driver view on a phone                                                                                                                                                                                          |
| `spotter-laps-desktop.png`                  | The Spotter's Pit plan on its Laps tab: the stint being driven with its laps, then the team's earlier stints with each driver's average pace and fuel                                                               |
| `spotter-laps-phone.png`                    | The same Laps tab on a phone                                                                                                                                                                                        |
| `spotter-repairs-optional-desktop.png`      | The Spotter's Pit plan with 5 min of optional repairs in the pit menu and none required                                                                                                                             |
| `spotter-repairs-optional-phone.png`        | The same on a phone                                                                                                                                                                                                 |
| `spotter-repairs-desktop.png`               | The Pit plan with 10 min of required and 5 min of optional repairs                                                                                                                                                  |
| `spotter-repairs-phone.png`                 | The same on a phone                                                                                                                                                                                                 |
| `get-client-desktop.png`                    | The Get client page: the Windows executable and installer with their sizes, from the e2e run's fake GitHub                                                                                                          |

Two more are variants of the Schedule view taken with one-off seed data. No suite takes them, so the command below does not refresh them:

- `race-control-schedule-oversleep-desktop.png`: the scheduled driver of slot 5 over-slept, so Tom Becker drives a second stint in a row: the plan shows Jordan Hayes, the forecast Tom.
- `race-control-schedule-swap-desktop.png`: Priya Natarajan drives Jordan Hayes's slot 5, and the team gave Jordan her slot 7.

To take them again, with Redis and PostgreSQL up (`docker compose -f infra/docker-compose.yml up -d redis postgres`) and `apps/frontend/e2e/.env` set:

```bash
npm run e2e:screenshots -w apps/frontend
```

Look at the images before committing them.
