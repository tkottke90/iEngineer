---
title: Write templates
group: Overlays
order: 10
---

Overlay pages are [Nunjucks templates](https://mozilla.github.io/nunjucks/templating.html). Its
documentation covers the language. This page covers what is particular to iEngineer.

{% raw %}

```njk
<ol>
  {% for car in standings %}
    <li>{{ car.position }} {{ car.name | initials }} {{ car.gapToLeader | gap }}</li>
  {% endfor %}
</ol>
<p>{{ player.lastLapTime | laptime }}</p>
```

{% endraw %}

## Filters for race values

| Filter     | Turns       | Into      |
| ---------- | ----------- | --------- |
| `laptime`  | 92.345      | 1:32.345  |
| `duration` | 3725        | 1:02:05   |
| `hms`      | 125         | 00:02:05  |
| `gap`      | 1.234       | +1.2      |
| `fixed`    | 3.4123      | 3.41      |
| `ordinal`  | 1           | 1st       |
| `pos`      | 1           | P1        |
| `initials` | Jane Driver | J. Driver |

The **Utility** tab inserts these, the charts and Nunjucks' own tags.

{% shot "overlay-utility", "The Utility tab", width=360 %}

## Live updates

A live overlay redraws in place, so CSS animations keep running. It dims nothing by itself: when data
is stale the page gets `data-iengineer-stale` on `<html>`, which you can style.

```css
[data-iengineer-stale] .tower {
  opacity: 0.5;
}
```

For your own scripts:

- `window.iengineer.on('update', fn)` calls `fn` with the data, now and on every change.
- `data-iengineer-preserve="class style"` on an element stops updates overwriting those attributes.

## What a page may load

Your files, inline scripts and styles, and stylesheets, fonts and images over `https`. A script can't
call other sites, keep cookies or storage, or open windows. Your server's owner can allow more with
`overlays.cspExtra` in the server config.
