import { describe, expect, it } from 'vitest';
import { cutOut, edgeColor, findObjects, gridFor } from '../src/cutout';
import { makePrompt, readAnswer, sheetPicture } from '../src/gemini';

describe('readAnswer', () => {
  const ops = [{ op: 'remove', id: 'a' }];
  it('finds the JSON in a whole answer', () => {
    expect(readAnswer(`Ý tưởng của tôi {hay}.\n\`\`\`json\n${JSON.stringify({ ops, pictures: { a: 'an apple', b: 3 } })}\n\`\`\`\nXong.`)).toEqual({ ops, pictures: { a: 'an apple' } });
  });
  it('reads bare JSON, a bare list, odd spaces and a comma too many', () => {
    expect(readAnswer(JSON.stringify({ ops })).ops).toEqual(ops);
    expect(readAnswer(`JSON\n${JSON.stringify(ops)}`).ops).toEqual(ops);
    expect(readAnswer('{\u00A0"ops": [ { "op": "remove", "id": "a", }, ] }').ops).toEqual(ops);
  });
  it('says what is wrong', () => {
    expect(() => readAnswer('Xin chào')).toThrow('no JSON');
    expect(() => readAnswer('```json\n{ "ops": [ { ] }\n```')).toThrow('cannot be read');
    expect(() => readAnswer('{ "a": 1 }')).toThrow('no list "ops"');
  });
});

it('tells about the fields of the kind of scene that is open only', () => {
  const flat = makePrompt({ scene: 's' }, false, 'thêm táo');
  expect(flat).toContain('thêm táo');
  expect(flat).toContain('in_front_of: array');
  expect(flat).not.toMatch(/face_ahead|metres|files:|--view|undefined/);
  const solid = makePrompt({ scene: 's' }, true, '');
  expect(solid).toContain('scale: number');
  expect(solid).not.toMatch(/in_front_of|scene units|files:|--view|undefined/);
  expect(flat.length).toBeLessThan(12_000);
});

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
    expect(findObjects(p, 1, 1)[0]!.box.width).toBeLessThanOrEqual(12);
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

describe('several objects in one picture', () => {
  /** A see-through picture of 100 x 100 with filled boxes: left, top, width, height. */
  const boxes = (...all: number[][]): { data: Uint8ClampedArray; width: number; height: number } => {
    const data = new Uint8ClampedArray(100 * 100 * 4);
    for (const [l, t, w, h] of all) for (let y = t; y < t + h; y++) for (let x = l; x < l + w; x++) data[(y * 100 + x) * 4 + 3] = 255;
    return { data, width: 100, height: 100 };
  };

  it('are found row by row, also when one reaches into the next cell', () => {
    const found = findObjects(boxes([10, 10, 45, 30], [70, 10, 20, 20], [10, 60, 30, 30]), 2, 2);
    expect(found.map((f) => f?.box ?? null)).toEqual([{ x: 10, y: 10, width: 45, height: 30 }, { x: 70, y: 10, width: 20, height: 20 }, { x: 10, y: 60, width: 30, height: 30 }, null]);
    expect(found[0]!.mine(20 * 100 + 53)).toBe(true);
    expect(found[1]!.mine(20 * 100 + 53)).toBe(false);
  });

  it('keep their loose parts but not a mark in the corner', () => {
    const [f] = findObjects(boxes([20, 20, 40, 40], [30, 17, 4, 2], [92, 92, 5, 5]), 1, 1);
    expect(f!.box).toEqual({ x: 20, y: 17, width: 40, height: 43 });
  });

  it('are asked for in the grid in which they are cut', () => {
    expect([1, 2, 4, 5, 7, 9].map(gridFor)).toEqual([[1, 1], [2, 1], [2, 2], [3, 2], [3, 3], [3, 3]].map(([columns, rows]) => ({ columns, rows })));
    const text = sheetPicture(['a red apple', 'a mug', 'a ball', 'a hat', 'a key'], 3, 2);
    expect(text).toContain('5. (row 2, column 2) a key');
    expect(text).toContain('cells that are left stay empty');
  });
});
