import { setValue } from './json';
import { allowedPlace, clamp, is3d, moveThing, movePoint, parseScene, round, sizeOf, thingsOf, type Entry, type Hit, type Point, type Scene, type Thing } from './scene';

/** The smallest picture or touch area (scene units); less can hardly be seen or tapped. */
const SMALLEST = 10;
/** The touch area of a new object is this much larger than its picture, as in scene 1. */
const HIT_PART = 1.14;
const NEW_SIZE = 140;

/** Finds a thing again after a change of the text. */
const again = (text: string, key: string): Thing => thingsOf(parseScene(text)).find((t) => t.key === key)!;

/** Writes a touch area in place of the old one. */
export const setHit = (text: string, t: Thing, hit: Hit): string => setValue(text, [...t.path, 'hit'], hit);

/** Changes the size of a thing of a 2D scene. The touch area of a target grows with it, and it stays inside the scene. */
export function resize(text: string, t: Thing, width: number, height: number): string {
  const old = sizeOf(t);
  const scene = parseScene(text);
  const w = round(clamp(width, SMALLEST, scene.width * 2), 0);
  const h = round(clamp(height, SMALLEST, scene.height * 2), 0);
  if (w !== old.width) text = setValue(text, [...t.path, 'width'], w);
  if (h !== old.height) text = setValue(text, [...t.path, 'height'], h);
  const hit = t.entry.hit;
  if (t.kind === 'target' && hit) {
    const [sx, sy] = [w / old.width, h / old.height];
    const x = (v: number): number => round(t.entry.x + (v - t.entry.x) * sx, 0);
    const y = (v: number): number => round(t.entry.y + (v - t.entry.y) * sy, 0);
    if (hit.type === 'circle') text = setHit(text, t, { ...hit, x: x(hit.x), y: y(hit.y), radius: round(hit.radius * Math.max(sx, sy), 0) });
    else if (hit.type === 'rect') text = setHit(text, t, { ...hit, x: x(hit.x), y: y(hit.y), width: round(hit.width * sx, 0), height: round(hit.height * sy, 0) });
    else text = setHit(text, t, { ...hit, points: hit.points.map((v, i) => (i % 2 === 0 ? x(v) : y(v))) });
  }
  const now = again(text, t.key);
  return moveThing(text, now, allowedPlace(parseScene(text), now, now.entry));
}

/** Gives a thing the shape of a new picture: as large as fits where it was, with its lower edge in the same place, so it still stands. */
export function fitPicture(text: string, t: Thing, width: number, height: number): string {
  const old = sizeOf(t);
  const k = Math.min(old.width / width, old.height / height);
  if (Math.abs((width / height) / (old.width / old.height) - 1) < 0.01) return text;
  text = resize(text, t, width * k, height * k);
  const now = again(text, t.key);
  const lower = t.entry.y - old.height / 2;
  return moveThing(text, now, allowedPlace(parseScene(text), now, { x: t.entry.x, y: lower + sizeOf(now).height / 2 }));
}

/** A touch area of another kind over the same place. */
export function hitOfKind(t: Thing, kind: Hit['type']): Hit {
  const { x, y } = t.entry;
  const { width, height } = sizeOf(t);
  const [w, h] = [round(width * HIT_PART, 0), round(height * HIT_PART, 0)];
  if (kind === 'circle') return { type: 'circle', x, y, radius: round(Math.max(w, h) / 2, 0) };
  if (kind === 'rect') return { type: 'rect', x, y, width: w, height: h };
  // Six corners around the picture, to be dragged to its outline.
  const points = [0, 1, 2, 3, 4, 5].flatMap((i) => [round(x + (w / 2) * Math.cos((i * Math.PI) / 3), 0), round(y + (h / 2) * Math.sin((i * Math.PI) / 3), 0)]);
  return { type: 'polygon', points };
}

/** A dot that can be dragged: a point of the path, the corner of the picture, or a part of the touch area. */
export interface Handle extends Point { name: string; kind: 'path' | 'size' | 'hit'; label: string }

