import { expect } from 'chai';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { RENDER_LIMITS, RenderPool } from './render-process-host.js';
import { OverlayRenderer, sourceFrom } from './render.js';
import { sampleContext } from './sample.js';

const ctx = sampleContext(10, 1_000);
const sourceOf = (files: Record<string, string>) =>
  sourceFrom(Object.entries(files).map(([path, content]) => ({ path, content })));
const render = (template: string, extra: Record<string, string> = {}) =>
  new OverlayRenderer().render(sourceOf({ ...extra, 'index.njk': template }), ctx);

// Each gives back a value only server code could: run-time escapes through inherited members.
const PAYLOAD = '"return 6 * 7"';
const RUNTIME_ESCAPES = [
  `{{ range.constructor(${PAYLOAD})() }}`,
  `{{ constructor.constructor(${PAYLOAD})() }}`,
  `{{ "x".constructor.constructor(${PAYLOAD})() }}`,
  `{{ range["con" + "structor"](${PAYLOAD})() }}`,
  `{{ session.constructor.constructor(${PAYLOAD})() }}`,
  `{% set f = [].map.constructor %}{{ f(${PAYLOAD})() }}`,
  `{% for c in [range] %}{{ c.constructor(${PAYLOAD})() }}{% endfor %}`,
  `{% macro m() %}{% endmacro %}{{ m.constructor(${PAYLOAD})() }}`,
  `{% set c = cycler(1) %}{{ c.next.constructor(${PAYLOAD})() }}`,
  `{{ session.__proto__.constructor.constructor(${PAYLOAD})() }}`,
  `{% set o = "x" | constructor %}{{ o.constructor.constructor(${PAYLOAD})() }}`,
];

// Compile-time escapes: text the compiler would paste into its JavaScript.
const INJECTED = '"&&Function`throw\\x20Error\\x28`&&"';
const QUOTED = JSON.stringify('a\\"+(globalThis.__escaped = 1)+"');
const COMPILE_ESCAPES: Record<string, string> = {
  symbol: `{{ a${INJECTED}b }}`,
  'set target': `{% set ${QUOTED} = 1 %}`,
  'loop name': `{% for k, ${QUOTED} in session %}{% endfor %}`,
  'macro name': `{% macro ${QUOTED}() %}{% endmacro %}`,
  'macro default': `{% macro m(${QUOTED}=1) %}{% endmacro %}`,
  'macro dict default': `{% macro m({${QUOTED}: 1}) %}{% endmacro %}`,
  'import target': `{% import "p.njk" as ${QUOTED} %}`,
  'from alias': `{% from "p.njk" import x as ${QUOTED} %}`,
  'test name': `{{ 1 is ${QUOTED} }}`,
  'filter name': `{{ 1 | a${INJECTED}b }}`,
};

describe('template sandbox', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).__escaped;
  });

  for (const template of RUNTIME_ESCAPES) {
    it(`should not run server code: ${template} ${TestTypes.UNIT}`, async () => {
      const out = await render(template).catch((err: Error) => `error: ${err.message}`);

      expect(out).not.to.include('42');
    });
  }

  for (const [where, template] of Object.entries(COMPILE_ESCAPES)) {
    it(`should refuse code written as a ${where} ${TestTypes.UNIT}`, async () => {
      const source = sourceOf({ 'index.njk': template, 'p.njk': '' });

      const error = await new OverlayRenderer().render(source, ctx).catch((err: Error) => err);

      expect(error).to.be.an('error').with.property('message').that.includes('invalid name');
      expect(() => new OverlayRenderer().precompile(source)).to.throw('invalid name');
    });
  }

  it(`should not run a quoted string named as a call ${TestTypes.UNIT}`, async () => {
    await render(`{{ session[${QUOTED}]() }}`).catch(() => undefined);

    expect(globalThis).not.to.have.property('__escaped');
  });

  it(`should not run a quoted string named as a call in an included file ${TestTypes.UNIT}`, async () => {
    await render('{% include "p.njk" %}', { 'p.njk': `{{ session[${QUOTED}]() }}` }).catch(
      () => undefined,
    );

    expect(globalThis).not.to.have.property('__escaped');
  });

  it(`should not let join or sum read a blocked attribute ${TestTypes.UNIT}`, async () => {
    const out = await render(
      '[{{ ["x"] | join(",", "constructor") }}{{ [{}] | sum("constructor") }}]',
    );

    expect(out).to.equal('[]');
  });

  it(`should keep the things templates are written with ${TestTypes.UNIT}`, async () => {
    const template = [
      '{% macro row(n, mark="*") %}{{ mark }}{{ n }}{% endmacro %}',
      '{% from "p.njk" import greet as hi %}{% import "p.njk" as lib %}',
      '{% set words = "a b".split(" ") %}{{ words | join(",") }} {{ words.length }}',
      ' {{ "abc".toUpperCase() }} {{ (1.5).toFixed(2) }} {{ [3, 1].indexOf(1) }}',
      '{% for k, v in {x: 1} %} {{ k }}{{ v }}{{ loop.index }}{% endfor %}',
      ' {% set c = cycler("o", "e") %}{{ c.next() }}{{ c.next() }}{{ row(2) }}',
      ' {% for i in range(2) %}{{ i }}{% endfor %} {{ hi() }}{{ lib.greet() }}',
      ' {{ 3 is odd }} {{ null is null }} {{ 1.234 | fixed(1) }}',
      ' {{ [{n: 1}, {n: 2}] | join("+", "n") }}={{ [{n: 1}, {n: 2}] | sum("n") }}',
    ].join('');

    const out = await render(template, { 'p.njk': '{% macro greet() %}hi{% endmacro %}' });

    expect(out).to.equal('a,b 2 ABC 1.50 1 x11 oe*2 01 hihi true true 1.2 1+2=3');
  });
});

