---
title: Your overlays
group: Overlays
order: 6
---

An **overlay** is a web page that shows live race data, drawn by OBS over your video.

{% shot "overlay-list", "The Overlays tab" %}

A new server comes with one, **Driver tag**, which belongs to the first person to sign in. **All**, **Mine** and **Shared with me**
filter the list.

## Make one

Select **New overlay** and give it a name. The **slug** is its short name in the address. Width and
height are optional.

{% shot "overlay-new", "A new overlay", width=420 %}

It starts with a working page, `index.njk`, and a stylesheet. Then
[edit it](/docs/stream-control/edit-overlay/).

## On each card

- **Live** keeps the overlay updating. Off, it draws once and changes only when OBS reloads it.
- **Copy URL** copies your [OBS address](/docs/stream-control/add-to-obs/).
- **Duplicate** (or **Make a copy**) makes your own editable copy.
- **Share** and **Delete** are for the owner. Deleting stops every address for it at once.
