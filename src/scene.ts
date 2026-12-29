import { setValue, type Path } from './json';

export interface Point { x: number; y: number; z?: number }
export type Hit =
  | { type: 'circle'; x: number; y: number; radius: number }
  | { type: 'rect'; x: number; y: number; width: number; height: number }
  /** The corners as one line of numbers: x, y, x, y, ... */
  | { type: 'polygon'; points: number[] };

/** A point of a path. The last three fields are for 3D scenes: what a figure does while it rests there. */
export interface Stop extends Point { pause_seconds?: number; turn?: number; clip?: string }
/** The path of a thing. It starts at the place of the thing itself, which is not one of the points. */
export interface Move {
  points: Stop[]; speed?: number; mode?: 'ping_pong' | 'loop'; pause_seconds?: number; start_seconds?: number;
  flip?: boolean; face_ahead?: boolean; clip?: string;
}

/** The fields that a piece, a target and a copy have in scene.json, as far as the tool uses them. */
export interface Entry extends Point {
  id?: string; name_key?: string; image?: string; model?: string;
  width?: number; height?: number; rotation?: number; layer?: number;
  turn?: number; scale?: number; hit?: Hit; copies?: Entry[];
  in_front_of?: string | string[]; behind?: string | string[];
  icon?: string; sound?: string; wall?: string;
  sheet?: Sheet; found_sheet?: Sheet;
  move?: Move;
  animation?: { clip?: string };
  water?: { shore?: string };
  placeholder?: { shape?: string; color?: string };
}
export interface Sheet { image: string; columns: number; rows: number; frames?: number; frames_per_second?: number; mode?: 'loop' | 'ping_pong'; start_seconds?: number }
export interface Scene {
  id: string; type?: string; width: number; height: number;
  hints_per_scene?: number; max_zoom_factor?: number; start_zoom?: number; start_at?: Point;
  room?: { width: number; depth: number; wall_height: number };
  camera?: { turn?: number; tilt?: number; min_tilt?: number; max_tilt?: number; distance?: number; look_height?: number; field_of_view?: number };
  audio?: { music?: string; ambience?: string };
  background: { image?: string; floor?: string; walls?: string };
  pieces?: Entry[]; targets: Entry[];
}

/** One thing in the scene: a piece, a target, or one copy of a target. */
export interface Thing {
  /** Unique in the scene. A copy has the id of its target and its number. */
  key: string;
  /** The id of the piece or the target; its files lie in objects/<id>/. */
  id: string;
  kind: 'piece' | 'target' | 'copy';
  /** Where the entry stands in scene.json. */
  path: Path;
  entry: Entry;
  /** The entry of the target for a copy, otherwise the entry itself. */
  owner: Entry;
}

export const is3d = (s: Scene): boolean => s.type?.toLowerCase() === '3d';
export const parseScene = (text: string): Scene => JSON.parse(text) as Scene;

/** Lists everything in the scene in the order of scene.json. */
export function thingsOf(scene: Scene): Thing[] {
  const all: Thing[] = [];
  (scene.pieces ?? []).forEach((e, i) => all.push({ key: e.id!, id: e.id!, kind: 'piece', path: ['pieces', i], entry: e, owner: e }));
  scene.targets.forEach((e, i) => {
    all.push({ key: e.id!, id: e.id!, kind: 'target', path: ['targets', i], entry: e, owner: e });
    e.copies?.forEach((c, n) => all.push({ key: `${e.id}#${n + 1}`, id: e.id!, kind: 'copy', path: ['targets', i, 'copies', n], entry: c, owner: e }));
  });
  return all;
}

/** The size of a thing of a 2D scene; a copy without a size has the one of its target. */
export function sizeOf(t: Thing): { width: number; height: number } {
  return { width: t.entry.width ?? t.owner.width!, height: t.entry.height ?? t.owner.height! };
}

