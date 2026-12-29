import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pathOf } from '../src/motion';
import {
  addPoint, allowedPlace, drawOrder, duplicate, hitOf, inheritOrder, movePoint, moveThing, orderOf, orderProblem, parseScene, remove, removePoint, setOrder,
  thingsOf, type Thing,
} from '../src/scene';

const scenes = resolve(import.meta.dirname, 'fixtures');
const read = (id: string): string => readFileSync(resolve(scenes, `${id}.json`), 'utf8');
const find = (text: string, key: string): Thing => thingsOf(parseScene(text)).find((t) => t.key === key)!;

/** A small 2D scene. The spaces are odd on purpose: they must stay. */
const small = (hit: object): string => `{ "id":"s",  "width": 1000, "height": 1000.0, "own_field": [1,  2],
  "pieces": [ { "id": "low", "x": 5, "y": 5, "width": 10, "height": 10, "layer": 1 }, { "id": "high", "x": 5, "y": 5, "width": 10, "height": 10, "layer": 30 } ],
  "targets": [ { "id": "a", "x": 100.0, "y": 200, "width": 40, "height": 40, "layer": 10, "hit": ${JSON.stringify(hit)},
    "move": { "points": [ { "x": 150, "y": 200 } ] }, "copies": [ { "x": 500, "y": 500, "width": 80, "height": 20 }, { "x": 1, "y": 1, "in_front_of": "high" }, { "x": 1, "y": 1, "behind": ["low"] } ] } ] }`;
const circle = { type: 'circle', x: 110, y: 200, radius: 30 };

describe('moveThing', () => {
  it('leaves the file as it is when the place is the same', () => {
    for (const id of ['flat_room', 'solid_room']) {
      const text = read(id);
      for (const t of thingsOf(parseScene(text))) expect(moveThing(text, t, { x: t.entry.x, y: t.entry.y, z: t.entry.z })).toBe(text);
    }
  });

  it('moves the touch area and the path, and changes nothing else', () => {
    const text = small(circle);
    const moved = moveThing(text, find(text, 'a'), { x: 107, y: 200 });
    expect(moved).toBe(text.replace('"x": 100.0', '"x": 107').replace('"x":110', '"x":117').replace('"x": 150', '"x": 157'));
  });

  it('moves the corners of a polygon, which are one line of numbers', () => {
    const text = small({ type: 'polygon', points: [80, 180, 120, 180, 100, 220] });
    const moved = find(moveThing(text, find(text, 'a'), { x: 110, y: 195 }), 'a');
    expect(moved.entry.hit).toEqual({ type: 'polygon', points: [90, 175, 130, 175, 110, 215] });
  });

  it('moves a copy alone', () => {
    const text = small(circle);
    const after = moveThing(text, find(text, 'a#1'), { x: 510, y: 490 });
    expect(after).toBe(text.replace('"x": 500, "y": 500', '"x": 510, "y": 490'));
  });

  it('moves a 3D thing with its path in all three directions', () => {
    const text = read('solid_room');
    const before = find(text, 'dog');
    const after = find(moveThing(text, before, { x: 0.122, y: 0.201, z: -0.151 }), 'dog');
    expect(after.entry).toMatchObject({ x: 0.122, y: 0.201, z: -0.151, move: { points: [{ x: 0.122, y: 0.201, z: -0.631 }] } });
  });
});

describe('allowedPlace', () => {
  it('keeps the picture and the touch area of an object inside a 2D scene', () => {
    const text = small(circle);
    const at = (x: number, y: number): object => allowedPlace(parseScene(text), find(text, 'a'), { x, y });
    expect(at(-50, -50)).toEqual({ x: 20, y: 30 }); // the picture decides at the left, the touch area below
    expect(at(2000, 2000)).toEqual({ x: 960, y: 970 }); // the touch area decides at the right: 10 + 30
  });

  it('keeps a 3D thing inside the room', () => {
    const text = read('solid_room');
    expect(allowedPlace(parseScene(text), find(text, 'frog'), { x: 9, y: -1, z: -9 })).toEqual({ x: 2.55, y: 0, z: -1.781 });
  });
});

it('gives a copy the touch area of its target, moved and scaled', () => {
  expect(hitOf(find(small(circle), 'a#1'))).toEqual({ type: 'circle', x: 520, y: 500, radius: 60 });
});

it('draws in the order of the game', () => {
  expect(drawOrder(thingsOf(parseScene(small(circle)))).map((t) => t.key)).toEqual(['a#3', 'low', 'a', 'a#1', 'high', 'a#2']);
});

