import { describe, expect, it } from 'vitest';
import { expandTemplate } from './template';

describe('expandTemplate', () => {
  it('selects the first placeholder, markers removed', () => {
    expect(expandTemplate('{{ [[value]] | hms }}', '')).toEqual({
      text: '{{ value | hms }}',
      select: [3, 8],
    });
  });

  it('selects only the first of several placeholders', () => {
    expect(expandTemplate('{% for [[item]] in [[list]] %}', '').select).toEqual([7, 11]);
  });

  it('wraps the selection, the condition selected', () => {
    expect(expandTemplate('{% if [[condition]] %}[[selection]]{% endif %}', '<p>hi</p>')).toEqual({
      text: '{% if condition %}<p>hi</p>{% endif %}',
      select: [6, 15],
    });
  });

  it('leaves an empty line between tags when nothing is selected', () => {
    expect(expandTemplate('{% if [[condition]] %}[[selection]]{% endif %}', '').text).toBe(
      '{% if condition %}\n\n{% endif %}',
    );
  });

  it('puts the cursor on that empty line when there is no other placeholder', () => {
    expect(expandTemplate('{% raw %}[[selection]]{% endraw %}', '')).toEqual({
      text: '{% raw %}\n\n{% endraw %}',
      select: [10, 10],
    });
  });

  it('puts an empty selection inline when it is not between tags', () => {
    expect(expandTemplate('{# [[selection]] #}', '')).toEqual({ text: '{#  #}', select: [6, 6] });
  });

  it('puts the cursor after the insert when there is no placeholder', () => {
    expect(expandTemplate(' | hms', '')).toEqual({ text: ' | hms', select: [6, 6] });
  });

  it('drops the leading space when the text before ends in one', () => {
    expect(expandTemplate(' | hms', '', '{{ x ').text).toBe('| hms');
  });

  it('keeps the leading space after a word', () => {
    expect(expandTemplate(' | hms', '', '{{ x').text).toBe(' | hms');
  });

  it('inserts a selection holding [[ as it is', () => {
    expect(expandTemplate('{% raw %}[[selection]]{% endraw %}', 'a [[b]]').text).toBe(
      '{% raw %}a [[b]]{% endraw %}',
    );
  });
});
