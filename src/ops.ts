import { attach, attachToScene, type SceneSlot } from './attach';
import { addThing, hitOfKind, ID, newScene, resize, setHit, type Slot } from './edit';
import { THUMBNAIL } from './files';
import { setValue } from './json';
import { OPS, wrong } from './ops-schema';
import { allowedPlace, allowedPoint, duplicate, is3d, moveThing, orderOf, parseScene, remove, setOrder, sizeOf, thingsOf, type Hit, type Move, type NewFiles, type Point, type Scene, type Thing } from './scene';

type Fields = Record<string, unknown>;
type Texts = Record<string, string>;

/** The open scene, as the commands change it. The page gives one; the tests give a small one without pictures. */
export interface Bench {
  id: string;
  /** True as long as no scene is open, so that new_scene can make it. */
  empty: boolean;
  text(): string;
  texts(): Texts;
  languages: string[];
  change(text: string, texts?: Texts): Promise<void>;
  put(path: string, blob: Blob, text: string, object: string | null): Promise<void>;
  /** The files that came with the commands, by the path that the command gives. */
  file(path: string): Blob;
  sizeOf(path: string): { width: number; height: number } | undefined;
  makeIcon(id: string): Promise<void>;
  heightBelow(t: Thing): number;
  start(text: string, texts: Texts): Promise<void>;
  /** Remembers whose files a duplicated piece uses. */
  made(id: string, from: Thing, files: NewFiles): void;
  thumbnail(): Promise<void>;
}

export interface Done { op: string; id?: string; now?: object; note?: string }

/** The middle and the size of a box in thousandths of the picture of the whole scene. In 3D the picture is the room from above. */
export function fromBox(scene: Scene, box: number[]): { x: number; y: number; width: number; height: number } {
  const [top, left, bottom, right] = box.map((v) => v / 1000);
  if (bottom <= top || right <= left) throw new Error('box_2d must be [ymin, xmin, ymax, xmax] with ymin < ymax and xmin < xmax');
  const [mx, my, w, h] = [(left + right) / 2, (top + bottom) / 2, right - left, bottom - top];
  if (is3d(scene)) {
    const { width, depth } = scene.room!;
    return { x: (mx - 0.5) * width, y: (my - 0.5) * depth, width: w * width, height: h * depth };
  }
  return { x: mx * scene.width, y: (1 - my) * scene.height, width: w * scene.width, height: h * scene.height };
}

/** The box of a thing of a 2D scene, as fromBox reads it. */
export function toBox(scene: Scene, t: Thing): number[] {
  const { width, height } = sizeOf(t);
  const { x, y } = t.entry;
  return [1 - (y + height / 2) / scene.height, (x - width / 2) / scene.width, 1 - (y - height / 2) / scene.height, (x + width / 2) / scene.width].map((v) => Math.round(v * 1000));
}

/** Does all commands, one after the other. It throws at the first that cannot be done; the caller saves only when all went well. */
export async function runOps(b: Bench, ops: unknown): Promise<Done[]> {
  if (!Array.isArray(ops) || ops.length === 0) throw new Error('"ops" must be a list with at least one command');
  // First look at all of them, so a typing error in the last one shows before anything is done.
  ops.forEach((op: unknown, i) => {
    const name = (op as { op?: unknown } | null)?.op;
    const schema = typeof name === 'string' ? OPS[name] : undefined;
    if (!schema) throw new Error(`ops[${i}]: "op" must be one of ${Object.keys(OPS).join(', ')}`);
    const bad = wrong(op, schema, `ops[${i}]`);
    if (bad) throw new Error(bad);
    if (name === 'new_scene' && i > 0) throw new Error(`ops[${i}]: new_scene must be the first command`);
  });
  const done: Done[] = [];
  for (const [i, op] of (ops as (Fields & { op: string })[]).entries()) {
    try {
      done.push(await one(b, op));
    } catch (e) {
      throw new Error(`ops[${i}] (${op.op}${op.id ? ` ${op.id}` : ''}): ${(e as Error).message}`);
    }
  }
  if ((ops[0] as { op: string }).op === 'new_scene' && !ops.some((o: { op: string }) => o.op === 'thumbnail')) await b.thumbnail();
  return done;
}

