---
title: Replay a telemetry file
order: 6
---

Replay sends a recorded iRacing telemetry file (`.ibt`) to your server as if it were happening now.
Use it to try your setup without driving.

You must be signed in, and iRacing must be closed. A replay stops if iRacing starts.

## Get a file

iRacing writes `.ibt` files only while disk telemetry logging is on. Press **Alt+L** in the car to
turn it on (iRacing's default key). Files go to `iRacing\telemetry` in your Documents folder, where
**Choose file…** opens.

## Start one

1. Open **Replay** and select **Choose file…**.

{% shot "client-replay-file", "A chosen file", width=640 %}

2. Check the details and any warning about data the file doesn't hold.
3. Select **Start replay**, then **Publish**.

**Your server records a replay as a real session**, separate from the original. You can see it if
the file is your own driving and your [iRacing account is linked](/docs/user-preferences/iracing-account/).
With someone else's file, or no linked account, you may not see it at all. A replay doesn't link your
account for you.

## While it plays

{% shot "client-replay-playing", "A replay in progress", width=640 %}

**Pause**, **Resume**, **Stop** and **Speed** (0.5× to 20×) control it.

## What a file lacks

An `.ibt` file holds only **your car**, and only while you were driving. Other cars are absent, so
standings and gaps to others stay empty.
