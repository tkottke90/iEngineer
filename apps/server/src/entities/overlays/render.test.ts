import nunjucks from 'nunjucks';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
// Ported from apps/hub-server/tests/unit/overlays/render.test.ts (all but the route cases, which are in src/handlers/overlays.test.ts).
import { expect } from 'chai';
import { TestTypes } from '../../../test/helpers/test-types.js';
import {
  OverlayError,
  STYLE_KINDS,
  kindOf,
  sniffMatches,
  validateFile,
  validatePath,
  validateSlug,
} from './files.js';
import * as filters from './browser/filters.js';
import { registerFilters } from './browser/filters.js';
import {
  OverlayRenderError,
  OverlayRenderer,
  injectRuntime,
  injectStyle,
  parseNunjucksError,
  sourceFrom,
} from './render.js';
import { sampleContext } from './sample.js';

const ctx = sampleContext(10, 1_000);
const files = (o: Record<string, string>) =>
  Object.entries(o).map(([path, content]) => ({ path, content: Buffer.from(content) }));

describe('overlay file rules', () => {
  it(`validates slugs and paths (system names start with _ and are reserved) ${TestTypes.UNIT}`, () => {
    expect(validateSlug('driver-tag')).to.equal('driver-tag');
    for (const bad of ['', '_data', '-x', 'Upper', 'a b', 'x'.repeat(64)]) {
      expect(() => validateSlug(bad), bad).to.throw(OverlayError);
    }
    expect(validatePath('css/main.css')).to.equal('css/main.css');
    for (const bad of [
      '../x.css',
      'a/../b.css',
      '_template.js',
      '.hidden',
      '/abs.css',
      'a//b.css',
    ]) {
      expect(() => validatePath(bad), bad).to.throw(OverlayError);
    }
  });

  it(`maps extensions to content types and rejects unknown types ${TestTypes.UNIT}`, () => {
    expect(kindOf('index.njk')).to.include({ template: true, text: true });
    expect(kindOf('a.svg')?.contentType).to.equal('image/svg+xml; charset=utf-8');
    expect(kindOf('font.woff2')?.text).to.equal(false);
    expect(kindOf('script.exe')).to.equal(null);
    expect(() => validateFile('x.exe', Buffer.from('MZ'))).to.throw(/Unsupported/);
  });

  it(`limits styles to CSS and asset types ${TestTypes.UNIT}`, () => {
    expect(validateFile('style.css', Buffer.from('b{}'), STYLE_KINDS).text).to.equal(true);
    expect(validateFile('img/logo.svg', Buffer.from('<svg/>'), STYLE_KINDS).text).to.equal(true);
    for (const bad of ['index.njk', 'app.js', 'page.html', 'data.json', 'notes.txt', 'noext']) {
      expect(() => validateFile(bad, Buffer.from('x'), STYLE_KINDS), bad).to.throw(
        /Unsupported.*allowed: css, svg/,
      );
    }
    // The magic-byte check still applies to style assets.
    expect(() => validateFile('a.woff2', Buffer.from('nope'), STYLE_KINDS)).to.throw(
      /does not look like/,
    );
  });

  it(`checks binary magic bytes and size limits ${TestTypes.UNIT}`, () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    expect(sniffMatches('a.png', png)).to.equal(true);
    expect(() => validateFile('a.png', Buffer.from('not a png'))).to.throw(/does not look like/);
    expect(() => validateFile('big.css', Buffer.alloc(1024 * 1024 + 1))).to.throw(OverlayError);
  });
});

describe('overlay filters', () => {
  it(`formats display values and dashes missing ones ${TestTypes.UNIT}`, () => {
    expect(filters.laptime(92.345)).to.equal('1:32.345');
    expect(filters.laptime(-1)).to.equal('—');
    expect(filters.duration(3725)).to.equal('1:02:05');
    expect(filters.duration(125)).to.equal('2:05');
    expect(filters.gap(1.234)).to.equal('+1.2');
    expect(filters.gap(null)).to.equal('—');
    expect(filters.fixed(3.4123)).to.equal('3.41');
    expect(filters.ordinal(1)).to.equal('1st');
    expect(filters.ordinal(12)).to.equal('12th');
    expect(filters.ordinal(22)).to.equal('22nd');
    expect(filters.pos(3)).to.equal('P3');
    expect(filters.initials('Jane Ann Driver')).to.equal('J. A. Driver');
    expect(filters.initials('Cher')).to.equal('Cher');
  });
});