describe('setOrder', () => {
  const text = small(circle);
  const drawn = (t: string): string[] => drawOrder(thingsOf(parseScene(t))).map((o) => o.key);
  const a = find(text, 'a');

  it('puts an object in front of a piece, and back', () => {
    const front = setOrder(text, a, { layer: 10, front: ['high'], behind: [] });
    expect(front).toContain('"in_front_of": "high" }');
    expect(drawn(front).indexOf('a')).toBeGreaterThan(drawn(front).indexOf('high'));
    expect(setOrder(front, find(front, 'a'), { layer: 10, front: [], behind: [] })).toBe(text);
  });

  it('lets a copy leave the order of its target and take it again', () => {
    const base = setOrder(text, a, { layer: 10, front: ['high'], behind: [] });
    const own = setOrder(base, find(base, 'a#1'), { layer: 10, front: [], behind: [] });
    expect(orderOf(find(own, 'a#1'))).toEqual({ layer: 10, front: [], behind: [] });
    expect(orderOf(find(own, 'a')).front).toEqual(['high']);
    expect(inheritOrder(own, find(own, 'a#1'))).toBe(base);
  });

  it('says when two wishes cannot both be met', () => {
    const wrong = setOrder(text, a, { layer: 10, front: ['high'], behind: ['low'] });
    expect(orderProblem(thingsOf(parseScene(wrong)), find(wrong, 'a'))).toMatch('low');
    expect(drawn(wrong)).toEqual(drawn(text));
  });
});

describe('duplicate and remove', () => {
  it('adds a copy of an object with its path, and takes it out again', () => {
    const text = read('flat_room');
    const scene = parseScene(text);
    const made = duplicate(text, scene, thingsOf(scene), find(text, 'bird'));
    expect(made).toMatchObject({ key: 'bird#1', made: null });
    expect(find(made.text, 'bird#1').entry).toEqual({ x: 690, y: 856, move: { ...find(text, 'bird').entry.move, points: [{ x: 740, y: 856 }, { x: 644, y: 856 }] } });
    expect(made.text.split('\n').length).toBe(text.split('\n').length);
    expect(remove(made.text, thingsOf(parseScene(made.text)), find(made.text, 'bird#1'))).toBe(text);
  });

  it('makes a new piece with files of its own, on a line of its own', () => {
    for (const [id, piece] of [['flat_room', 'fg_plant'], ['solid_room', 'fg_water']]) {
      const text = read(id);
      const scene = parseScene(text);
      const made = duplicate(text, scene, thingsOf(scene), find(text, piece));
      expect(made.id).toBe(`${piece}_copy2`);
      expect(made.made!.from).toBe(piece);
      expect(Object.values(made.made!.files)).toContain(`${piece}_copy2.${piece === 'fg_plant' ? 'png' : 'glb'}`);
      expect(made.text.split('\n').length).toBe(text.split('\n').length + 1);
      expect(remove(made.text, thingsOf(parseScene(made.text)), find(made.text, made.key))).toBe(text);
    }
  });

  it('makes objects forget a piece that is gone', () => {
    const text = read('flat_room');
    const after = remove(text, thingsOf(parseScene(text)), find(text, 'fg_box'));
    expect(after).not.toContain('fg_box');
    expect(orderOf(find(after, 'wool#1'))).toEqual({ layer: 10, front: [], behind: [] });
  });
});

describe('a path', () => {
  const text = small(circle);
  const scene = parseScene(text);

  it('gets, changes and loses points', () => {
    const more = addPoint(text, scene, find(text, 'a'));
    expect(find(more, 'a').entry.move!.points).toEqual([{ x: 150, y: 200 }, { x: 270, y: 200 }]);
    const moved = movePoint(more, scene, find(more, 'a'), 1, { x: 5000, y: 300 });
    expect(find(moved, 'a').entry.move!.points[1]).toEqual({ x: 960, y: 300 });
    expect(find(removePoint(moved, find(moved, 'a'), 0), 'a').entry.move!.points).toEqual([{ x: 960, y: 300 }]);
    expect(find(removePoint(text, find(text, 'a'), 0), 'a').entry.move).toBeUndefined();
    expect(find(addPoint(text, scene, find(text, 'a#1')), 'a#1').entry.move).toEqual({ points: [{ x: 620, y: 500 }] });
  });

  it('gets a new point beside the start and not on it', () => {
    const near = moveThing(text, find(text, 'a'), { x: 900, y: 200 }); // its one point is at 950 now, near the right edge
    const more = addPoint(near, scene, find(near, 'a'));
    expect(find(more, 'a').entry.move!.points[1]).toEqual({ x: 830, y: 200 });
    const third = addPoint(more, scene, find(more, 'a'));
    expect(find(third, 'a').entry.move!.points[2]).toEqual({ x: 710, y: 200 });
  });

  it('is there and back with a rest at both ends', () => {
    const at = pathOf(scene, find(text, 'a'))!; // 50 units at 40 a second, one second of rest
    expect([0, 1, 1.625, 2.25, 3.25, 3.875, 4.5].map((s) => at(s).x)).toEqual([0, 0, 25, 50, 50, 25, 0]);
  });

  it('turns a figure of a 3D scene the way it goes', () => {
    const town = read('solid_room');
    const dog = pathOf(parseScene(town), find(town, 'dog'))!; // 0.48 m to the back at 0.2 m a second, 1.5 s of rest
    expect(dog(2)).toMatchObject({ turn: 0, clip: 'run' });
    expect(Math.abs(dog(1.5 + 2.4 + 1.5 + 1).turn)).toBeCloseTo(180);
    expect(dog(0.5).clip).toBeUndefined();
  });
});
