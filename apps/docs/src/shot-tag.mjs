// `{% shot "name", "caption", width=480 %}`: a documentation screenshot (Docs/Specs/docs-screenshots.md, Size).
import { closeSync, openSync, readSync } from 'node:fs';
import path from 'node:path';

/** Shots are taken at 2×. */
const SCALE = 2;
/** A phone shot (390 CSS pixels wide) would otherwise fill the screen's height. */
const PHONE = { pixels: 780, width: 300 };

/** The pixel size a PNG's header states. */
function pngSize(file) {
  const header = Buffer.alloc(24);
  const handle = openSync(file, 'r');
  try {
    readSync(handle, header, 0, header.length, 0);
  } finally {
    closeSync(handle);
  }
  if (header.toString('latin1', 12, 16) !== 'IHDR') throw new Error(`${file} is not a PNG`);
  return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
}

/** The size on screen of an image of `pixelWidth` × `pixelHeight`; `limit` can only make it smaller. */
export function displaySize(pixelWidth, pixelHeight, limit) {
  if (limit !== undefined && !(Number.isInteger(limit) && limit > 0)) {
    throw new Error(`A shot's width is a whole number of pixels, not ${limit}`);
  }
  const natural = Math.round(pixelWidth / SCALE);
  const capped = pixelWidth === PHONE.pixels ? PHONE.width : natural;
  const width = Math.min(capped, limit ?? capped);
  return { width, height: Math.round((pixelHeight * width) / pixelWidth) };
}

const escape = (text) =>
  text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** `{% diagram "name", "caption" %}`: a hand-drawn SVG in `content/img/`, linked to itself to open full size. */
export function diagram(name, caption) {
  if (!caption) throw new Error(`The diagram "${name}" needs a caption`);
  const src = `/img/${name}.svg`;
  const text = escape(caption);
  return [
    '<figure class="diagram">',
    `<a href="${src}"><img src="${src}" alt="${text}"></a>`,
    `<figcaption class="text-center max-w-[65ch] mx-auto">${text}</figcaption>`,
    '</figure>',
  ].join('\n');
}

/** The shortcode, reading images from `dir`. Paths are root-absolute: HtmlBasePlugin adds the version's prefix. */
export function createShotTag(dir) {
  return function shot(name, caption, options = {}) {
    if (!caption) throw new Error(`The shot "${name}" needs a caption`);
    let pixels;
    try {
      pixels = pngSize(path.join(dir, `${name}.png`));
    } catch (error) {
      throw new Error(`No screenshot "${name}": ${error.message}`);
    }
    const { width, height } = displaySize(pixels.width, pixels.height, options.width);
    const src = `/img/shots/${name}.png`;
    const text = escape(caption);
    return [
      '<figure class="shot">',
      `<a class="shot-open" href="${src}"><img src="${src}" width="${width}" height="${height}" alt="${text}" loading="lazy"></a>`,
      `<figcaption>${text}</figcaption>`,
      `<dialog class="shot-dialog" aria-label="${text}">`,
      `<div class="shot-bar"><p>${text}</p><button type="button" class="shot-close" aria-label="Close">&times;</button></div>`,
      `<div class="shot-scroll"><button type="button" class="shot-zoom" aria-pressed="false" aria-label="Full size"><img src="${src}" width="${pixels.width}" height="${pixels.height}" alt="${text}" loading="lazy"></button></div>`,
      '</dialog>',
      '</figure>',
    ].join('\n');
  };
}