describe('OverlayRenderer', () => {
  it(`renders the entry template with includes, filters and autoescape ${TestTypes.UNIT}`, async () => {
    const r = new OverlayRenderer();
    const src = sourceFrom(
      files({
        'index.njk': '<b>{{ player.name | initials }}</b>{% include "parts/ir.njk" %}{{ "<x>" }}',
        'parts/ir.njk': '<i>{{ player.iRating }}</i>',
        'style.css': 'ignored',
      }),
    );
    expect([...src.templates.keys()]).to.deep.equal(['index.njk', 'parts/ir.njk']);
    expect(await r.render(src, ctx)).to.equal(`<b>A. Rivera</b><i>3790</i>&lt;x&gt;`);
  });

  async function renderError(templates: Record<string, string>) {
    try {
      await new OverlayRenderer().render(sourceFrom(files(templates)), ctx);
    } catch (err) {
      expect(err).to.be.instanceOf(OverlayRenderError);
      return (err as OverlayRenderError).info;
    }
    return expect.fail('should throw');
  }

  it(`reports syntax errors with file, line and column ${TestTypes.UNIT}`, async () => {
    expect(await renderError({ 'index.njk': 'ok\n  {{ x + }}' })).to.deep.equal({
      message: 'unexpected token: }}',
      file: 'index.njk',
      line: 2,
      column: 10,
    });
  });

  it(`reports errors inside included templates without crashing the process ${TestTypes.UNIT}`, async () => {
    expect(
      await renderError({ 'index.njk': 'x {% include "p.njk" %}', 'p.njk': 'l1\nl2 {{ }' }),
    ).to.include({
      file: 'p.njk',
      line: 2,
    });
    expect((await renderError({ 'index.njk': '{% include "missing.njk" %}' })).message).to.match(
      /missing\.njk/,
    );
  });

  it(`reports unknown filters and missing entry templates ${TestTypes.UNIT}`, async () => {
    expect(await renderError({ 'index.njk': '{{ x | nosuchfilter }}' })).to.include({
      file: 'index.njk',
      line: null,
    });
    expect((await renderError({ 'other.njk': 'x' })).message).to.match(/index.njk is missing/);
  });

  it(`precompiles every template for the browser and caches by source ${TestTypes.UNIT}`, () => {
    const r = new OverlayRenderer();
    const src = sourceFrom(files({ 'index.njk': 'hi {{ x }}', 'p.njk': 'p' }));
    const js = r.precompile(src);
    expect(js).to.contain('nunjucksPrecompiled');
    expect(js).to.contain('"index.njk"');
    expect(js).to.contain('"p.njk"');
    expect(r.precompile(src)).to.equal(js);
  });

  it(`injects the runtime before </body>, with script-safe JSON ${TestTypes.UNIT}`, () => {
    const html = injectRuntime(
      '<html><body><p>x</p></body></html>',
      { ...ctx, session: { ...ctx.session, trackName: '</script><x>' } },
      {
        base: '/o/demo/',
        pollMs: 500,
        dataUrl: '/o/_data',
        rev: 'abc',
      },
    );
    const bodyEnd = html.indexOf('</body>');
    expect(
      html.indexOf(
        '/o/_runtime.js?base=%2Fo%2Fdemo%2F&amp;poll=500&amp;data=%2Fo%2F_data&amp;rev=abc',
      ),
    ).to.be.lessThan(bodyEnd);
    expect(html).to.contain('src="/o/demo/_template.js"');
    expect(html).to.not.contain('</script><x>');
    expect(html).to.contain('\\u003c/script>\\u003cx>');
  });

  it(`injects a style link first in <head>, never before the doctype ${TestTypes.UNIT}`, () => {
    const link = '<link rel="stylesheet" href="/s.css?v=1&amp;x" data-iengineer-style>';
    const css = '/s.css?v=1&x';
    expect(
      injectStyle('<!doctype html><html><head lang="x"><link href="own.css"></head></html>', css),
    ).to.equal(`<!doctype html><html><head lang="x">${link}<link href="own.css"></head></html>`);
    expect(injectStyle('<!DOCTYPE html><html lang="en"><header>h</header></html>', css)).to.equal(
      `<!DOCTYPE html><html lang="en">${link}<header>h</header></html>`,
    );
    expect(injectStyle('<!doctype html>\n<p>x</p>', css)).to.equal(
      `<!doctype html>${link}\n<p>x</p>`,
    );
    expect(injectStyle('<p>x</p>', css)).to.equal(`${link}<p>x</p>`);
  });

  it(`parses Nunjucks error text ${TestTypes.UNIT}`, () => {
    expect(
      parseNunjucksError(
        new Error('Template render error: (index.njk) [Line 3, Column 7]\n  unexpected token'),
      ),
    ).to.deep.equal({
      message: 'unexpected token',
      file: 'index.njk',
      line: 3,
      column: 7,
    });
    expect(
      parseNunjucksError(
        new Error(
          '(index.njk)\n  Template render error: (p.njk) [Line 2, Column 7]\n  unexpected token: }',
        ),
      ),
    ).to.deep.equal({
      message: 'unexpected token: }',
      file: 'p.njk',
      line: 2,
      column: 7,
    });
  });
});

describe('chart functions', () => {
  const template =
    "{{ compare_chart(metric='stint_avg', who=['player', 'classAhead'], width=600) }}";
  const source = sourceFrom([{ path: 'index.njk', content: template }]);
  const context = sampleContext(1, 0);

  it(`should write an image carrying the page's load token and sample flag ${TestTypes.ORCHESTRATION}`, async () => {
    const html = await new OverlayRenderer().render(source, context, {
      chart: { sample: true, load: 'abc' },
    });

    expect(html).to.equal(
      '<img class="ie-chart" alt="" width="600" src="_chart/compare.svg?metric=stint_avg&amp;who=player%2CclassAhead&amp;w=600&amp;source=sample&amp;t=abc">',
    );
  });

  it(`should write the same image from the precompiled template in the slim runtime ${TestTypes.ORCHESTRATION}`, () => {
    const window: { nunjucks?: typeof nunjucks; nunjucksPrecompiled?: object } = {};
    const slim = createRequire(import.meta.url).resolve('nunjucks/browser/nunjucks-slim.min.js');
    vm.runInNewContext(
      `${readFileSync(slim, 'utf8')}\n;${new OverlayRenderer().precompile(source)}`,
      { window, self: window },
    );
    const slimNunjucks = window.nunjucks!;
    const env = registerFilters(
      new slimNunjucks.Environment(
        new (
          slimNunjucks as unknown as { PrecompiledLoader: new (t: object) => nunjucks.ILoader }
        ).PrecompiledLoader(window.nunjucksPrecompiled!),
        { autoescape: true },
      ),
    );

    const html = env.render('index.njk', { ...context, ie_chart: { sample: false, load: 'abc' } });

    expect(html).to.include('<img class="ie-chart"').and.include('&amp;t=abc');
  });
});
