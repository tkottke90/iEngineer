import { describe, expect, it } from 'vitest';
import { fitScale } from './fit';

describe('fitScale', () => {
  it('scales a tall overlay down to the height and centres it', () => {
    expect(fitScale(400, 900, { width: 800, height: 450 })).toEqual({
      scale: 0.5,
      left: 300,
      top: 0,
    });
  });

  it('scales a wide overlay down to the width and centres it', () => {
    expect(fitScale(1920, 200, { width: 960, height: 600 })).toEqual({
      scale: 0.5,
      left: 0,
      top: 250,
    });
  });

  it('never scales up', () => {
    expect(fitScale(200, 100, { width: 800, height: 600 })).toEqual({
      scale: 1,
      left: 300,
      top: 250,
    });
  });

  it('is zero in a box with no size yet', () => {
    expect(fitScale(400, 900, { width: 0, height: 0 }).scale).toBe(0);
  });
});
