import { describe, expect, it } from 'vitest';
import { cutOut, edgeColor, findObject } from '../src/cutout';

describe('cutOut', () => {
  /** A square of one color with a smaller one in it; the ring between them is half of each. */
  const picture = (back: number[], front: number[]): { data: Uint8ClampedArray; width: number; height: number } => {
    const data = new Uint8ClampedArray(20 * 20 * 4);
    for (let i = 0; i < 400; i++) {
      const d = Math.max(Math.abs((i % 20) - 9.5), Math.abs(Math.floor(i / 20) - 9.5));
      const part = d < 5 ? 1 : d < 6 ? 0.5 : 0;
      for (let c = 0; c < 3; c++) data[i * 4 + c] = back[c] * (1 - part) + front[c] * part;
      data[i * 4 + 3] = 255;
    }
    return { data, width: 20, height: 20 };
  };
  const at = (p: { data: Uint8ClampedArray }, x: number, y: number): number[] => [...p.data.slice((y * 20 + x) * 4, (y * 20 + x) * 4 + 4)];

  it('takes the magenta away and leaves no pink edge', () => {
    const p = picture([255, 0, 255], [40, 160, 40]);
    p.data.set([255, 0, 255, 255], (10 * 20 + 10) * 4); // a hole in the object
    cutOut(p, edgeColor(p)!);
    expect(at(p, 0, 0)[3]).toBe(0);
    expect(at(p, 10, 10)[3]).toBe(0);
    expect(at(p, 9, 9)).toEqual([40, 160, 40, 255]);
    const [r, g, b, a] = at(p, 4, 9);
    expect(a).toBeLessThan(255);
    expect(a === 0 || g >= Math.min(r, b)).toBe(true);
    expect(findObject(p)!.box.width).toBeLessThanOrEqual(12);
  });

  it('keeps white inside an object on white', () => {
    const p = picture([255, 255, 255], [90, 60, 30]);
    p.data.set([255, 255, 255, 255], (10 * 20 + 10) * 4);
    cutOut(p, edgeColor(p)!);
    expect(at(p, 0, 0)[3]).toBe(0);
    expect(at(p, 10, 10)).toEqual([255, 255, 255, 255]);
  });

  it('sees no plain background where there is none', () => {
    const p = picture([255, 0, 255], [0, 0, 0]);
    for (let x = 0; x < 20; x++) p.data.set([x * 12, 0, 0, 255], x * 4);
    for (let y = 0; y < 20; y++) p.data.set([0, y * 12, 0, 255], y * 20 * 4);
    expect(edgeColor(p)).toBeNull();
  });
});

it('keeps the loose parts of an object but not a mark in the corner', () => {
  const data = new Uint8ClampedArray(100 * 100 * 4);
  for (const [l, t, w, h] of [[20, 20, 40, 40], [30, 17, 4, 2], [92, 92, 5, 5]]) for (let y = t; y < t + h; y++) for (let x = l; x < l + w; x++) data[(y * 100 + x) * 4 + 3] = 255;
  expect(findObject({ data, width: 100, height: 100 })!.box).toEqual({ x: 20, y: 17, width: 40, height: 43 });
  expect(findObject({ data: new Uint8ClampedArray(400), width: 10, height: 10 })).toBeNull();
});