export function handlesOf(scene: Scene, t: Thing): Handle[] {
  const out: Handle[] = (t.entry.move?.points ?? []).map((p, i) => ({ x: p.x, y: p.y, z: p.z, name: `path-${i}`, kind: 'path', label: String(i + 1) }));
  if (is3d(scene)) return out;
  const { width, height } = sizeOf(t);
  const angle = ((t.owner.rotation ?? 0) * Math.PI) / 180;
  const corner = { x: (width / 2) * Math.cos(angle) - (height / 2) * Math.sin(angle), y: (width / 2) * Math.sin(angle) + (height / 2) * Math.cos(angle) };
  out.push({ x: t.entry.x + corner.x, y: t.entry.y + corner.y, name: 'size', kind: 'size', label: '' });
  const hit = t.kind === 'target' ? t.entry.hit : undefined;
  if (hit?.type === 'circle') out.push({ x: hit.x, y: hit.y - hit.radius, name: 'hit-size', kind: 'hit', label: '' });
  if (hit?.type === 'rect') out.push({ x: hit.x - hit.width / 2, y: hit.y - hit.height / 2, name: 'hit-size', kind: 'hit', label: '' });
  if (hit?.type === 'polygon') for (let i = 0; i < hit.points.length; i += 2) out.push({ x: hit.points[i], y: hit.points[i + 1], name: `hit-${i}`, kind: 'hit', label: '' });
  return out;
}

/** Drags a dot. {@code free} lets the width and the height of a picture change by themselves. */
export function moveHandle(text: string, t: Thing, name: string, to: Point, free: boolean): string {
  const scene = parseScene(text);
  const [kind, part] = name.split('-');
  if (kind === 'path') return movePoint(text, scene, t, Number(part), to);
  if (name === 'size') {
    const { width, height } = sizeOf(t);
    const angle = (-(t.owner.rotation ?? 0) * Math.PI) / 180;
    const [dx, dy] = [to.x - t.entry.x, to.y - t.entry.y];
    const w = Math.abs(dx * Math.cos(angle) - dy * Math.sin(angle)) * 2;
    const h = Math.abs(dx * Math.sin(angle) + dy * Math.cos(angle)) * 2;
    if (free) return resize(text, t, w, h);
    const k = Math.max(w / width, h / height, SMALLEST / Math.min(width, height));
    return resize(text, t, width * k, height * k);
  }
  const hit = t.entry.hit!;
  const x = round(clamp(to.x, 0, scene.width), 0);
  const y = round(clamp(to.y, 0, scene.height), 0);
  if (hit.type === 'circle') return setHit(text, t, { ...hit, radius: Math.max(SMALLEST / 2, round(Math.hypot(to.x - hit.x, to.y - hit.y), 0)) });
  if (hit.type === 'rect') return setHit(text, t, { ...hit, width: Math.max(SMALLEST, round(Math.abs(to.x - hit.x) * 2, 0)), height: Math.max(SMALLEST, round(Math.abs(to.y - hit.y) * 2, 0)) });
  return setHit(text, t, { ...hit, points: hit.points.map((v, i) => (i === Number(part) ? x : i === Number(part) + 1 ? y : v)) });
}

/** Adds a corner in the longest side of a polygon, or takes the last one out. */
export function changeCorners(text: string, t: Thing, more: boolean): string {
  const hit = t.entry.hit;
  if (hit?.type !== 'polygon') return text;
  const p = [...hit.points];
  if (!more) return p.length > 6 ? setHit(text, t, { type: 'polygon', points: p.slice(0, -2) }) : text;
  let [best, length] = [0, -1];
  for (let i = 0; i < p.length; i += 2) {
    const n = (i + 2) % p.length;
    const side = Math.hypot(p[n] - p[i], p[n + 1] - p[i + 1]);
    if (side > length) [best, length] = [i, side];
  }
  const n = (best + 2) % p.length;
  p.splice(best + 2, 0, round((p[best] + p[n]) / 2, 0), round((p[best + 1] + p[n + 1]) / 2, 0));
  return setHit(text, t, { type: 'polygon', points: p });
}

/** The name of a file of an object, as the scenes of the game have it. The tests ask for these names for the sheets. */
export type Slot = 'image' | 'icon' | 'sound' | 'sheet' | 'found_sheet' | 'model';
export function fileName(id: string, target: boolean, slot: Slot): string {
  const base = target ? `obj_${id}` : id;
  return { image: `${base}.png`, model: `${base}.glb`, icon: `icon_${id}.png`, sound: `sfx_obj_${id}.mp3`, sheet: `${base}_sheet.png`, found_sheet: `${base}_found_sheet.png` }[slot];
}

/** Turns a name into an id: "Gấu bông" becomes "gau_bong". */
export const idFrom = (name: string): string =>
  name.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

export const ID = /^[A-Za-z0-9_-]+$/;

