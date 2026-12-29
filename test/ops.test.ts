import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OPS } from '../src/ops-schema';
import { fromBox, runOps, toBox, type Bench } from '../src/ops';
import { parseScene, thingsOf } from '../src/scene';

const read = (id: string): string => readFileSync(resolve(import.meta.dirname, 'fixtures', `${id}.json`), 'utf8');

/** A scene in the memory, without pictures. */
function bench(start: string): Bench & { now: () => string; words: () => Record<string, string> } {
  let text = start;
  let texts: Record<string, string> = { en: '{\n  "scene_name": "A"\n}\n', vi: '{\n  "scene_name": "B"\n}\n' };
  const b = {
    id: 'test_room', empty: start === '', text: () => text, texts: () => texts, languages: ['en', 'vi'],
    change: async (next: string, words?: Record<string, string>) => void ([text, texts] = [next, words ?? texts]),
    put: async (_: string, __: Blob, next: string) => void (text = next), file: () => new Blob(), sizeOf: () => undefined, makeIcon: async () => {}, heightBelow: () => 0.25,
    start: async (next: string, words: Record<string, string>) => {
      [text, texts, b.empty] = [next, words, false];
    },
    made: () => {}, thumbnail: async () => {}, now: () => text, words: () => texts,
  };
  return b;
}
const thing = (text: string, key: string): object => thingsOf(parseScene(text)).find((t) => t.key === key)!.entry;

describe('box_2d', () => {
  const attic = parseScene(read('flat_room'));
  it('counts from the top left corner', () => {
    expect(fromBox(attic, [0, 0, 500, 250])).toEqual({ x: 128, y: 1152, width: 256, height: 768 });
    expect(toBox(attic, thingsOf(attic).find((t) => t.key === 'lamp')!)).toEqual([264, 713, 355, 850]);
  });
  it('is the floor seen from above in 3D', () => {
    expect(fromBox(parseScene(read('solid_room')), [0, 500, 0.0002, 1000]).x).toBeCloseTo(5.1 / 4);
    expect(fromBox(parseScene(read('solid_room')), [900, 0, 1000, 10]).y).toBeCloseTo(3.5625 * 0.45);
  });
  it('refuses a box that is turned over', () => {
    expect(() => fromBox(attic, [500, 0, 100, 10])).toThrow('ymin < ymax');
  });
});

describe('runOps', () => {
  it('builds a scene', async () => {
    const b = bench('');
    await runOps(b, [
      { op: 'new_scene', type: '2d', names: { en: 'Garden', vi: 'Vườn' }, hints: 2 },
      { op: 'add', id: 'fg_bush', kind: 'piece', x: 500, y: 500, width: 300 },
      { op: 'add', id: 'apple', kind: 'target', names: { en: 'Apple', vi: 'Táo' }, box_2d: [400, 400, 500, 500], behind: ['fg_bush'], hit: { type: 'rect' } },
      { op: 'copy', id: 'apple', x: 1500, y: 300 },
      { op: 'update', id: 'apple#1', move: { points: [{ x: 1700, y: 300 }] } },
    ]);
    expect(parseScene(b.now())).toMatchObject({ id: 'test_room', hints_per_scene: 2 });
    expect(thing(b.now(), 'apple')).toMatchObject({ x: 922, y: 1126, width: 205, height: 205, behind: 'fg_bush', hit: { type: 'rect', x: 922, y: 1126 } });
    expect(thing(b.now(), 'apple#1')).toMatchObject({ x: 1500, y: 300, move: { points: [{ x: 1700, y: 300 }] } });
    expect(JSON.parse(b.words().vi)).toEqual({ scene_name: 'Vườn', obj_apple: 'Táo' });
  });

  it('drops a model on what is below', async () => {
    const b = bench(read('solid_room'));
    const [done] = await runOps(b, [{ op: 'update', id: 'frog', x: 1, z: 1, drop: true }]);
    expect(done.now).toEqual({ x: 1, y: 0.25, z: 1 });
  });

  it('says what is wrong, and where', async () => {
    const say = (...ops: object[]): Promise<string> => runOps(bench(read('flat_room')), ops).then(() => 'fine', (e: Error) => e.message);
    expect(await say({ op: 'fly' })).toMatch('ops[0]: "op" must be one of new_scene');
    expect(await say({ op: 'remove', id: 'cup' }, { op: 'update', id: 'cup', size: 3 })).toMatch('ops[1] has no field "size"');
    expect(await say({ op: 'update', id: 'cup', turn: 3 })).toMatch('"turn" is only for 3D scenes');
    expect(await say({ op: 'update', id: 'cup#1', names: { en: 'x' } })).toMatch('change cup instead');
    expect(await say({ op: 'update', id: 'cup', x: 3, box_2d: [1, 2, 3, 4] })).toMatch('not both');
    expect(await say({ op: 'add', id: 'pot', kind: 'target', x: 5, y: 5 })).toMatch('needs "names" with en and vi');
    expect(await say({ op: 'update', id: 'cup', box_2d: [1, 2, 3] })).toMatch('box_2d has 3 entries, but needs 4');
    expect(await say({ op: 'new_scene', type: '2d', names: {} })).toMatch('is there already');
  });

  it('describes every field for the agent', () => {
    for (const [name, op] of Object.entries(OPS)) {
      expect(op.description, name).toBeTruthy();
      for (const [field, s] of Object.entries(op.properties!)) if (!s.const && field !== 'type' && field !== 'kind') expect(s.description, `${name}.${field}`).toBeTruthy();
    }
  });
});
