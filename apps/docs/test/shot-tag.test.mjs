import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createShotTag, displaySize, diagram } from '../src/shot-tag.mjs';

/** The smallest file that states a size: the PNG signature and the IHDR chunk's first fields. */
function png(width, height) {
  const buffer = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer);
  buffer.writeUInt32BE(13, 8);
  buffer.write('IHDR', 12);
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}

const dir = mkdtempSync(path.join(tmpdir(), 'shots-'));
writeFileSync(path.join(dir, 'desktop.png'), png(2880, 1800));
writeFileSync(path.join(dir, 'phone.png'), png(780, 1688));
const tag = createShotTag(dir);

test('the size on screen is half the pixels', () => {
  assert.deepEqual(displaySize(2880, 1800), { width: 1440, height: 900 });
  assert.deepEqual(displaySize(901, 401), { width: 451, height: 201 });
});

test('a phone image is at most 300 wide, its height following', () => {
  assert.deepEqual(displaySize(780, 1688), { width: 300, height: 649 });
});

test('a page may make an image smaller, never larger', () => {
  assert.deepEqual(displaySize(2880, 1800, 480), { width: 480, height: 300 });
  assert.deepEqual(displaySize(600, 400, 900), { width: 300, height: 200 });
  assert.throws(() => displaySize(600, 400, 0), /width/);
  assert.throws(() => displaySize(600, 400, 'wide'), /width/);
});

test('the figure links to the file and carries a dialog', () => {
  const html = tag('desktop', 'Race Control mid-race');
  assert.match(html, /^<figure class="shot">/);
  assert.match(html, /<a class="shot-open" href="\/img\/shots\/desktop\.png">/);
  assert.match(html, /<img src="\/img\/shots\/desktop\.png" width="1440" height="900"/);
  assert.match(html, /<figcaption>Race Control mid-race<\/figcaption>/);
  assert.match(html, /<dialog class="shot-dialog" aria-label="Race Control mid-race">/);
});

test('nunjucks keyword arguments set the width', () => {
  assert.match(tag('desktop', 'x', { width: 480, __keywords: true }), /width="480" height="300"/);
});

test('the caption is escaped', () => {
  const html = tag('desktop', 'A "quoted" <b> & more');
  assert.match(html, /alt="A &quot;quoted&quot; &lt;b&gt; &amp; more"/);
  assert.doesNotMatch(html, /<b>/);
});

test('no blank lines, which would end the HTML block in Markdown', () => {
  assert.doesNotMatch(tag('phone', 'x'), /\n\s*\n/);
});

test('a missing image or caption fails', () => {
  assert.throws(() => tag('nope', 'x'), /nope/);
  assert.throws(() => tag('desktop', ''), /caption/);
});

test('a diagram is a captioned figure that links to itself', () => {
  const html = diagram('hosting', 'Where "it" runs');
  assert.match(html, /^<figure class="diagram">\n<a href="\/img\/hosting\.svg">/);
  assert.match(html, /alt="Where &quot;it&quot; runs"/);
  assert.match(html, /<figcaption[^>]*>Where &quot;it&quot; runs<\/figcaption>/);
  assert.throws(() => diagram('hosting'), /needs a caption/);
});
