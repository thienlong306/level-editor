/** The part of JSON Schema that the list of commands needs. */
export interface Schema {
  type?: string; description?: string; enum?: readonly (string | number)[]; const?: string; nullable?: boolean;
  properties?: Record<string, Schema>; required?: readonly string[]; additionalProperties?: false;
  items?: Schema; minItems?: number; maxItems?: number; minimum?: number; maximum?: number;
}

const num = (description: string, more: Schema = {}): Schema => ({ type: 'number', description, ...more });
const str = (description: string, more: Schema = {}): Schema => ({ type: 'string', description, ...more });
const obj = (description: string, properties: Record<string, Schema>, required: string[] = []): Schema => ({ type: 'object', description, properties, required, additionalProperties: false });
const list = (description: string, items: Schema, more: Schema = {}): Schema => ({ type: 'array', description, items, ...more });
const path = (what: string): Schema => str(`${what}. A path to a file on this computer, relative to the folder of the JSON file.`);

const names = obj('Names shown to the player. Give both languages.', { en: str('English'), vi: str('Vietnamese') });
const place = {
  box_2d: list('Place as a box [ymin, xmin, ymax, xmax] in thousandths (0 to 1000) of the picture that "look" writes, from its top left corner. 2D: the object is centered in it and made to fit. 3D: x and z of its middle, on the picture of "look --view map". Use this OR x and y.',
    { type: 'number' }, { minItems: 4, maxItems: 4 }),
  x: num('Middle of the object. 2D: scene units from the LEFT. 3D: metres, 0 is the middle of the room, right is positive.'),
  y: num('2D: scene units from the BOTTOM, up is positive. 3D: height in metres.'),
  z: num('3D only: metres, 0 is the middle of the room, the front is positive.'),
  drop: { type: 'boolean', description: '3D only: put it on the surface below (floor, table, roof). Goes with x and z, or box_2d; give y to say from which height it falls (default: from the top of the room).' } as Schema,
};
const point = obj('A place on the way.', {
  x: num('see x of the object'), y: num('see y of the object'), z: num('3D only'),
  pause_seconds: num('3D only: rest here', { minimum: 0, maximum: 60 }), turn: num('3D only: looks this way while it rests, degrees'), clip: str('3D only: clip of the model while it rests'),
}, ['x', 'y']);
const look = {
  names,
  width: num('2D: width in scene units. With only one of width and height the shape stays.', { minimum: 10 }), height: num('2D: height in scene units.', { minimum: 10 }),
  rotation: num('2D: degrees, counter-clockwise. Not for a copy.'), layer: num('2D: a larger number is drawn on top. Objects usually have 10, pieces 30.'),
  in_front_of: list('2D, not for a piece: ids of pieces that must never cover this object. [] clears it.', { type: 'string' }),
  behind: list('2D, not for a piece: ids of pieces that cover a part of this object. [] clears it. At least half must stay visible.', { type: 'string' }),
  hit: obj('2D, only for an object to find: the area that takes a tap. With only "type" it is put around the picture, which is right most of the time.', {
    type: str('shape', { enum: ['circle', 'rect', 'polygon'] }), x: num('middle'), y: num('middle'), radius: num('circle', { minimum: 5 }), width: num('rect', { minimum: 10 }), height: num('rect', { minimum: 10 }),
    points: list('polygon: x, y, x, y, ... in scene units', { type: 'number' }, { minItems: 6 }),
  }, ['type']),
  turn: num('3D: degrees around the upright axis, counter-clockwise from above'), scale: num('3D: size factor', { minimum: 0.01, maximum: 100 }),
  wall: str('3D: hangs on this wall and is hidden with it. "none" clears it.', { enum: ['none', 'north', 'south', 'east', 'west'] }),
  clip: str('3D: the clip of the model that plays while it stands. "" stops it. "show" lists the clips.'),
  move: { ...obj('Travels from its own place to the points. null stops it.', {
    points: list('Places after its own place.', point, { minItems: 1 }), speed: num('2D: scene units per second, 5 to 120, default 40. 3D: metres per second, 0.02 to 2, default 0.3.'),
    mode: str('ping_pong: there and back (default). loop: from the last point straight to the start.', { enum: ['ping_pong', 'loop'] }),
    pause_seconds: num('rest at every point, default 1', { minimum: 0, maximum: 60 }), start_seconds: num('how far into the round it is when the scene opens', { minimum: 0, maximum: 3600 }),
    flip: { type: 'boolean', description: '2D: mirror the picture while it goes left (it must face right). 3D: turn with the first leg.' },
    face_ahead: { type: 'boolean', description: '3D: always look the way it goes' }, clip: str('3D: clip while it travels'),
  }, ['points']), nullable: true } as Schema,
  files: obj('Files of the object. Pictures may be PNG, JPEG or WebP. The tool names and converts them, and makes the icon by itself when none is given.', {
    image: path('2D: the picture, with a see-through background'), model: path('3D: the .glb'), icon: path('128 x 128 picture for the list'), sound: path('.mp3 when it is found'),
    sheet: path('2D: sprite sheet; every frame as large as the picture'), found_sheet: path('2D: sprite sheet that plays once when it is found'),
  }),
};
const id = str('Id of the object: letters without accents, digits, _ and -. A copy is "<id>#<number>", for example "teacup#1".');
const sceneFields = {
  names, hints: num('number of hints, default 3', { minimum: 0, maximum: 99 }), max_zoom: num('how far the player can zoom in, default 3', { minimum: 1, maximum: 50 }),
  start_zoom: num('zoom when the scene opens, 1 is the whole scene', { minimum: 1, maximum: 50 }), start_at: obj('The place it looks at then.', { x: num('x'), y: num('y'), z: num('3D only') }, ['x', 'y']),
  room: obj('3D: size of the room in metres.', { width: num('left to right', { minimum: 0.1 }), depth: num('back to front', { minimum: 0.1 }), wall_height: num('height', { minimum: 0.1 }) }),
  camera: obj('3D: the view at the start and its limits.', {
    turn: num('degrees: 0 front, 90 right, 180 back'), tilt: num('degrees from above, 1 to 85'), min_tilt: num('1 to 85'), max_tilt: num('1 to 85'), distance: num('metres, 1 to 50'), look_height: num('metres'), field_of_view: num('degrees, 15 to 90'),
  }),
  files: obj('Files of the scene.', { background: path('2D: the background, best 2048 x 2048, no side larger'), floor: path('3D: floor picture, repeats every 2 metres'), walls: path('3D: wall picture, repeats every 2 metres'), music: path('.mp3 loop'), ambience: path('.mp3 loop') }),
};

