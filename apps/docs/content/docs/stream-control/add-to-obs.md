---
title: Add an overlay to OBS
group: Overlays
order: 7
---

{% shot "overlay-url", "The address buttons in the editor", width=560 %}

1. Select **Copy URL**, on the overlay's card or in the editor.
2. In OBS, add a **Browser** source and paste it as the URL.
3. Set the source's width and height to the overlay's.

## The address is a secret

OBS doesn't sign in, so anyone with the address can see the overlay, and your race data in it. Don't
show it on stream. Each person gets their own address.

{% shot "overlay-reset-url", "Resetting an address", width=420 %}

If it gets out, select **Reset URL**. The old one stops at once, and you paste the new one into OBS.
It changes only your address. Changing an overlay's slug changes the address too.

## What it shows

It shows the live session of **the person whose address it is**: the one they joined first, from
their car. With no live session it shows **sample data**, with made-up drivers. So if you see names
you don't know, you aren't in a session, or the address belongs to someone who isn't.

To design against sample data on purpose, add `?source=sample` to the address.
