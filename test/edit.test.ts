import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { check, type Facts } from '../src/checks';
import { addThing, changeCorners, fitPicture, freeId, handlesOf, hitOfKind, idFrom, idFromFile, moveHandle, newScene, randomPlace, resize, setHit } from '../src/edit';
import { parseScene, thingsOf, type Thing } from '../src/scene';

const scenes = resolve(import.meta.dirname, 'fixtures');
const read = (id: string): string => readFileSync(resolve(scenes, `${id}.json`), 'utf8');
const find = (text: string, key: string): Thing => thingsOf(parseScene(text)).find((t) => t.key === key)!;
const attic = read('flat_room');

describe('resize', () => {
  it('scales the touch area of an object with its picture', () => {
    const text = resize(attic, find(attic, 'lamp'), 70, 70);
    expect(find(text, 'lamp').entry).toMatchObject({ x: 800, y: 1060, width: 70, height: 70, hit: { x: 800, y: 1060, radius: 40 } });
  });

  it('brings an object that has become too large for its place back into the scene', () => {
    expect(find(resize(attic, find(attic, 'wool'), 400, 400), 'wool').entry).toMatchObject({ x: 229, hit: { x: 229, radius: 229 } });
  });

  it('gives a copy a size of its own', () => {
    const text = resize(attic, find(attic, 'wool#1'), 100, 100);
    expect(find(text, 'wool#1').entry).toMatchObject({ width: 100, height: 100 });
    expect(find(text, 'wool').entry).toMatchObject({ width: 140, height: 140, hit: { radius: 80 } });
  });
});

describe('fitPicture', () => {
  const lamp = find(attic, 'lamp'); // 140 x 140, its lower edge at 990
  it('stays inside the old place and stands where it stood', () => {
    expect(find(fitPicture(attic, lamp, 100, 200), 'lamp').entry).toMatchObject({ x: 800, y: 1060, width: 70, height: 140 });
    expect(find(fitPicture(attic, lamp, 400, 200), 'lamp').entry).toMatchObject({ x: 800, y: 1025, width: 140, height: 70, hit: { y: 1025 } });
  });
  it('changes nothing when the shape is the same', () => {
    expect(fitPicture(attic, lamp, 512, 512)).toBe(attic);
  });
});

describe('the dots of a thing', () => {
  const lantern = find(attic, 'lamp');

  it('change the size with and without the shape', () => {
    const corner = handlesOf(parseScene(attic), lantern).find((h) => h.kind === 'size')!;
    expect(corner).toMatchObject({ x: 870, y: 1130 });
    expect(find(moveHandle(attic, lantern, 'size', { x: 850, y: 1110 }, false), 'lamp').entry).toMatchObject({ width: 100, height: 100 });
    expect(find(moveHandle(attic, lantern, 'size', { x: 850, y: 1090 }, true), 'lamp').entry).toMatchObject({ width: 100, height: 60 });
  });

  it('shape every kind of touch area', () => {
    expect(find(moveHandle(attic, lantern, 'hit-size', { x: 800, y: 1000 }, false), 'lamp').entry.hit).toMatchObject({ type: 'circle', radius: 60 });
    const rect = setHit(attic, lantern, hitOfKind(lantern, 'rect'));
    expect(find(moveHandle(rect, find(rect, 'lamp'), 'hit-size', { x: 750, y: 1020 }, false), 'lamp').entry.hit).toEqual({ type: 'rect', x: 800, y: 1060, width: 100, height: 80 });
    const poly = setHit(attic, lantern, hitOfKind(lantern, 'polygon'));
    const moved = moveHandle(poly, find(poly, 'lamp'), 'hit-2', { x: 811, y: 1222 }, false);
    expect((find(moved, 'lamp').entry.hit as { points: number[] }).points.slice(2, 4)).toEqual([811, 1222]);
    const more = changeCorners(moved, find(moved, 'lamp'), true);
    expect((find(more, 'lamp').entry.hit as { points: number[] }).points).toHaveLength(14);
  });
});

it('makes an id from a name', () => {
  expect(idFrom('  Đèn dầu, đỏ! ')).toBe('den_dau_do');
});