const sceneOf = (b: Bench): Scene => parseScene(b.text());
function find(b: Bench, key: string): Thing {
  const things = thingsOf(sceneOf(b));
  const t = things.find((o) => o.key === key);
  if (!t) throw new Error(`there is no "${key}". There are: ${things.map((o) => o.key).slice(0, 60).join(', ')}`);
  return t;
}

async function one(b: Bench, op: Fields & { op: string }): Promise<Done> {
  if (op.op === 'new_scene') {
    if (!b.empty) throw new Error(`the scene ${b.id} is there already; leave new_scene out to change it`);
    if (!ID.test(b.id)) throw new Error('the id of the scene may have only letters without accents, digits, _ and -');
    const names = op.names as Record<string, string>;
    const solid = op.type === '3d';
    const room = (op.room ?? {}) as { width?: number; depth?: number };
    await b.start(newScene(b.id, solid, solid ? room.width ?? 5 : 2048, solid ? room.depth ?? 5 : 2048),
      Object.fromEntries(b.languages.map((code) => [code, setValue('{\n}\n', ['scene_name'], names[code] ?? names.en ?? names.vi ?? '')])));
    await changeScene(b, op);
    return { op: op.op, id: b.id };
  }
  if (b.empty) throw new Error(`there is no scene ${b.id}; begin with new_scene to make it`);
  if (op.op === 'scene') {
    await changeScene(b, op);
    return { op: op.op };
  }
  if (op.op === 'thumbnail') {
    await b.thumbnail();
    return { op: op.op, note: THUMBNAIL };
  }
  const id = op.id as string;
  if (op.op === 'remove') {
    const t = find(b, id);
    const next = remove(b.text(), thingsOf(sceneOf(b)), t);
    const key = t.kind === 'target' ? t.entry.name_key : undefined;
    const used = key !== undefined && parseScene(next).targets.some((o) => o.name_key === key);
    await b.change(next, key === undefined || used ? undefined : Object.fromEntries(Object.entries(b.texts()).map(([code, all]) => [code, setValue(all, [key], undefined)])));
    return { op: op.op, id };
  }
  if (op.op === 'copy') {
    const t = find(b, id);
    const scene = sceneOf(b);
    const made = duplicate(b.text(), scene, thingsOf(scene), t);
    if (made.made) b.made(made.id, t, made.made);
    await b.change(made.text);
    return await update(b, made.key, op, op.op);
  }
  if (op.op === 'add') {
    if (!ID.test(id)) throw new Error('an id may have only letters without accents, digits, _ and -');
    const scene = sceneOf(b);
    if (thingsOf(scene).some((o) => o.id === id)) throw new Error(`there is a thing with the id ${id} already`);
    const target = op.kind === 'target';
    const names = op.names as Record<string, string> | undefined;
    if (target && !b.languages.every((code) => names?.[code]?.trim())) throw new Error(`an object to find needs "names" with ${b.languages.join(' and ')}`);
    if (op.box_2d === undefined && (op.x === undefined || (is3d(scene) ? op.z : op.y) === undefined)) throw new Error(`say where it is: box_2d, or x and ${is3d(scene) ? 'z' : 'y'}`);
    await b.change(addThing(b.text(), id, target, 1));
    return await update(b, id, op, op.op);
  }
  return await update(b, id, op, op.op);
}

const FLAT = ['width', 'height', 'rotation', 'layer', 'in_front_of', 'behind', 'hit'];
const SOLID = ['z', 'drop', 'turn', 'scale', 'wall', 'clip'];

