---
title: Troubleshooting overlays
group: Styles and sharing
order: 15
---

## "Overlay not found"

{% shot "overlay-not-found", "What OBS shows for a dead address", width=420 %}

The address no longer works. It was reset, the overlay was deleted or its slug changed, or it is no longer shared with you. [Copy it again](/docs/stream-control/add-to-obs/).

## Template error

{% shot "overlay-error", "A mistake in a template", width=420 %}

The card names the file, line and column. Fix it in the editor; **Preview** shows the same error
before it reaches OBS.

## Other problems

| Problem                           | Check                                                            |
| --------------------------------- | ---------------------------------------------------------------- |
| Drivers you don't know            | That is sample data: the address's owner isn't in a live session |
| Values never change               | **Live** is on for the overlay                                   |
| Values show `—`                   | The car doesn't send that value                                  |
| A change doesn't appear           | It is saved. A non-live overlay needs the OBS source refreshed   |
| Images or fonts from another site | They must use `https`                                            |
