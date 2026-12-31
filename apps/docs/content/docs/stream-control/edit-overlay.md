---
title: Edit an overlay
group: Overlays
order: 8
---

{% shot "overlay-editor", "The editor" %}

The files are on the left, with the settings under them. Select a file to edit it. **+** makes a new
one and the arrow uploads images and fonts. `index.njk` is the page OBS loads.

## Preview

Select **Preview**. **Sample** draws made-up data; **Live** draws your current session. It shows your
unsaved changes.

{% shot "overlay-preview", "The preview with sample data", width=640 %}

## Save

Select **Save**. Live overlays in OBS reload within a few seconds.

{% shot "overlay-conflict", "The file changed while you were editing", width=480 %}

If someone else saved the file first, choose **Keep editing** to copy your work out, or
**Overwrite** to replace theirs.

## Settings

{% shot "overlay-settings", "Settings", width=360 %}

| Setting       | Meaning                                               |
| ------------- | ----------------------------------------------------- |
| Name, Slug    | The slug is part of the OBS address                   |
| Width, Height | The size you give the OBS source                      |
| Poll interval | How often a live overlay asks for new data            |
| Live data     | Off: draws once, until OBS reloads it                 |
| Style         | A [shared style](/docs/stream-control/styles/) to add |

A text file can be 1 MB, an image or font 5 MB, and an overlay 25 MB with up to 200 files.
