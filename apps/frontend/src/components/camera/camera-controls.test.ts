import { describe, expect, it } from 'vitest';
import { KEY, TOUCH_KEY } from './camera-controls';

describe('TOUCH_KEY', () => {
  it('is a key at least 40 px tall below md, and its usual size above', () => {
    expect(TOUCH_KEY.startsWith(KEY)).toBe(true);
    expect(TOUCH_KEY.split(' ')).toEqual(expect.arrayContaining(['min-h-10', 'md:min-h-0']));
  });
});