/** The touch area of a thing of a 2D scene. That of a copy is that of its target, moved and scaled as the game does it. */
export function hitOf(t: Thing): Hit | null {
  const hit = t.owner.hit;
  if (!hit || t.kind === 'piece') return null;
  if (t.kind === 'target') return hit;
  const size = sizeOf(t);
  const sx = size.width / t.owner.width!;
  const sy = size.height / t.owner.height!;
  const place = (p: Point): Point => ({ x: t.entry.x + (p.x - t.owner.x) * sx, y: t.entry.y + (p.y - t.owner.y) * sy });
  if (hit.type === 'polygon') return { type: 'polygon', points: hit.points.map((v, i) => (i % 2 === 0 ? t.entry.x + (v - t.owner.x) * sx : t.entry.y + (v - t.owner.y) * sy)) };
  if (hit.type === 'circle') return { type: 'circle', ...place(hit), radius: hit.radius * Math.max(sx, sy) };
  return { type: 'rect', ...place(hit), width: hit.width * sx, height: hit.height * sy };
}

/** left, bottom, right, top of a touch area. */
export function boundsOf(h: Hit): [number, number, number, number] {
  if (h.type === 'circle') return [h.x - h.radius, h.y - h.radius, h.x + h.radius, h.y + h.radius];
  if (h.type === 'rect') return [h.x - h.width / 2, h.y - h.height / 2, h.x + h.width / 2, h.y + h.height / 2];
  const xs = h.points.filter((_, i) => i % 2 === 0);
  const ys = h.points.filter((_, i) => i % 2 === 1);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export const clamp = (v: number, low: number, high: number): number => (low > high ? (low + high) / 2 : Math.min(high, Math.max(low, v)));
/** Whole units in 2D, millimetres in 3D: as fine as the files that are written by hand. */
export const round = (v: number, digits: number): number => Number(v.toFixed(digits)) || 0;

/**
 * Brings a wanted place to one the game accepts: inside the room in 3D, and in 2D with the picture and the touch area of an
 * object inside the scene. A piece may hang over the edge of a 2D scene, so only its middle stays inside.
 */
export function allowedPlace(scene: Scene, t: Thing, to: Point): Point {
  if (is3d(scene)) {
    const r = scene.room!;
    return {
      x: round(clamp(to.x, -r.width / 2, r.width / 2), 3),
      y: round(clamp(to.y, 0, r.wall_height), 3),
      z: round(clamp(to.z!, -r.depth / 2, r.depth / 2), 3),
    };
  }
  let [left, bottom, right, top] = [0, 0, 0, 0];
  if (t.kind !== 'piece') {
    const { width, height } = sizeOf(t);
    const hit = hitOf(t);
    const h = hit ? boundsOf(hit) : [t.entry.x, t.entry.y, t.entry.x, t.entry.y];
    left = Math.max(width / 2, t.entry.x - h[0]);
    bottom = Math.max(height / 2, t.entry.y - h[1]);
    right = Math.max(width / 2, h[2] - t.entry.x);
    top = Math.max(height / 2, h[3] - t.entry.y);
  }
  return { x: round(clamp(to.x, left, scene.width - right), 0), y: round(clamp(to.y, bottom, scene.height - top), 0) };
}

/**
 * Moves a thing in the text of scene.json. Its touch area and the points of its path go with it, because they are places in the
 * scene too. Only the numbers that change are replaced: every other character of the file stays.
 */
export function moveThing(text: string, t: Thing, to: Point): string {
  const axes = (to.z === undefined ? ['x', 'y'] : ['x', 'y', 'z']) as ('x' | 'y' | 'z')[];
  const shift = (path: Path, at: Point): void => {
    for (const axis of axes) {
      const change = to[axis]! - t.entry[axis]!;
      if (change !== 0) text = setValue(text, [...path, axis], round(at[axis]! + change, 3));
    }
  };
  shift(t.path, t.entry);
  const hit = t.entry.hit;
  if (hit && t.kind === 'target' && to.z === undefined) {
    if (hit.type === 'polygon') {
      hit.points.forEach((v, i) => {
        const change = i % 2 === 0 ? to.x - t.entry.x : to.y - t.entry.y;
        if (change !== 0) text = setValue(text, [...t.path, 'hit', 'points', i], round(v + change, 3));
      });
    } else shift([...t.path, 'hit'], hit);
  }
  t.entry.move?.points.forEach((p, i) => shift([...t.path, 'move', 'points', i], p));
  return text;
}

/** Brings a point of a path to a place the game accepts: the picture and the touch area never leave a 2D scene, a model never the room. */
export function allowedPoint(scene: Scene, t: Thing, to: Point): Point {
  if (is3d(scene)) return allowedPlace(scene, t, to);
  const { width, height } = sizeOf(t);
  const hit = hitOf(t);
  const h = hit ? boundsOf(hit) : [t.entry.x, t.entry.y, t.entry.x, t.entry.y];
  let left = Math.max(width / 2, t.entry.x - h[0]);
  let right = Math.max(width / 2, h[2] - t.entry.x);
  if (t.entry.move?.flip) left = right = Math.max(left, right); // the touch area is mirrored with the picture
  const bottom = Math.max(height / 2, t.entry.y - h[1]);
  const top = Math.max(height / 2, h[3] - t.entry.y);
  // A thing that already hangs over the edge may stay as far out as it is.
  const x = clamp(to.x, Math.min(left, t.entry.x), Math.max(scene.width - right, t.entry.x));
  const y = clamp(to.y, Math.min(bottom, t.entry.y), Math.max(scene.height - top, t.entry.y));
  return { x: round(x, 0), y: round(y, 0) };
}

/** Moves one point of a path. */
export function movePoint(text: string, scene: Scene, t: Thing, index: number, to: Point): string {
  const at = allowedPoint(scene, t, to);
  for (const axis of ['x', 'y', 'z'] as const) {
    if (at[axis] !== undefined && at[axis] !== t.entry.move!.points[index][axis]) text = setValue(text, [...t.path, 'move', 'points', index, axis], at[axis]);
  }
  return text;
}

/** Adds a point after the last one, or makes the thing move when it has no path yet. The new point is a little beside the last place. */
export function addPoint(text: string, scene: Scene, t: Thing): string {
  const points = t.entry.move?.points ?? [];
  const last = points.at(-1) ?? t.entry;
  const step = is3d(scene) ? 0.4 : 120;
  const place = (dx: number, dy: number): Point =>
    allowedPoint(scene, t, is3d(scene) ? { x: last.x + dx, y: last.y, z: last.z! + dy } : { x: last.x + dx, y: last.y + dy });
  // The first side where it is not on a place that is there already: the game leaves out a point on the last place or on the start.
  const free = (p: Point): boolean => [t.entry, ...points].every((o) => Math.hypot(p.x - o.x, p.y - o.y, (p.z ?? 0) - (o.z ?? 0)) >= step / 2);
  const sides = [place(step, 0), place(-step, 0), place(0, step), place(0, -step)];
  const at = sides.find(free) ?? sides[0];
  return t.entry.move ? setValue(text, [...t.path, 'move', 'points', points.length], at) : setValue(text, [...t.path, 'move'], { points: [at] });
}

/** Takes a point out; without points a thing does not move. */
export function removePoint(text: string, t: Thing, index: number): string {
  return setValue(text, t.entry.move!.points.length > 1 ? [...t.path, 'move', 'points', index] : [...t.path, 'move'], undefined);
}

/** What decides the drawing order of a thing of a 2D scene. */
export interface Order { layer: number; front: string[]; behind: string[] }
const ids = (v: string | string[] | null | undefined): string[] => (v == null ? [] : typeof v === 'string' ? [v] : v);

/** Tells whether a copy takes its order from its target: it does as long as it has none of the three fields. */
export const inheritsOrder = (t: Thing): boolean => t.kind === 'copy' && t.entry.layer == null && t.entry.in_front_of == null && t.entry.behind == null;

export function orderOf(t: Thing): Order {
  const from = inheritsOrder(t) ? t.owner : t.entry;
  return { layer: t.entry.layer ?? t.owner.layer ?? 0, front: ids(from.in_front_of), behind: ids(from.behind) };
}

/** Writes the order of a thing. A copy that names no piece gets its own layer, otherwise it would take the wishes of its target again. */
export function setOrder(text: string, t: Thing, order: Order): string {
  const list = (v: string[]): string | string[] | undefined => (v.length > 1 ? v : v[0]);
  text = setValue(text, [...t.path, 'in_front_of'], list(order.front));
  text = setValue(text, [...t.path, 'behind'], list(order.behind));
  const alone = t.kind === 'copy' && order.front.length + order.behind.length === 0;
  return alone || order.layer !== orderOf(t).layer ? setValue(text, [...t.path, 'layer'], order.layer) : text;
}

/** A copy takes the order of its target again. */
export function inheritOrder(text: string, t: Thing): string {
  for (const key of ['in_front_of', 'behind', 'layer']) text = setValue(text, [...t.path, key], undefined);
  return text;
}

/** The order the pieces have among themselves, which only their layers decide. */
const sortedPieces = (things: Thing[]): Thing[] => things.filter((t) => t.kind === 'piece').sort((a, b) => orderOf(a).layer - orderOf(b).layer);

/** Tells why the game cannot do what a thing asks for, or null. */
export function orderProblem(things: Thing[], t: Thing): string | null {
  const rank = new Map(sortedPieces(things).map((p, i) => [p.id, i]));
  const { front, behind } = orderOf(t);
  const missing = [...front, ...behind].find((id) => !rank.has(id));
  if (missing) return `Không có trang trí tên ${missing}`;
  const highest = front.length > 0 ? front.reduce((a, b) => (rank.get(a)! > rank.get(b)! ? a : b)) : null;
  const lowest = behind.length > 0 ? behind.reduce((a, b) => (rank.get(a)! < rank.get(b)! ? a : b)) : null;
  if (highest === null || lowest === null || rank.get(highest)! < rank.get(lowest)!) return null;
  return `Không thể vừa trước ${highest} vừa sau ${lowest}, vì ${lowest} đang nằm dưới ${highest}. Game sẽ bỏ qua cả hai và dùng lớp.`;
}

/** What is drawn over what in a 2D scene, first the lowest. The same rules as DrawOrder.java of the game. */
export function drawOrder(things: Thing[]): Thing[] {
  const byLayer = (a: Thing, b: Thing): number => orderOf(a).layer - orderOf(b).layer;
  const pieces = sortedPieces(things);
  const rank = new Map(pieces.map((p, i) => [p.id, i]));
  const line = things.filter((t) => t.kind === 'piece');
  const above = new Map<string, Thing[]>();
  const below = new Map<string, Thing[]>();
  const put = (map: Map<string, Thing[]>, piece: Thing, t: Thing): void => void map.set(piece.id, [...(map.get(piece.id) ?? []), t]);
  for (const t of things.filter((o) => o.kind !== 'piece')) {
    const { front, behind } = orderOf(t);
    if (front.length + behind.length === 0 || orderProblem(things, t)) line.push(t);
    else if (front.length > 0) put(above, pieces[Math.max(...front.map((id) => rank.get(id)!))], t);
    else put(below, pieces[Math.min(...behind.map((id) => rank.get(id)!))], t);
  }
  return line.sort(byLayer).flatMap((t) =>
    t.kind === 'piece' ? [...(below.get(t.id) ?? []).sort(byLayer), t, ...(above.get(t.id) ?? []).sort(byLayer)] : [t]);
}

/** The width of a thing of a 2D scene with its touch area. */
function widthOf(t: Thing): number {
  const hit = hitOf(t);
  const h = hit ? boundsOf(hit) : [0, 0, 0, 0];
  return Math.max(sizeOf(t).width, h[2] - h[0]);
}

/** The files of a new piece that is made from another one: old name to new name. */
export interface NewFiles { from: string; files: Record<string, string> }
export interface Duplicate { text: string; key: string; id: string; made: NewFiles | null }

/**
 * Puts the same thing into the scene once more, a little beside the first. Another place of an object to find is an entry of its
 * {@code copies} and uses the same files. A piece cannot have copies, so it becomes a new piece with a new id and files of its own.
 */
export function duplicate(text: string, scene: Scene, things: Thing[], t: Thing): Duplicate {
  const step = is3d(scene) ? 0.2 : widthOf(t) + 10; // side by side: a test of the game fails when two places of an object overlap
  const beside = (dx: number): Point => allowedPlace(scene, t, { x: t.entry.x + dx, y: t.entry.y, ...(is3d(scene) && { z: t.entry.z }) });
  const right = beside(step);
  const to = right.x - t.entry.x >= step / 2 ? right : beside(-step);
  let entry: Entry;
  let path: Path;
  let made: NewFiles | null = null;
  let id = t.id;
  let key: string;
  if (t.kind === 'piece') {
    const base = t.id.replace(/_copy\d+$/, '');
    for (let n = 2; things.some((o) => o.id === id); n++) id = `${base}_copy${n}`;
    const files: Record<string, string> = {};
    const renamed = (name: string): string => (files[name] = name.includes(t.id) ? name.replace(t.id, id) : name);
    entry = { ...structuredClone(t.entry), id };
    if (entry.image) entry.image = renamed(entry.image);
    if (entry.model) entry.model = renamed(entry.model);
    if (entry.sheet) entry.sheet.image = renamed(entry.sheet.image);
    if (entry.water?.shore) entry.water.shore = renamed(entry.water.shore);
    made = { from: t.id, files };
    path = ['pieces', scene.pieces!.length];
    key = id;
  } else {
    // A copy takes the rest from its target; only what differs, and the path, which it never takes, is written.
    const { x, y, z, width, height, turn, scale, layer, in_front_of, behind, animation, move } = t.entry;
    entry = structuredClone(t.kind === 'copy' ? { x, y, z, width, height, turn, scale, layer, in_front_of, behind, animation, move } : { x, y, z, move });
    if (t.entry.wall) entry.wall = t.entry.wall;
    const number = t.owner.copies?.length ?? 0;
    path = t.owner.copies ? [...t.path.slice(0, 2), 'copies', number] : [...t.path.slice(0, 2), 'copies'];
    key = `${t.id}#${number + 1}`;
  }
  text = setValue(text, path, t.kind === 'piece' || t.owner.copies ? entry : [entry]);
  const added = thingsOf(parseScene(text)).find((o) => o.key === key)!;
  return { text: moveThing(text, added, to), key, id, made };
}

/** Takes a thing out of the scene. A target goes with all its copies; objects that name a piece forget it. */
export function remove(text: string, things: Thing[], t: Thing): string {
  if (t.kind === 'copy') return setValue(text, t.owner.copies!.length > 1 ? t.path : t.path.slice(0, -1), undefined);
  if (t.kind === 'piece') {
    for (const o of things) {
      if (o.kind === 'piece' || inheritsOrder(o)) continue;
      const { layer, front, behind } = orderOf(o);
      if (![...front, ...behind].includes(t.id)) continue;
      text = setOrder(text, o, { layer, front: front.filter((id) => id !== t.id), behind: behind.filter((id) => id !== t.id) });
    }
  }
  return setValue(text, t.path, undefined);
}
