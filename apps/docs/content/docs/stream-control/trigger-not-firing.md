---
title: When a trigger doesn't switch
group: Run the broadcast
order: 5
---

## You just did something yourself

For 10 seconds after you take a shot, press a camera button, press **Back** or change scene in OBS, a
**Switch** rule only lines its shot up, so it doesn't fight you.

{% shot "shot-lined-up", "A shot lined up by a rule" %}

**Take** puts it on air. A newer one replaces it.

## You are in the car

iRacing locks the view to your own car while you drive, so a rule switches **the scene only**. For
**Tow** and **Repairs**, the camera move waits: if you get out while still in the pits, it happens
then.

## The rule is marked

{% shot "trigger-problem", "Two rules that cannot work" %}

| Mark                 | Fix                                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------------------- |
| Its shot was deleted | Edit the rule and choose another                                                                     |
| No data for this     | Join a session with your camera PC, and [update](/docs/installation-setup/updating/) the desktop app |

## Check the simple things

- **All rules** is on. It turns itself off after a server restart or a new session.
- The rule is on.
- The change happened **after** you turned it on.
- A higher rule didn't fire at the same moment.