it('writes a new scene that takes its first objects one on each line', () => {
  for (const solid of [false, true]) {
    let text = newScene('garden', solid, 2048, 2048);
    text = addThing(text, 'apple', true, 2);
    text = addThing(text, 'pear', true, 1);
    text = addThing(text, 'fg_tree', false, 0.5);
    expect(text.split('\n').filter((l) => /^ {4}\{ "id"/.test(l))).toHaveLength(3);
    const scene = parseScene(text);
    expect(scene.targets.map((t) => t.name_key)).toEqual(['obj_apple', 'obj_pear']);
    if (solid) expect(scene.targets[0]).toMatchObject({ model: 'obj_apple.glb', x: 0, y: 0, z: 0 });
    else expect(scene.targets[0]).toMatchObject({ image: 'obj_apple.png', x: 1024, y: 1024, width: 140, height: 70, hit: { radius: 80 } });
  }
});

describe('check', () => {
  /** A scene whose files and names are all there. */
  const facts: Facts = {
    languages: [{ code: 'en', name: 'English' }, { code: 'vi', name: 'Tiếng Việt' }], word: (_, key) => (key === 'obj_apple' ? undefined : key),
    has: (file) => !file.includes('apple'), size: () => undefined, triangles: 0, seen: () => 1,
  };
  const said = (text: string, f: Facts): string[] => check(parseScene(text), thingsOf(parseScene(text)), f).map((p) => p.text);

  it('finds nothing wrong in good scenes', () => {
    for (const id of ['flat_room', 'solid_room']) expect(said(read(id), facts)).toEqual([]);
  });

  it('finds what is wrong', () => {
    const text = addThing(attic, 'apple', true, 1).replace('"x": 572, "y": 1172', '"x": 620, "y": 590');
    const all = said(text, { ...facts, seen: (t) => (t.key === 'lamp' ? 0.2 : 1) });
    expect(all).toContain('apple: Chưa có tên English');
    expect(all).toContain('apple: Chưa có ảnh, game sẽ vẽ hình tạm');
    expect(all).toContain('cup#1: Nằm đè lên cup');
    expect(all).toContain('lamp: Bị trang trí che 80%, phải thấy ít nhất một nửa');
  });
});

describe('freeId', () => {
  it('keeps a free id, numbers a taken one, and numbers the fallback', () => {
    const taken = new Set(['lamp', 'lamp_2', 'vat_1']);
    expect(freeId('cup', taken, 'vat')).toBe('cup');
    expect(freeId('lamp', taken, 'vat')).toBe('lamp_3');
    expect(freeId('', taken, 'vat')).toBe('vat_2');
  });
  it('takes the id from the name of a file', () => {
    expect(idFromFile('Gấu bông.PNG')).toBe('gau_bong');
    expect(idFromFile('图.png')).toBe('');
  });
});

describe('randomPlace', () => {
  it('puts a new object whole inside a 2D scene, with its touch area', () => {
    for (const r of [0, 0.999]) {
      const text = randomPlace(addThing(attic, 'cup', true, 1), 'cup', () => r);
      const cup = find(text, 'cup');
      const s = parseScene(text);
      expect(cup.entry.x - cup.entry.width! / 2).toBeGreaterThanOrEqual(0);
      expect(cup.entry.x + cup.entry.width! / 2).toBeLessThanOrEqual(s.width);
      expect(cup.entry.y - cup.entry.height! / 2).toBeGreaterThanOrEqual(0);
      expect(cup.entry.y + cup.entry.height! / 2).toBeLessThanOrEqual(s.height);
      expect(cup.entry.hit).toMatchObject({ x: cup.entry.x, y: cup.entry.y });
    }
  });
  it('keeps away from the other objects', () => {
    let n = 0;
    const steps = [0.5, 0.5, 0, 0]; // the middle first, then a corner
    const text = randomPlace(addThing(attic, 'cup', true, 1), 'cup', () => steps[n++ % steps.length]);
    const cup = find(text, 'cup');
    const near = Math.min(...thingsOf(parseScene(text)).filter((t) => t.kind !== 'piece' && t.key !== 'cup').map((t) => Math.hypot(t.entry.x - cup.entry.x, t.entry.y - cup.entry.y)));
    expect(near).toBeGreaterThan(100);
  });
  it('stands a new object on the floor of a 3D room', () => {
    const room = read('solid_room');
    const text = randomPlace(addThing(room, 'cup', true, 1), 'cup', () => 0.999);
    const { x, y, z } = find(text, 'cup').entry;
    const r = parseScene(room).room!;
    expect(y).toBe(0);
    expect(Math.abs(x)).toBeLessThan(r.width / 2);
    expect(Math.abs(z!)).toBeLessThan(r.depth / 2);
  });
});
