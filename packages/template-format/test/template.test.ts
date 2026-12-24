import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatCss, formatTemplate } from '../src/index';

const flatten = (s: string) => s.replace(/^[ \t]+/gm, '');

/** Formats `expected` with its indentation stripped and with it kept: both must give `expected`. */
function expectLayout(expected: string): void {
  expect(formatTemplate(flatten(expected))).toBe(expected);
  expect(formatTemplate(expected)).toBe(expected);
}

describe('formatTemplate', () => {
  it('indents elements, leaving void and self-closing ones flat', () => {
    expectLayout(`<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8">
    <link rel="stylesheet" href="a.css" />
  </head>
  <body>
    <svg>
      <path d="M0" />
    </svg>
    <p>a < b</p>
  </body>
</html>
`);
  });

  it('indents blocks, with elif and else at the level of their tag', () => {
    expectLayout(`<ul>
  {% for d in drivers %}
    <li>
      {% if d.pos < 4 %}
        <b>{{ d.name }}</b>
      {% elif d.pit %}
        <i>PIT</i>
      {%- else -%}
        <span>{{ d.pos }}</span>
      {% endif %}
    </li>
  {% endfor %}
</ul>
`);
  });

  it('indents macro, call, block, filter and block set, but not an inline set', () => {
    expectLayout(`{% set a = "x=1" %}
{% set body %}
  <p>y</p>
{% endset %}
{% macro row(d) %}
  <li>{{ d }}</li>
{% endmacro %}
{% call box() %}
  z
{% endcall %}
{% block main %}
  {% filter upper %}
    q
  {% endfilter %}
{% endblock %}
`);
  });

  it('counts a tag opened by each branch once', () => {
    expectLayout(`{% if a %}
  <div class="a">
{% else %}
  <div class="b">
{% endif %}
  <span>q</span>
</div>
<p>after</p>
`);
  });

  it('ends elements whose end tag is optional', () => {
    expectLayout(`<ul>
  <li>one
  <li>two
</ul>
<p>a
<div>b</div>
<ul>
  {% for x in xs %}
    <li>{{ x }}
  {% endfor %}
</ul>
`);
  });

  it('indents attribute lines and leaves multi-line values as written', () => {
    expectLayout(`<div>
  <span
    id="a"
    {% if x %}
      hidden
    {% endif %}
    title="one
two"
  >
    t
  </span>
</div>
`);
  });

  it('keeps the spaces at the start of a line inside an attribute value', () => {
    expect(formatTemplate('<a\ntitle="one\n   two">x</a>')).toBe('<a\n  title="one\n   two">x</a>');
  });

  it('indents a style block by braces and formats nothing inside a line', () => {
    expectLayout(`<div>
  <style>
    .row{color:red;
      width: {{ w }}px}
    @media (min-width: 1px) {
      a {
        content: "}";
      }
    }
  </style>
</div>
`);
  });

  it('moves a script as a whole, keeping its own indentation and its template literals', () => {
    const source = `<div>
<script>
if (a) {
     b(\`x
  y\`);
const r = /\`/;
}
</script>
</div>
`;
    expect(formatTemplate(source)).toBe(`<div>
  <script>
    if (a) {
         b(\`x
  y\`);
    const r = /\`/;
    }
  </script>
</div>
`);
  });

  it('leaves pre, textarea and raw contents alone', () => {
    const source = `<div>
<pre>
   keep
      me </pre>
<textarea>
 this
</textarea>
{% raw %}
      {{ x }}
  {% endraw %}
</div>
`;
    expect(formatTemplate(source)).toBe(`<div>
  <pre>
   keep
      me </pre>
  <textarea>
 this
</textarea>
  {% raw %}
      {{ x }}
  {% endraw %}
</div>
`);
  });

  it('keeps CRLF line endings', () => {
    expect(formatTemplate('<div>\r\n<p>a</p>\r\n\r\n</div>\r\n')).toBe(
      '<div>\r\n  <p>a</p>\r\n\r\n</div>\r\n',
    );
  });

  const seeds = new URL('../../../apps/server/src/entities/overlays/seeds/', import.meta.url);
  const broken = [
    '</div>\n{% endif %}\n<div',
    '{% if %}\n<a href="x\n',
    '<script>\n`open\n',
    '<style>\n}}}\n',
    '{{ "%}" \n <!-- never closed\n<b>',
    ...readdirSync(seeds)
      .filter((f) => f.endsWith('.njk'))
      .map((f) => readFileSync(new URL(f, seeds), 'utf8')),
  ];

  it.each(broken)('only changes leading whitespace, once: %#', (source) => {
    const once = formatTemplate(source);
    expect(flatten(once)).toBe(flatten(source));
    expect(formatTemplate(once)).toBe(once);
  });
});

describe('formatCss', () => {
  it('formats a stylesheet, keeping its final newline', () => {
    expect(formatCss('a{color:red}\n')).toBe('a {\n  color: red\n}\n');
    expect(formatCss('a{color:red}')).toBe('a {\n  color: red\n}');
  });
});