async function update(b: Bench, key: string, u: Fields, op: string): Promise<Done> {
  const solid = is3d(sceneOf(b));
  let t = find(b, key);
  const again = (): Thing => (t = find(b, key));
  const set = async (field: string, value: unknown): Promise<void> => {
    await b.change(setValue(b.text(), [...t.path, field], value));
    again();
  };
  for (const f of solid ? FLAT : SOLID) if (u[f] !== undefined) throw new Error(`"${f}" is only for ${solid ? '2D' : '3D'} scenes`);
  const refuse = (kind: Thing['kind'], fields: string[], why: string): void => {
    for (const f of fields) if (t.kind === kind && u[f] !== undefined) throw new Error(`"${f}" is not for ${why}`);
  };
  refuse('piece', ['names', 'hit', 'in_front_of', 'behind'], 'a piece');
  refuse('copy', ['names', 'hit', 'rotation', 'files'], `a copy; change ${t.id} instead`);
  if (u.box_2d !== undefined && (u.x !== undefined || (solid ? u.z : u.y) !== undefined)) throw new Error('give box_2d or the numbers of the place, not both');

  if (u.names) {
    const names = u.names as Record<string, string>;
    const texts = { ...b.texts() };
    for (const [code, name] of Object.entries(names)) if (texts[code] !== undefined) texts[code] = setValue(texts[code], [t.owner.name_key!], name.trim());
    await b.change(b.text(), texts);
  }

  const files = (u.files ?? {}) as Partial<Record<Slot, string>>;
  for (const slot of ['image', 'model', 'sheet', 'found_sheet', 'icon', 'sound'] as const) {
    const from = files[slot];
    if (from === undefined) continue;
    if (solid ? ['image', 'sheet', 'found_sheet'].includes(slot) : slot === 'model') throw new Error(`files.${slot} is only for ${solid ? '2D' : '3D'} scenes`);
    if (t.kind === 'piece' && ['found_sheet', 'icon', 'sound'].includes(slot)) throw new Error(`files.${slot} is not for a piece`);
    const a = await attach(b.text(), t, slot, b.file(from), b.sizeOf(`objects/${t.id}/${t.entry.image}`)).catch(() => {
      throw new Error(`cannot read the file ${from}`);
    });
    await b.put(a.path, a.blob, a.text, t.id);
    again();
  }
  if (t.kind === 'target' && (files.image ?? files.model) && !files.icon) {
    await b.makeIcon(t.id);
    again();
  }

  const box = u.box_2d ? fromBox(sceneOf(b), u.box_2d as number[]) : null;
  if (!solid) {
    const size = sizeOf(t);
    let [w, h] = [u.width as number | undefined, u.height as number | undefined];
    if (box && w === undefined && h === undefined) w = size.width * Math.min(box.width / size.width, box.height / size.height);
    if (w !== undefined || h !== undefined) {
      await b.change(resize(b.text(), t, w ?? (size.width * h!) / size.height, h ?? (size.height * w!) / size.width));
      again();
    }
  }
  if (u.rotation !== undefined) await set('rotation', u.rotation);
  if (u.turn !== undefined) await set('turn', u.turn);
  if (u.scale !== undefined) await set('scale', u.scale);
  if (u.wall !== undefined) await set('wall', u.wall === 'none' ? undefined : u.wall);
  if (u.clip !== undefined) await set('animation', u.clip === '' ? undefined : { ...t.entry.animation, clip: u.clip });

  const notes: string[] = [];
  const near = (a: number | undefined, c: number | undefined): boolean => Math.abs((a ?? 0) - (c ?? 0)) < (solid ? 0.002 : 1);
  if (box || u.x !== undefined || u.y !== undefined || u.z !== undefined || u.drop) {
    const scene = sceneOf(b);
    const falls = u.drop === true;
    const want: Point = solid
      ? { x: box?.x ?? (u.x as number | undefined) ?? t.entry.x, y: (u.y as number | undefined) ?? (falls ? scene.room!.wall_height : t.entry.y), z: box?.y ?? (u.z as number | undefined) ?? t.entry.z }
      : { x: box?.x ?? (u.x as number | undefined) ?? t.entry.x, y: box?.y ?? (u.y as number | undefined) ?? t.entry.y };
    const to = allowedPlace(scene, t, want);
    if (!near(to.x, want.x) || !near(to.y, want.y) || !near(to.z, want.z)) notes.push('the place was outside the scene and was brought back to the edge');
    await b.change(moveThing(b.text(), t, to));
    again();
    if (falls) {
      await b.change(moveThing(b.text(), t, allowedPlace(scene, t, { ...to, y: b.heightBelow(t) })));
      again();
    }
  }
  if (u.hit) {
    const { type, ...own } = u.hit as Fields & { type: Hit['type'] };
    const auto = hitOfKind(t, type);
    const fields = { circle: ['x', 'y', 'radius'], rect: ['x', 'y', 'width', 'height'], polygon: ['points'] }[type];
    for (const f of Object.keys(own)) if (!fields.includes(f)) throw new Error(`hit.${f} is not for a ${type}; it has ${fields.join(', ')}`);
    if ((own.points as number[] | undefined)?.length! % 2 === 1) throw new Error('hit.points must have an even number of entries: x, y, x, y, ...');
    await b.change(setHit(b.text(), t, { ...auto, ...own } as Hit));
    again();
  }
  if (u.in_front_of !== undefined || u.behind !== undefined || u.layer !== undefined) {
    const old = orderOf(t);
    const order = { layer: (u.layer as number | undefined) ?? old.layer, front: (u.in_front_of as string[] | undefined) ?? old.front, behind: (u.behind as string[] | undefined) ?? old.behind };
    const pieces = (sceneOf(b).pieces ?? []).map((p) => p.id!);
    for (const p of [...order.front, ...order.behind]) if (!pieces.includes(p)) throw new Error(`there is no piece "${p}". Pieces: ${pieces.join(', ') || 'none'}`);
    await b.change(setOrder(b.text(), t, order));
    again();
  }
  if (u.move === null) await set('move', undefined);
  else if (u.move) {
    const move = u.move as Move;
    const allowed = move.points.map((p) => {
      if (solid && p.z === undefined) throw new Error('every point of move needs z in a 3D scene');
      const { x, y, z, ...rest } = p;
      if (!solid && (z !== undefined || Object.keys(rest).length > 0)) throw new Error('a point of move has only x and y in a 2D scene');
      const at = allowedPoint(sceneOf(b), t, p);
      if (!near(at.x, x) || !near(at.y, y) || !near(at.z, z)) notes.push('a point of move was outside the scene and was brought back to the edge');
      return { ...at, ...rest };
    });
    if (!solid && (move.clip !== undefined || move.face_ahead !== undefined)) throw new Error('move.clip and move.face_ahead are only for 3D scenes');
    await set('move', { ...move, points: allowed });
  }

  const { x, y, z } = t.entry;
  const now = solid ? { x, y, z } : { x, y, ...sizeOf(t), box_2d: toBox(sceneOf(b), t) };
  return { op, id: key, now, ...(notes.length > 0 && { note: [...new Set(notes)].join('; ') }) };
}

