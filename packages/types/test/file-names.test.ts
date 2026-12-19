import { expect } from 'chai';
import { uploadName } from '../src/file-names.js';

describe('uploadName', () => {
  const cases: Array<[string, string, string]> = [
    ['keeps a name the server already takes', 'logo.svg', 'logo.svg'],
    [
      'keeps capitals, digits, dots, underscores and dashes',
      'Team_Logo-2.v3.png',
      'Team_Logo-2.v3.png',
    ],
    [
      'turns spaces and other characters into dashes',
      'Schedule view@1x.png',
      'Schedule-view-1x.png',
    ],
    ['drops a dash next to a dot', 'photo (1).png', 'photo-1.png'],
    ['lowercases the extension', 'Banner.PNG', 'Banner.png'],
    ['drops accents', 'Café crème.svg', 'Cafe-creme.svg'],
    ['drops a leading underscore or dot', '_partial.css', 'partial.css'],
    ['treats a leading-dot name as having no extension', '.hidden', 'hidden'],
    ['names a file with nothing usable "file"', '@@@.png', 'file.png'],
    ['keeps only the last segment of a path', 'C:\\pics\\my logo.png', 'my-logo.png'],
    ['collapses runs of dashes', 'a -- b.css', 'a-b.css'],
  ];

  for (const [what, input, output] of cases) {
    it(`${what}: ${JSON.stringify(input)} → ${JSON.stringify(output)}`, () => {
      expect(uploadName(input)).to.equal(output);
    });
  }

  it('shortens a very long name, keeping the extension', () => {
    const name = uploadName(`${'a'.repeat(300)}.png`);
    expect(name).to.equal(`${'a'.repeat(100)}.png`);
  });

  it('gives a name the server path rule accepts', () => {
    const SEGMENT_RE = /^[A-Za-z0-9-][A-Za-z0-9._-]*$/;
    const names = [
      'Schedule view@1x.png',
      ' .x',
      '日本語.png',
      '---.css',
      'a b c',
      '__init__.css',
    ].map(uploadName);
    expect(names.filter((n) => !SEGMENT_RE.test(n))).to.deep.equal([]);
  });
});
