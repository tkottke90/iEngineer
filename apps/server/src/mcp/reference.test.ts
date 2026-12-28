import { OVERLAY_UTILITIES } from '@iracing-engineer/types';
import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { OverlayRenderer } from '../entities/overlays/render.js';
import { sampleContext } from '../entities/overlays/sample.js';
import { sourceFrom } from '../entities/overlays/render.js';
import { AUTHORING_GUIDE, EXAMPLE_TEMPLATE } from './authoring.js';
import { REFERENCE_TOPICS, referenceText, topicsFor } from './reference.js';

const known = (group: string) =>
  OVERLAY_UTILITIES.filter((u) => u.group === group).map((u) => u.name);

describe('MCP reference', () => {
  it(`should have text for every topic ${TestTypes.UNIT}`, () => {
    for (const topic of REFERENCE_TOPICS) expect(referenceText(topic).length).to.be.above(500);
  });

  it(`should offer authoring only with overlay access ${TestTypes.UNIT}`, () => {
    expect(topicsFor(['live:read'])).to.not.include('authoring');
    expect(topicsFor(['overlays:write'])).to.include('authoring');
  });

  it(`should name only filters and charts that exist ${TestTypes.UNIT}`, () => {
    const filters = [...AUTHORING_GUIDE.matchAll(/\| ([a-z_]+)/g)].map((m) => m[1]);
    const charts = [...AUTHORING_GUIDE.matchAll(/\b([a-z]+_chart)\b/g)].map((m) => m[1]);

    expect(filters).to.not.be.empty;
    expect([...known('app-filters'), ...known('filters')]).to.include.members(filters);
    expect(known('charts')).to.include.members(charts);
  });

  it(`should give an example that renders sample data ${TestTypes.ORCHESTRATION}`, async () => {
    const context = sampleContext(0, 0, []);
    const source = sourceFrom([{ path: 'index.njk', content: Buffer.from(EXAMPLE_TEMPLATE) }]);

    const page = await new OverlayRenderer().render(source, context);

    expect(page).to.contain('class="card"').and.not.contain('Waiting for driver');
  });
});
