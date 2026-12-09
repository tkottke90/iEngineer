import { describe, it } from 'mocha';
import { expect } from 'chai';
import { Hono } from 'hono';
import {
  OverlayError,
  STYLE_KINDS,
  kindOf,
  sniffMatches,
  validateFile,
  validatePath,
  validateSlug,
} from '../../../src/overlays/files.js';
import * as filters from '../../../src/overlays/filters.js';
import {
  OverlayRenderError,
  OverlayRenderer,
  injectRuntime,
  parseNunjucksError,
  sourceFrom,
} from '../../../src/overlays/render.js';
import { overlayCsp, registerOverlayRoutes } from '../../../src/overlays/routes.js';
import type { OverlayBundle } from '../../../src/overlays/store.js';
import { sampleContext } from '../../../src/overlays/sample.js';

const ctx = sampleContext(10, 1_000);
const files = (o: Record<string, string>) =>
  Object.entries(o).map(([path, content]) => ({ path, content: Buffer.from(content) }));

describe('overlay file rules', () => {
  it('validates slugs and paths (system names start with _ and are reserved)', () => {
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

  it('maps extensions to content types and rejects unknown types', () => {
    expect(kindOf('index.njk')).to.include({ template: true, text: true });
    expect(kindOf('a.svg')?.contentType).to.equal('image/svg+xml; charset=utf-8');
    expect(kindOf('font.woff2')?.text).to.equal(false);
    expect(kindOf('script.exe')).to.equal(null);
    expect(() => validateFile('x.exe', Buffer.from('MZ'))).to.throw(/Unsupported/);
  });

  it('limits styles to CSS and asset types', () => {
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

  it('checks binary magic bytes and size limits', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    expect(sniffMatches('a.png', png)).to.equal(true);
    expect(() => validateFile('a.png', Buffer.from('not a png'))).to.throw(/does not look like/);
    expect(() => validateFile('big.css', Buffer.alloc(1024 * 1024 + 1))).to.throw(OverlayError);
  });
});

describe('overlay filters', () => {
  it('formats display values and dashes missing ones', () => {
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
  it('renders the entry template with includes, filters and autoescape', async () => {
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

  it('reports syntax errors with file, line and column', async () => {
    expect(await renderError({ 'index.njk': 'ok\n  {{ x + }}' })).to.deep.equal({
      message: 'unexpected token: }}',
      file: 'index.njk',
      line: 2,
      column: 10,
    });
  });

  it('reports errors inside included templates without crashing the process', async () => {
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

  it('reports unknown filters and missing entry templates', async () => {
    expect(await renderError({ 'index.njk': '{{ x | nosuchfilter }}' })).to.include({
      file: 'index.njk',
      line: null,
    });
    expect((await renderError({ 'other.njk': 'x' })).message).to.match(/index.njk is missing/);
  });

  it('precompiles every template for the browser and caches by source', () => {
    const r = new OverlayRenderer();
    const src = sourceFrom(files({ 'index.njk': 'hi {{ x }}', 'p.njk': 'p' }));
    const js = r.precompile(src);
    expect(js).to.contain('nunjucksPrecompiled');
    expect(js).to.contain('"index.njk"');
    expect(js).to.contain('"p.njk"');
    expect(r.precompile(src)).to.equal(js);
  });

  it('injects the runtime before </body>, with script-safe JSON', () => {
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

  it('parses Nunjucks error text', () => {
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

describe('overlay routes', () => {
  const ASSETS = {
    runtimeJs: '/*runtime*/',
    filtersJs: '/*filters*/',
    nunjucksSlim: '/*nj*/',
    idiomorphEsm: '/*morph*/',
  };

  function bundle(live = true, extra: Record<string, string> = {}): OverlayBundle {
    const fileList = files({
      'index.njk': '<html><body>{{ player.name }}</body></html>',
      'style.css': 'b{}',
      ...extra,
    });
    return {
      meta: {
        id: 1,
        slug: 'demo',
        name: 'Demo',
        width: null,
        height: null,
        pollMs: 750,
        live,
        createdAt: 0,
        updatedAt: 0,
      },
      files: new Map(
        fileList.map((f) => [
          f.path,
          {
            path: f.path,
            content: f.content,
            contentType: kindOf(f.path)!.contentType,
            size: f.content.length,
            etag: `e-${f.path}`,
            updatedAt: 0,
          },
        ]),
      ),
    };
  }

  function app(opts: { ready?: boolean; b?: OverlayBundle } = {}) {
    const a = new Hono();
    const b = opts.b ?? bundle();
    registerOverlayRoutes(a, {
      store: () =>
        ({
          ready: opts.ready ?? true,
          get: (s: string) => (s === 'demo' ? b : undefined),
        }) as never,
      renderer: new OverlayRenderer(),
      liveContext: () => ctx,
      assets: ASSETS,
    });
    return a;
  }

  it('redirects to the trailing-slash URL so relative links resolve', async () => {
    const res = await app().request('/o/demo?source=sample');
    expect(res.status).to.equal(301);
    expect(res.headers.get('location')).to.equal('/o/demo/?source=sample');
  });

  it('renders live overlays with the runtime, CSP and CORS', async () => {
    const res = await app().request('/o/demo/');
    const html = await res.text();
    expect(res.status).to.equal(200);
    expect(html).to.contain('A. Rivera'.replace('A. ', 'Alex '));
    expect(html).to.contain('/o/_runtime.js?base=%2Fo%2Fdemo%2F&amp;poll=750');
    expect(res.headers.get('content-security-policy')).to.contain("default-src 'self'");
    expect(res.headers.get('access-control-allow-origin')).to.equal('*');
  });

  it('renders non-live overlays without the runtime', async () => {
    const html = await (await app({ b: bundle(false) }).request('/o/demo/')).text();
    expect(html).to.not.contain('_runtime.js');
  });

  it('serves files with content type and ETag, never raw templates', async () => {
    const a = app();
    const css = await a.request('/o/demo/style.css');
    expect(css.status).to.equal(200);
    expect(css.headers.get('content-type')).to.equal('text/css; charset=utf-8');
    expect(css.headers.get('etag')).to.equal('"e-style.css"');
    expect(
      (await a.request('/o/demo/style.css', { headers: { 'If-None-Match': '"e-style.css"' } }))
        .status,
    ).to.equal(304);
    expect((await a.request('/o/demo/index.njk')).status).to.equal(404);
    expect((await a.request('/o/demo/missing.css')).status).to.equal(404);
    expect((await a.request('/o/other/')).status).to.equal(404);
  });

  it('serves the runtime, vendor files, precompiled templates and version', async () => {
    const a = app();
    expect(await (await a.request('/o/_runtime.js')).text()).to.equal('/*runtime*/');
    expect(await (await a.request('/o/_vendor/idiomorph.js')).text()).to.equal('/*morph*/');
    expect(await (await a.request('/o/demo/_template.js')).text()).to.contain(
      'nunjucksPrecompiled',
    );
    const v = await (await a.request('/o/demo/_version')).json();
    expect(v.rev).to.be.a('string').with.length(16);
  });

  it('answers 503 while storage is loading and 500 with details on template errors', async () => {
    expect((await app({ ready: false }).request('/o/demo/')).status).to.equal(503);
    const broken = app({ b: bundle(true, { 'index.njk': '{{ x | nope }}' }) });
    const res = await broken.request('/o/demo/');
    expect(res.status).to.equal(500);
    expect(JSON.parse(decodeURIComponent(res.headers.get('x-overlay-error')!))).to.include({
      file: 'index.njk',
    });
  });

  it('adds configured CSP sources', () => {
    expect(overlayCsp("connect-src https://api.example.com; frame-src 'none'")).to.contain(
      "connect-src 'self' https://api.example.com",
    );
    expect(overlayCsp("frame-src 'none'")).to.contain("frame-src 'none'");
  });
});
