import assert from 'node:assert/strict';
import { test } from 'node:test';
import { navTree } from '../src/nav.mjs';

const page = (file, data) => ({ inputPath: `./content/docs/${file}`, data });
const titles = (pages) => pages.map((item) => item.data.title);

test('top-level pages and folder sections are each ordered', () => {
  const tree = navTree([
    page('b/index.md', { title: 'Overview', section: 'Second', sectionOrder: 2, order: 1 }),
    page('getting-started.md', { title: 'Getting started', order: 2 }),
    page('a/later.md', { title: 'Later', order: 3 }),
    page('a/index.md', { title: 'Overview', section: 'First', sectionOrder: 1, order: 1 }),
    page('a/sooner.md', { title: 'Sooner', order: 2 }),
    page('index.md', { title: 'Home', order: 1 }),
  ]);
  assert.deepEqual(titles(tree.pages), ['Home', 'Getting started']);
  assert.deepEqual(
    tree.sections.map((section) => section.title),
    ['First', 'Second'],
  );
  assert.deepEqual(titles(tree.sections[0].pages), ['Overview', 'Sooner', 'Later']);
});

test('a folder without a heading is refused', () => {
  assert.throws(() => navTree([page('a/index.md', { title: 'Overview' })]), /a\/index\.md/);
  assert.throws(() => navTree([page('a/other.md', { title: 'Other' })]), /a\/index\.md/);
});

test('pages that share a group are listed under its sub-heading, in page order', () => {
  const [section] = navTree([
    page('a/index.md', { title: 'Overview', section: 'First', order: 1 }),
    page('a/four.md', { title: 'Four', group: 'Later', order: 4 }),
    page('a/two.md', { title: 'Two', group: 'Soon', order: 2 }),
    page('a/three.md', { title: 'Three', group: 'Soon', order: 3 }),
  ]).sections;
  assert.deepEqual(
    section.groups.map((group) => [group.title, titles(group.pages)]),
    [
      [null, ['Overview']],
      ['Soon', ['Two', 'Three']],
      ['Later', ['Four']],
    ],
  );
});
