// Every declared shot has its image and is shown by a page, and no image is left behind.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const docs = path.resolve(import.meta.dirname, '..');
const names = (dir, suffix) =>
  readdirSync(path.join(docs, dir))
    .filter((file) => file.endsWith(suffix))
    .map((file) => file.slice(0, -suffix.length))
    .sort();

const declared = names('shots', '.shot.ts');
const images = names('content/img/shots', '.png');
const used = readdirSync(path.join(docs, 'content'), { recursive: true })
  .filter((file) => /\.(md|njk)$/.test(file))
  .flatMap((file) => [
    ...readFileSync(path.join(docs, 'content', file), 'utf8').matchAll(/{%\s*shot\s+"([^"]+)"/g),
  ])
  .map((match) => match[1]);

test('every shot has an image, and every image a shot', () => {
  assert.deepEqual(images, declared);
});

test('every shot is shown by a page', () => {
  assert.deepEqual(
    declared.filter((name) => !used.includes(name)),
    [],
  );
});