async function changeScene(b: Bench, u: Fields): Promise<void> {
  const solid = is3d(sceneOf(b));
  for (const f of solid ? [] : ['room', 'camera']) if (u[f] !== undefined) throw new Error(`"${f}" is only for 3D scenes`);
  const files = (u.files ?? {}) as Partial<Record<SceneSlot, string>>;
  for (const [slot, from] of Object.entries(files) as [SceneSlot, string][]) {
    if (solid ? slot === 'background' : slot === 'floor' || slot === 'walls') throw new Error(`files.${slot} is only for ${solid ? '2D' : '3D'} scenes`);
    const a = await attachToScene(b.text(), slot, b.file(from)).catch(() => {
      throw new Error(`cannot read the file ${from}`);
    });
    await b.put(a.path, a.blob, a.text, null);
  }
  let text = b.text();
  for (const [from, to] of [['hints', 'hints_per_scene'], ['max_zoom', 'max_zoom_factor'], ['start_zoom', 'start_zoom'], ['start_at', 'start_at']]) if (u[from] !== undefined) text = setValue(text, [to], u[from]);
  for (const key of ['room', 'camera'] as const) {
    if (!u[key]) continue;
    if (!parseScene(text)[key]) text = setValue(text, [key], u[key]);
    else for (const [f, v] of Object.entries(u[key] as Fields)) text = setValue(text, [key, f], v);
  }
  let texts: Texts | undefined;
  if (u.names) {
    texts = { ...b.texts() };
    for (const [code, name] of Object.entries(u.names as Record<string, string>)) if (texts[code] !== undefined) texts[code] = setValue(texts[code], ['scene_name'], name.trim());
  }
  await b.change(text, texts);
}