/** Every command, by its name. */
export const OPS: Record<string, Schema> = {
  new_scene: obj('Makes a new scene. Must be the first command. It is put at the end of the list of the game.', { op: str('', { const: 'new_scene' }), type: str('', { enum: ['2d', '3d'] }), ...sceneFields }, ['op', 'type', 'names']),
  scene: obj('Changes the scene itself.', { op: str('', { const: 'scene' }), ...sceneFields }, ['op']),
  add: obj('Adds an object to find ("target") or a decoration ("piece").', { op: str('', { const: 'add' }), id, kind: str('', { enum: ['target', 'piece'] }), ...place, ...look }, ['op', 'id', 'kind']),
  update: obj('Changes an object, a piece or a copy. Only the fields that are given change.', { op: str('', { const: 'update' }), id, ...place, ...look }, ['op', 'id']),
  copy: obj('Puts the same thing into the scene once more. A target gets one more place to find (id "<id>#<n>"); a piece becomes a new piece "<id>_copy2".', { op: str('', { const: 'copy' }), id, ...place }, ['op', 'id']),
  remove: obj('Takes a thing out. A target goes with its copies.', { op: str('', { const: 'remove' }), id }, ['op', 'id']),
  thumbnail: obj('Takes the picture for the level select anew. A new scene gets one by itself.', { op: str('', { const: 'thumbnail' }) }, ['op']),
};

/** The schema of a whole file of commands. */
export const FILE_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  ...obj('A file of commands for the level editor.', { scene: str('Id of the scene, for example scene_03_garden'), ops: { type: 'array', description: 'The commands, in order. If one fails, none is saved.' } }, ['scene', 'ops']),
};

/** The same with every command in it, for programs that check JSON. */
export const fullSchema = (): object => ({ ...FILE_SCHEMA, properties: { ...FILE_SCHEMA.properties, ops: { ...FILE_SCHEMA.properties!.ops, items: { oneOf: Object.values(OPS) } } } });

/** Says what is wrong with a value, or null. */
export function wrong(value: unknown, s: Schema, where: string): string | null {
  if (value === null && s.nullable) return null;
  if (s.const !== undefined) return value === s.const ? null : `${where} must be "${s.const}"`;
  const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (s.type && (type !== s.type || (type === 'number' && !Number.isFinite(value)))) return `${where} must be a ${s.type}, not ${JSON.stringify(value)}`;
  if (s.enum && !s.enum.includes(value as string)) return `${where} must be one of ${s.enum.join(', ')}, not ${JSON.stringify(value)}`;
  if (type === 'number' && (value as number) < (s.minimum ?? -Infinity)) return `${where} must be at least ${s.minimum}`;
  if (type === 'number' && (value as number) > (s.maximum ?? Infinity)) return `${where} must be at most ${s.maximum}`;
  if (type === 'array') {
    const all = value as unknown[];
    if (all.length < (s.minItems ?? 0) || all.length > (s.maxItems ?? Infinity)) return `${where} has ${all.length} entries, but needs ${s.minItems ?? 0}${s.maxItems === s.minItems ? '' : ' or more'}`;
    for (const [i, v] of all.entries()) {
      const bad = s.items && wrong(v, s.items, `${where}[${i}]`);
      if (bad) return bad;
    }
  }
  if (type === 'object') {
    const all = value as Record<string, unknown>;
    for (const key of s.required ?? []) if (all[key] === undefined) return `${where} needs "${key}"`;
    for (const [key, v] of Object.entries(all)) {
      const field = s.properties?.[key];
      if (!field) return `${where} has no field "${key}". It can have: ${Object.keys(s.properties ?? {}).join(', ')}`;
      const bad = wrong(v, field, `${where}.${key}`);
      if (bad) return bad;
    }
  }
  return null;
}
