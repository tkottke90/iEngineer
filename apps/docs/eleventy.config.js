import { HtmlBasePlugin } from '@11ty/eleventy';

export default function (eleventyConfig) {
  // Applies pathPrefix to the root-absolute links written in templates and content.
  eleventyConfig.addPlugin(HtmlBasePlugin);
  eleventyConfig.addPassthroughCopy({ 'src/version-switch.mjs': 'js/version-switch.mjs' });
  // Tailwind writes the stylesheet straight into dist/, outside Eleventy's own watch.
  eleventyConfig.setServerOptions({ watch: ['dist/css/**/*.css'] });

  return {
    dir: { input: 'content', output: 'dist', includes: '_includes' },
    markdownTemplateEngine: 'njk',
    htmlTemplateEngine: 'njk',
    pathPrefix: process.env.DOCS_PATH_PREFIX || '/',
  };
}
