# Live Race View: Style Guide

Covers the live race view of the endurance schedule tool. The reference implementation is `live-race-view.html`, and the renders are `live-race-view-phone.png` (390 px), `live-race-view-tablet.png` (834 px) and `live-race-view-desktop.png` (1440 px). The data in them is invented.

Requirements this view answers are in `Docs/Product/endurance-schedule-requirements.md`.

## 1. Principles

1. **Glanceable first.** The top of the view answers three questions: who is in the car, who is next and when, and whether anything is wrong. Everything else is below or beside it.
2. **Dark only.** The team uses it at night. Nothing is white and nothing glows.
3. **Warn, never block.** Warnings sit inline in amber. There are no modal dialogs.
4. **Colour is never the only signal.** Every colour is paired with initials, an icon, a label or a pattern.
5. **Forecast is visibly different from fact.** Forecasts are faded with dashed outlines. Recorded facts are solid.

## 2. Tokens

### Colour

| Token | Value | Use |
|---|---|---|
| `--bg` | `#0e1116` | Page background, text on light chips |
| `--surface` | `#171b22` | Cards |
| `--surface-now` | `#1c2330` | The turn in progress |
| `--raised` | `#232b38` | Buttons |
| `--selected` | `#2f3b4f` | Selected segment or answer |
| `--border` | `#262c36` | Card borders, dividers, bar tracks |
| `--border-strong` | `#3a4556` | Button borders, dashed outlines, badges |
| `--text` | `#e8ebf0` | Body text |
| `--muted` | `#9aa4b2` | Labels, secondary text |
| `--subtle` | `#cbd5e1` | Badge text |
| `--accent` | `#60a5fa` | Now line, race progress, current driver |
| `--accent-strong` | `#3b82f6` | Outline of the turn in progress |
| `--accent-soft` | `#93c5fd` | Focus ring, selected border, acknowledged state, driver-change icon |
| `--warn` | `#fbbf24` | Warnings, conflicts, unacknowledged state |
| `--warn-bg` / `--warn-border` | `#1c1a12` / `#4a3d14` | Warning card |
| `--warn-chip-bg` | `#3b2f10` | Warning count chip |
| `--repair` | `#ff6b6b` | Repair border, icon box and stripes |
| `--repair-soft` | `#ffb4b4` | Repair badge text |
| `--repair-icon` | `#ff8a8a` | Repair icon in the timeline |

### Driver colours

One fixed colour per driver in every view. The initials chip always accompanies it.

| Driver | Colour |
|---|---|
| Mark | `#e879f9` |
| Ben | `#60a5fa` |
| Eric | `#22d3ee` |
| Royce | `#fb923c` |
| Tom | `#86efac` |
| James | `#fde047` |

Chip text is `--bg`, which is dark on every one of these colours. Repair red is deliberately not close to a driver colour, and is also marked by stripes and a wrench icon.

### Typography

Font: Inter, falling back to the system UI font. All numbers use tabular figures so clocks and lap counts do not jitter.

| Role | Size / weight | Notes |
|---|---|---|
| Page title | 20 / 700 | |
| Label | 12 / 600, uppercase, 0.06em tracking, `--muted` | Card headings and stat captions |
| Driver name | 30 / 700, line height 1.1 | The "In the car" and pit cards |
| Large figure | 24 / 700 | Next stop, next driver, fair share |
| Stat value | 20 / 700 | Clock and stint stats |
| Body | 14 / 400 | |
| Secondary | 13 / 400, `--muted` | Timeline detail, status lines |
| Caption | 12, `--muted` | Timestamps, helper text |

Minimum text size is 12 px.

### Shape and spacing

| Item | Value |
|---|---|
| Card radius | 14 px |
| Inner card, row and button radius | 10 px |
| Chip radius | 6 px (48 px driver chip: 12 px) |
| Badge radius | 999 px (pill) |
| Card padding | 14 px |
| Gap between cards | 14 px |
| Gap inside a card | 10 px |
| Minimum touch target | 44 px |

## 3. Layout

The grid is fluid. There are three breakpoints, and the content order on a phone is the order of importance.