/** The id from the name of a file: "Gấu bông.png" becomes "gau_bong". */
export const idFromFile = (name: string): string => idFrom(name.replace(/\.[^.]*$/, ''));

/**
 * An id that is not taken yet: the wanted one, or it with a number after it. Without a wanted id the fallback gets a number,
 * so the first new object is "vat_1".
 */
export function freeId(wanted: string, taken: ReadonlySet<string>, fallback: string): string {
  if (wanted && !taken.has(wanted)) return wanted;
  const base = wanted || fallback;
  for (let n = wanted ? 2 : 1; ; n++) if (!taken.has(`${base}_${n}`)) return `${base}_${n}`;
}

/** How many places are tried for a thing; the one farthest from the others wins. */
const TRIES = 40;

/**
 * Moves a thing to a place chosen by chance, where it is whole inside the scene (2D) or stands on the floor of the room (3D).
 * Of a few places it takes the one that is farthest from the things of its kind, so that new things do not lie on each other.
 */
export function randomPlace(text: string, key: string, random: () => number = Math.random): string {
  const scene = parseScene(text);
  const things = thingsOf(scene);
  const t = things.find((o) => o.key === key)!;
  const solid = is3d(scene);
  const low = allowedPlace(scene, t, { x: -Infinity, y: -Infinity, z: -Infinity });
  const high = allowedPlace(scene, t, { x: Infinity, y: Infinity, z: Infinity });
  const others = things.filter((o) => o.key !== key && (o.kind === 'piece') === (t.kind === 'piece'));
  // A model stands around its middle, so one at the very edge of the room would go into the wall.
  const inner = solid ? 0.8 : 1;
  const between = (a: number, b: number): number => (a + (b - a) * random()) * inner;
  let best: Point | null = null;
  let room = -1;
  for (let i = 0; i < TRIES; i++) {
    const p: Point = solid ? { x: between(low.x, high.x), y: 0, z: between(low.z!, high.z!) } : { x: between(low.x, high.x), y: between(low.y, high.y) };
    const near = Math.min(Infinity, ...others.map((o) => Math.hypot(o.entry.x - p.x, solid ? o.entry.z! - p.z! : o.entry.y - p.y)));
    if (near > room) [best, room] = [p, near];
    if (others.length === 0) break;
  }
  return moveThing(text, t, allowedPlace(scene, t, best!));
}

/** Puts a new object or piece into the middle of the scene. {@code shape} is the width of its picture divided by the height. */
export function addThing(text: string, id: string, target: boolean, shape: number): string {
  const scene = parseScene(text);
  const list = target ? scene.targets : (scene.pieces ?? []);
  if (!target && !scene.pieces) text = setValue(text, ['pieces'], []);
  const placeholder = { color: target ? '#d4a017' : '#8a6a4f' };
  let entry: Entry & { id: string };
  if (is3d(scene)) entry = { id, name_key: target ? `obj_${id}` : undefined, model: fileName(id, target, 'model'), x: 0, y: 0, z: 0, placeholder };
  else {
    const side = target ? NEW_SIZE : NEW_SIZE * 2;
    const width = round(shape >= 1 ? side : side * shape, 0);
    const height = round(shape >= 1 ? side / shape : side, 0);
    const [x, y] = [round(scene.width / 2, 0), round(scene.height / 2, 0)];
    entry = {
      id, name_key: target ? `obj_${id}` : undefined, image: fileName(id, target, 'image'), x, y, width, height, layer: target ? 10 : 30,
      hit: target ? { type: 'circle', x, y, radius: round((side * HIT_PART) / 2, 0) } : undefined, placeholder: { shape: 'rounded', ...placeholder },
    };
  }
  return setValue(text, [target ? 'targets' : 'pieces', list.length], entry);
}

/** The text of scene.json of a scene without objects. */
export function newScene(id: string, solid: boolean, width: number, height: number): string {
  const kind = solid
    ? `"type": "3d",\n  "hints_per_scene": 3,\n  "max_zoom_factor": 4.0,\n  "room": { "width": ${width}, "depth": ${height}, "wall_height": 2.5 },\n  "background": { "floor": "floor.png", "walls": "walls.png" },`
    : `"width": ${width},\n  "height": ${height},\n  "hints_per_scene": 3,\n  "max_zoom_factor": 3.0,\n  "background": { "image": "background.png" },`;
  return `{\n  "schema_version": 1,\n  "id": "${id}",\n  ${kind}\n  "pieces": [\n  ],\n  "targets": [\n  ]\n}\n`;
}
