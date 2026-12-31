---
title: Scenes and shots
group: Run the broadcast
order: 3
---

A **shot** is an OBS scene and an iRacing camera changed together. The Shots panel appears on the
Overview once [OBS is connected](/docs/client-application/obs/). It is the only way to switch scenes
from the web app.

{% shot "shots-panel", "A shot ready to take" %}

## Take a shot

1. Choose a **Scene**, with a **Transition** and **Duration** if you want.
2. Choose a **Camera** and a **Car**.
3. Select **Take**.

Leave either side on **Don't change** to switch only the other. If one side fails, the other still
happens, and the panel says why.

**On air** shows the scene and car now showing, and for how long. **Back** returns to the one
before. It remembers changes made here and scene changes made in OBS, not camera changes made inside
iRacing.

## Save shots

{% shot "shot-save", "Naming a shot" %}

Set the panel up and select **Save as…**. Selecting a saved shot fills the panel; **Take** puts it on
air. **Save** updates it and **Delete** removes it. You can save 50.

A car chosen as **Us**, **Ahead** and so on is worked out when you take the shot, so it stays right as
positions change. A car number only works while that car is in the session.

{% shot "shot-missing", "A shot whose scene is no longer in OBS" %}

⚠ marks a shot with a scene or camera that isn't there now.

## Several PCs

With more than one OBS or racing PC, choose **OBS on** and **Camera on**.

## Scene delay

If your video lags the camera change, set **Change the scene … ms after the camera** on the
**Broadcast** tab, up to 2000. It applies to every take that changes both.

{% future %}
Shots have been tried by hand, not yet confirmed in a real broadcast. Try yours before you rely on
them.
{% endfuture %}