| Viewport | Layout |
|---|---|
| Phone, under 700 px | One column. Maximum width 520 px, centred. The track map is the full column width. |
| Tablet, 700 to 1099 px | Two columns, maximum width 900 px. The car card and the next-stop cards share a row. Warnings and the repair confirmation run full width. Below them, the timeline is on the left and fair share and alerts are stacked on the right. |
| Desktop, 1100 px and up | Three columns: 340 px, flexible, 340 px. Maximum width 1400 px. Left: car card, next cards, repair confirmation, warnings. Middle: timeline. Right: fair share, alerts. Every card fills its column's width. |

Order of cards on a phone, top to bottom: title and scenario switch, track map, clocks, car or pit card, next stop and next driver, repair confirmation (when relevant), warnings, timeline, fair share, alerts.

## 4. Components

### Card

Surface `--surface`, 1 px `--border`, 14 px radius, 14 px padding. Every card has an uppercase label as its heading.

### Track map

The first card under the title, full width at every breakpoint. It sits above the clocks.

- **Shape:** the map itself is a 16:9 landscape rectangle. On a phone it fills the card. On wider screens it is capped at 675 × 380 px and centred, so it does not push the rest of the view down. The card stays full width.
- **Card:** `#12161c` fill (a step darker than other cards), no padding. A label (the track name) sits at the top left and the lap and location at the top right, both in the standard label and caption styles.
- **Track:** a 16 px stroke in `#303a4a` with a dotted 2 px centre line in `#56647c`. The pit lane is a 5 px stroke in `--border-strong` alongside the front straight. A white bar marks start and finish, with a caption in `--muted` beside it.
- **Car markers:** our car is a rounded chip with its initials, filled with `--accent` and a 3 px soft halo. Other cars are 9 px grey dots (`#6b7686`) with a dark outline.
- **In the pits:** our marker turns `--repair`, with a red halo, and moves onto the pit lane.
- **Text:** captions over the map are HTML, not drawn inside the picture, so they stay at 12 px at every size.
- **Outline:** the Daytona road course drawing is a hand-made schematic of the layout and is not to scale. Real positions are placed along the outline from each car's fraction of a lap.

### Clocks card

Three equal stats: local time (CST), race clock, time remaining. Below them is a 6 px progress bar in `--accent` on `--border`.

### Current driver card ("In the car")

- 6 px left border in the driver's colour.
- Header row: the label on the left, turn and stint on the right.
- A 48 px initials chip, the driver name at 30 px, and the spotter underneath in `--muted`.
- A three-stat row: in stint, laps, pace.
- Height follows its content. It does not stretch to fill the column.

### Pit card ("Car in the pits")

Replaces the current driver card while the car is in the pits. It has the same layout and height.

- 6 px left border in `--repair`, and a diagonal stripe fill.
- Header: the label, and a badge reading **Repair · probable**, **Repair · confirmed** or **Driver change · manual**.
- A 48 px icon box in `--repair`: wrench for a repair, swap arrows for a driver change.
- Stats: time stopped, the repair threshold (3:00), and the game's repair time (or "not reported").

### Next-stop pair

Two cards side by side: next pit stop and next driver. Each shows a large forecast time, then a detail line. The next-driver card adds the driver chip and name. Forecast times start with `~`. A time starting with `≥` means the stop is already running late and the time keeps moving.

### Repair confirmation

Shown only while a stop is classed as a repair.

- A message box in `--bg` containing the question and two buttons: **Yes, repair** and **Not a repair**.
- The chosen button uses the selected style.
- A status line states the current answer and who gave it. The latest answer decides. A line underneath says anyone can answer and earlier answers stay in the record.

### Warning

Amber card (`--warn-bg`, `--warn-border`) with a triangle icon, a bold title and a muted explanation. A count chip sits in the card header. A warning may carry an action button such as **Suggest a re-plan**. Warnings never block anything.

### Timeline

One list, newest at the top, with the now line in the middle.

- **Above the line:** forecasts, furthest first, so the list reads as moving up the timeline. They are faded to 60% and drawn with dashed outlines.
- **Now line:** a pill with the clock, `Now · HH:MM:SS`, and a 2 px rule in `--accent`. The clock ticks every second.
- **Below the line:** what has happened, newest first. The turn in progress is the first row and has an `--accent-strong` outline on `--surface-now`. Completed rows are at 72% opacity.
- **Header:** the label, an "Updated HH:MM:SS" stamp, and a 44 px refresh button. The list refreshes itself every 30 seconds, and the button refreshes it immediately.
- **Row layout:** a 48 px right-aligned time column, then the card.

