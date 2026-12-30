---
title: History and undo
group: Planning
order: 10
---

Every change is recorded with who made it and when. The **History** panel shows the newest. Select
**All history** for the rest.

{% shot "history-drawer", "The full history", width=480 %}

- **Undo** reverses that one change. It is refused if a later change touched the same thing: undo the
  later one first. You can undo an undo.
- **Restore to here** puts every driver and spotter position back to how it was at that point.

| Change                                        | Who can undo it |
| --------------------------------------------- | --------------- |
| Positions, pins, applied plans                | Any member      |
| Settings, rules, status                       | The owner       |
| Someone's availability or preferences         | That member     |
| Joining, removing, creating, copying, linking | Nobody          |

Undo never changes what was recorded in the race, or a slot already driven. To fix the record, see
[Correct the record](/docs/scheduler/correct-the-record/).

If two people change the same thing, the later one wins. The other is told it was overwritten.