describe('render limits', () => {
  const limits = { ...RENDER_LIMITS, timeoutMs: 500, maxHeapMb: 32 };
  const renderer = new OverlayRenderer(new RenderPool(limits));
  const failureOf = (template: string) =>
    renderer.render(sourceOf({ 'index.njk': template }), ctx).then(
      () => 'rendered',
      (err: Error) => err.message,
    );

  const RUNAWAYS: Record<string, [string, RegExp]> = {
    'nested loops': [
      '{% for i in range(100000) %}{% for j in range(100000) %}{% endfor %}{% endfor %}',
      /too long/,
    ],
    'a huge range': ['{% for i in range(1000000000) %}{% endfor %}', /too long|too much memory/],
    'too much data': [
      '{% set a = [] %}{% for i in range(1000) %}{% set a = a.concat(range(100000)) %}{% endfor %}',
      /too long|too much memory/,
    ],
  };

  for (const [what, [template, message]] of Object.entries(RUNAWAYS)) {
    it(`should stop ${what} and render the next page ${TestTypes.ORCHESTRATION}`, async function () {
      this.timeout(20_000);

      expect(await failureOf(template)).to.match(message);
      expect(await renderer.render(sourceOf({ 'index.njk': 'ok' }), ctx)).to.equal('ok');
    });
  }

  it(`should survive one allocation too large for V8 ${TestTypes.ORCHESTRATION}`, async function () {
    this.timeout(20_000);
    const roomy = new OverlayRenderer(new RenderPool({ ...limits, timeoutMs: 10_000 }));
    const bomb = sourceOf({ 'index.njk': '{% set a = "x".repeat(200000000).split("") %}' });

    const error = await roomy.render(bomb, ctx).catch((err: Error) => err);

    expect(error).to.be.an('error').with.property('message', 'the template used too much memory');
    expect(await roomy.render(sourceOf({ 'index.njk': 'ok' }), ctx)).to.equal('ok');
  });

  it(`should keep the event loop free while a template runs ${TestTypes.ORCHESTRATION}`, async function () {
    this.timeout(20_000);
    let ticks = 0;
    const timer = setInterval(() => ticks++, 20);

    await failureOf(RUNAWAYS['nested loops'][0]);
    clearInterval(timer);

    expect(ticks).to.be.greaterThan(10);
  });

  it(`should refuse a page over the size limit ${TestTypes.ORCHESTRATION}`, async function () {
    this.timeout(20_000);
    const small = new OverlayRenderer(new RenderPool({ ...RENDER_LIMITS, maxOutputChars: 10 }));

    const error = await small
      .render(sourceOf({ 'index.njk': '{{ "x".repeat(11) }}' }), ctx)
      .catch((err: Error) => err);

    expect(error).to.be.an('error').with.property('message', 'the page is too large');
  });

  it(`should refuse jobs past the queue limit ${TestTypes.ORCHESTRATION}`, async function () {
    this.timeout(20_000);
    const one = new OverlayRenderer(new RenderPool({ ...RENDER_LIMITS, maxPending: 1 }));
    const source = sourceOf({ 'index.njk': 'ok' });

    const results = await Promise.allSettled([one.render(source, ctx), one.render(source, ctx)]);

    expect(results.map((r) => r.status)).to.deep.equal(['fulfilled', 'rejected']);
  });

  it(`should render other templates past a slow one, however often it is asked for ${TestTypes.ORCHESTRATION}`, async function () {
    this.timeout(20_000);
    const two = new OverlayRenderer(new RenderPool({ ...limits, processes: 2, timeoutMs: 3_000 }));
    const slow = sourceOf({ 'index.njk': RUNAWAYS['nested loops'][0] });
    const done: string[] = [];
    const track = (name: string, render: Promise<string>) =>
      render.catch(() => '').then(() => done.push(name));

    await Promise.all([
      track('slow', two.render(slow, ctx)),
      track('slow again', two.render(slow, ctx)),
      track('other', two.render(sourceOf({ 'index.njk': 'ok' }), ctx)),
    ]);

    expect(done).to.deep.equal(['other', 'slow', 'slow again']);
  });

  it(`should limit how many renders of one template wait ${TestTypes.ORCHESTRATION}`, async function () {
    this.timeout(20_000);
    const one = new OverlayRenderer(new RenderPool({ ...RENDER_LIMITS, maxPendingPerTemplate: 1 }));
    const source = sourceOf({ 'index.njk': 'ok' });

    const results = await Promise.allSettled([
      one.render(source, ctx),
      one.render(source, ctx),
      one.render(sourceOf({ 'index.njk': 'another' }), ctx),
    ]);

    expect(results.map((r) => r.status)).to.deep.equal(['fulfilled', 'rejected', 'fulfilled']);
  });
});