Row types:

| Row | Look |
|---|---|
| Turn | Solid card with a 4 px left border in the driver's colour. A driver chip, the name, an optional badge, a detail line and an optional amber note. Forecast turns are transparent with a dashed outline. |
| Ordinary stop | Dashed outline, fuel-drop icon in `--muted`. |
| Driver change | Dashed outline, swap-arrows icon in `--accent-soft`. |
| Repair | 1 px `--repair` border and diagonal red stripes, wrench icon in `--repair-icon`. |
| Collapsed | A dashed box in `--muted` summarising turns not shown. |

### Fair share

A large figure (the lap count each driver needs), a one-line explanation of how it was projected, then one row per driver: chip, name, laps against the target, a 6 px bar in the driver's colour, and a status line (**Met**, or **On course** with turns left).

### Alerts sent

A list with the time on the left. Each entry gives the message and its state: amber for waiting or not acknowledged, `--accent-soft` for acknowledged or confirmed.

### Buttons

| Type | Look |
|---|---|
| Default | 44 px minimum height, `--raised` fill, `--border-strong` border, 10 px radius, 14 / 600 text |
| Selected | `--selected` fill, `--accent-soft` border |
| Icon | 44 × 44, a 20 px stroke icon, with an `aria-label` |
| Segmented switch | A `--surface` track with 4 px padding. Each option is at least 44 px tall. The active option is filled with `--selected`. |

Focus: a 2 px `--accent-soft` outline, offset by 2 px, on every button.

### Chips and badges

- **Initials chip:** 24 px high, minimum 32 px wide, driver colour fill, dark text, 12 / 700. A 48 px variant is used on the current driver card.
- **Badge:** a pill with a 1 px `--border-strong` outline and `--subtle` text. The repair badge uses `--repair` and `--repair-soft`.
- **Count chip:** a pill in `--warn-chip-bg` with `--warn` text.

### Icons

Inline SVG, 2 px stroke, round caps and joins, `currentColor`. Used: wrench (repair), swap arrows (driver change), droplet (ordinary pit stop), triangle (warning), circular arrow (refresh). Icons that stand alone carry an accessible label. Decorative icons are hidden from assistive technology.

## 5. States and behaviour

| Situation | What changes |
|---|---|
| Racing | The "In the car" card, a faded forecast above the now line, and no repair confirmation. |
| Car in the pits for more than 3 minutes | The pit card replaces the driver card. The timeline gets a repair row marked "4:12 and counting". The forecast shows `≥` times. The confirmation card appears and an extra warning is added. |
| Stop confirmed as a repair | The badge reads "Repair · confirmed". The alerts list shows who confirmed and when. |
| Stop marked "not a repair" | The pit card and the timeline row change to a driver change, labelled manual. |
| Forecast conflict | The affected forecast turn shows an amber note. A matching warning card is added. Nothing is blocked. |
| Timeline refresh | Every 30 seconds, or on demand. Only the now-line clock moves between refreshes. |

## 6. Accessibility

- All interactive elements are real buttons with at least a 44 px target and a visible focus ring.
- Driver identity is carried by initials as well as colour. Repair is carried by the wrench, the stripes and the word "Repair" as well as red.
- Body text is at least 12 px. Measured contrast on cards: body text 14.5:1, muted text 6.9:1, amber on its warning card 10.4:1, and dark chip text on every driver colour and on repair red at least 6.8:1. All pass 4.5:1.
- Forecast rows are faded to 60% on purpose. Their primary text is about 6.2:1, but their muted detail text falls to about 3.4:1, below 4.5:1. Anything critical in a forecast must also appear at full strength elsewhere. Today the next stop and next driver cards repeat the nearest forecasts at full strength.
- Timeline rows are plain text, so a screen reader reads them in order from the newest.

## 7. Do and don't

- Do keep one colour per driver across every view. Don't reuse a driver colour for anything else.
- Do show forecasts with `~` and a faded dashed treatment. Don't show a forecast in the same style as a recorded fact.
- Do put warnings next to what they affect and keep them amber. Don't use a modal or block an action on a warning.
- Do keep the current driver card and the pit card the same size, so the layout does not jump when the state changes.
- Don't animate lists. The timeline refreshes on an interval, and only the now-line clock moves.
