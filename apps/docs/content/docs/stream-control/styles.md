---
title: Styles
group: Styles and sharing
order: 12
---

A **style** is a stylesheet, with its images and fonts, that several overlays share.

{% shot "style-list", "The Styles tab" %}

## Make one

Select **New style**, then edit its files. `style.css` is the one added to overlays.

{% shot "style-editor", "The style editor" %}

## Use it

Pick it under **Style** in an [overlay's settings](/docs/stream-control/edit-overlay/). It is loaded
**before** the overlay's own stylesheets, so the overlay can override it. Saving a style updates
every overlay that uses it.

The style's other files appear under the overlay's files. Select one to insert its path.

{% shot "style-assets", "A style's files in the overlay editor", width=360 %}

A style in use can't be deleted. Detach it from those overlays first.
