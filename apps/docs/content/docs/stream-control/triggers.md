---
title: Automate with triggers
group: Run the broadcast
order: 4
---

A **trigger** takes a saved shot when something happens in the race. Make rules on the **Broadcast**
tab. You need a [saved shot](/docs/stream-control/shots/) first.

{% shot "triggers-list", "The rules, highest priority first" %}

## Make a rule

{% shot "trigger-edit", "Editing a rule", width=420 %}

1. Select **+ Add rule** and name it.
2. Choose **When**, then the **Shot**.
3. Choose **Then**: **Switch to it**, or **Line it up for me to take**.

| When                           | Fires when                                                 |
| ------------------------------ | ---------------------------------------------------------- |
| Pit road: enters, leaves       | Your car goes onto or off pit road                         |
| Pit stall: enters, leaves      | It arrives in or leaves its stall                          |
| Tow starts                     | It is being towed                                          |
| Repairs start                  | Required repairs in the pits exceed your number of seconds |
| Caution, Green after a caution | The full-course flag comes out or clears                   |
| White flag, Chequered flag     | The flag comes out                                         |
| Rain: starts, stops            | Rain begins or ends, held for 30 seconds                   |
| Track declared wet, dry        | The declaration changes                                    |

"Your car" is the one your camera PC is in. A tow doesn't count as entering pit road or the stall.

## Priority

If several rules fire at once, the **highest in the list** acts and the rest are skipped. Move rules
with ↑ and ↓. You can have 30.

## Turn them on

{% shot "triggers-drawer", "Turning rules on and off from the Overview", width=380 %}

**All rules** is the master switch. Turn it on from the Broadcast tab or the **Triggers** button on
the Overview, which also turns single rules on and off and shows what fired last.

**The master switch starts off.** It goes off again when the server restarts or your camera PC joins
a different session. Turning a rule on never fires it for something already happening.

{% future %}
Some of this, including the pit stall conditions, weather values and the Most exciting and Crashes
cameras, hasn't been tried on real iRacing yet. Watch your rules in a practice session first.
{% endfuture %}
