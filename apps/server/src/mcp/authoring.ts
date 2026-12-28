// How to write an overlay, for an agent (Docs/Specs/mcp-server.md, Reference). The filters, charts and tags come from
// the same catalogue the editor uses; `reference.test.ts` checks what the prose names, and renders the example.

export const EXAMPLE_TEMPLATE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Position and last lap</title>
<style>
  body { margin: 0; background: transparent; font-family: sans-serif; color: #fff; }
  .card { display: inline-block; padding: 8px 16px; background: rgba(0, 0, 0, 0.7); }
  [data-iengineer-stale] .card { opacity: 0.5; }
</style>
</head>
<body>
{% if player %}
  <div class="card">
    <strong>{{ player.name | initials }}</strong>
    <span>{{ player.position | ordinal }}</span>
    <span>{{ player.lastLapTime | laptime }}</span>
  </div>
{% else %}
  <div class="card">Waiting for driver…</div>
{% endif %}
</body>
</html>`;

export const AUTHORING_GUIDE = `# Writing an overlay

An overlay is a web page that OBS shows over a stream. Its entry file is \`index.njk\`, a Nunjucks template that renders
a whole HTML document. It may include or import other \`.njk\` files of the same overlay, and load its own CSS, scripts,
images and fonts by relative path.

## Data

The template reads the live data as top-level names: \`session\`, \`player\`, \`standings\`, \`metrics\`, \`meta\` and the
others in \`get_reference("fields")\`. A value with no data is \`null\`, never 0, and \`player\` can be \`null\`: guard with
\`{% if player %}\`. Format numbers with the app filters below, which show a dash or nothing for no data.

## Live updates

With the \`live\` setting on, the server renders the page, then the browser renders \`index.njk\` again on new data and
morphs \`<body>\`. So:

- Keep data bindings in the body. The head is rendered once.
- Page scripts listen with \`addEventListener('iengineer:update', (e) => e.detail)\`, or read \`window.iengineer.data\`.
- \`data-iengineer-preserve="class style"\` on an element keeps attributes a script owns across updates.
- \`data-iengineer-stale\` is set on \`<html>\` while the data is old or the server is unreachable.

With \`live\` off the page renders once, when OBS loads it.

## Look

- Leave the background transparent. Set the overlay's \`width\` and \`height\` to the size of the OBS source.
- A shared style is a separate item with a \`style.css\` entry. An overlay with one attached gets it linked first in its
  head, so the overlay's own CSS wins.

## Limits

- The page is sandboxed: no cookies or browser storage, no new windows, no form posts.
- External styles, fonts and images must be \`https:\`. External scripts and requests are blocked.
- A template reads an object's own keys and the methods of strings, numbers and arrays only.
- A render has 1 second, 128 MB and a 5 MB page.

## Charts

\`compare_chart\`, \`stint_chart\` and \`line_chart\` are functions that draw a chart image of a metric, for example
\`{{ line_chart(metric='my_metric', who=['player'], last=20) }}\`. Their arguments are listed below.

## Working

Call \`preview\` with your unsaved files before anything is saved. It renders with sample data and reports template errors
with file, line and message. Read an existing overlay with \`get_item\` and \`read_file\` to see how it is written.

Saving (\`write_file\`, \`edit_file\`) needs the write scope and goes on air at once, so preview first. Pass the etag from
\`read_file\`; a conflict means someone else saved, so read again. To experiment on an overlay that is in use, work on a
\`duplicate_item\` copy. The owner can put back the version they last saved in the web editor. Settings changes cannot be
restored.

## Example \`index.njk\`

\`\`\`html
${EXAMPLE_TEMPLATE}
\`\`\`
`;
