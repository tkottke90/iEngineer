import { HtmlBasePlugin } from '@11ty/eleventy';
import { navTree } from './src/nav.mjs';
import { createShotTag, diagram } from './src/shot-tag.mjs';

export default function (eleventyConfig) {
  // Applies pathPrefix to the root-absolute links written in templates and content.
  eleventyConfig.addPlugin(HtmlBasePlugin);
  eleventyConfig.addPassthroughCopy({ 'src/version-switch.mjs': 'js/version-switch.mjs' });
  eleventyConfig.addPassthroughCopy({ 'src/zoom.mjs': 'js/zoom.mjs' });
  eleventyConfig.addPassthroughCopy({ 'src/nav-sections.mjs': 'js/nav-sections.mjs' });
  eleventyConfig.addFilter('navTree', navTree);
  // Each version's build carries the screenshots of its own release.
  eleventyConfig.addPassthroughCopy('content/img');
  eleventyConfig.addShortcode('shot', createShotTag('content/img/shots'));
  eleventyConfig.addShortcode('diagram', diagram);
  // A block for what is described but not built yet. The blank lines let Markdown read what is inside.
  eleventyConfig.addPairedShortcode(
    'future',
    (content) =>
      `<blockquote class="future">\n<p class="future-title">Not built yet</p>\n\n${content.trim()}\n\n</blockquote>`,
  );
  // Tailwind writes the stylesheet straight into dist/, outside Eleventy's own watch.
  eleventyConfig.setServerOptions({ watch: ['dist/css/**/*.css'] });

  return {
    dir: { input: 'content', output: 'dist', includes: '_includes' },
    markdownTemplateEngine: 'njk',
    htmlTemplateEngine: 'njk',
    pathPrefix: process.env.DOCS_PATH_PREFIX || '/',
  };
}
