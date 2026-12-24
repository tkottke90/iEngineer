// The CSS formatter alone: the package's main entry also bundles its HTML and JavaScript ones.
import lib from 'js-beautify/js/lib/beautify-css.js';

const { css_beautify } = lib;

/** A full format of a stylesheet. Only for served `.css` files, which hold no Nunjucks. */
export function formatCss(source: string): string {
  return css_beautify(source, {
    indent_size: 2,
    end_with_newline: source.endsWith('\n'),
    preserve_newlines: true,
    eol: source.includes('\r\n') ? '\r\n' : '\n',
  });
}
