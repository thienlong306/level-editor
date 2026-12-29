/**
 * The level editor for an agent such as Gemini: it reads and changes scenes with commands instead of a mouse.
 * Run "node cli/level.ts help". Everything it says is JSON on the standard output; an error is
 * {"error": "..."} with exit code 1. The guide is GEMINI.md.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { projectOf, runTests } from '../server/game.ts';
import { scenesFolder } from '../server/where.ts';
import { fullSchema, OPS } from '../src/ops-schema.ts';
import { withEditor } from './browser.ts';

const HELP = {
  commands: {
    'list': 'the scenes',
    'show <scene> [--all]': 'what is in a scene, with places and sizes; --all also for many pieces',
    'look <scene> --out <file.png> [--clean] [--ids a,b] [--view map|front|right|back|left] [--turn <deg>] [--tilt <deg>] [--zoom <n>]': 'writes a picture of the scene. The map (default) shows the whole scene, so box_2d refers to it; it has a grid and names unless --clean. The other views are for 3D',
    'apply <file.json | -> [--dry-run] [--out <file.png>]': 'does the commands of a file and saves. --dry-run saves nothing. --out also writes the map afterwards',
    'check <scene>': 'lists what is wrong',
    'schema [<command>]': 'the JSON Schema of the file for "apply", or of one command',
    'test': 'runs the tests of the game (about one minute)',
  },
  file: { scene: 'scene_03_garden', ops: [{ op: 'update', id: 'teddy_bear', x: 300, y: 1010 }] },
  ops: Object.fromEntries(Object.entries(OPS).map(([name, s]) => [name, s.description])),
};
const TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg' };
const SIDES: Record<string, number> = { front: 0, right: 90, back: 180, left: 270 };

let scenes = '';

/** Reads every file that the commands name, so the page can have them. */
async function readFiles(ops: unknown, folder: string): Promise<Record<string, { type: string; base64: string }>> {
  const out: Record<string, { type: string; base64: string }> = {};
  for (const op of Array.isArray(ops) ? ops : []) {
    for (const path of Object.values((op as { files?: Record<string, unknown> } | null)?.files ?? {})) {
      if (typeof path !== 'string' || out[path]) continue;
      const type = TYPES[extname(path).toLowerCase()];
      if (!type) throw new Error(`${path}: only ${Object.keys(TYPES).join(', ')} files can be used`);
      const content = await readFile(resolve(folder, path)).catch(() => {
        throw new Error(`there is no file ${resolve(folder, path)}`);
      });
      out[path] = { type, base64: content.toString('base64') };
    }
  }
  return out;
}

async function write(path: string, content: Buffer): Promise<void> {
  await mkdir(dirname(resolve(path)), { recursive: true });
  await writeFile(path, content);
}

async function readInput(): Promise<string> {
  let text = '';
  for await (const part of process.stdin) text += String(part);
  return text;
}

/** Writes JSON with one line for each field and for each entry of a list: easy to read, and short. */
function lines(value: unknown): string {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return JSON.stringify(value);
  const fields = Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => {
    const long = Array.isArray(v) && v.length > 0 && (typeof v[0] === 'object' || String(v[0]).length > 30);
    return ` ${JSON.stringify(k)}: ${long ? `[\n${v.map((o) => `  ${JSON.stringify(o)}`).join(',\n')}\n ]` : JSON.stringify(v)}`;
  });
  return `{\n${fields.join(',\n')}\n}`;
}

async function main(): Promise<unknown> {
  const { values: v, positionals: [command = 'help', name] } = parseArgs({
    allowPositionals: true,
    options: {
      all: { type: 'boolean' }, clean: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, out: { type: 'string' }, ids: { type: 'string' },
      view: { type: 'string' }, turn: { type: 'string' }, tilt: { type: 'string' }, zoom: { type: 'string' },
    },
  });
  const needed = (what: string): string => {
    if (!name) throw new Error(`"${command}" needs ${what}`);
    return name;
  };
  const number = (key: 'turn' | 'tilt' | 'zoom', usual: number): number => {
    const n = v[key] === undefined ? usual : Number(v[key]);
    if (!Number.isFinite(n) || (key === 'zoom' && n <= 0)) throw new Error(`--${key} must be a number`);
    return n;
  };

  if (command !== 'help' && command !== 'schema') {
    const own = scenesFolder();
    if (!own) throw new Error('no game is named. Write local.json beside package.json: { "scenes": "<path to the folder assets/scenes of the game>" }');
    scenes = own;
  }

  switch (command) {
    case 'help': return HELP;
    case 'schema':
      if (!name) return fullSchema();
      if (!OPS[name]) throw new Error(`there is no command ${name}; there are ${Object.keys(OPS).join(', ')}`);
      return OPS[name];
    case 'list': return JSON.parse(await readFile(resolve(scenes, 'scenes.json'), 'utf8'));
    case 'test': {
      const { ok, count, failures, log } = await runTests(projectOf(scenes));
      if (!ok) process.exitCode = 1;
      return { ok, count, failures, ...(!ok && failures.length === 0 && { log }) };
    }
    case 'show': return withEditor(scenes, needed('the id of a scene'), true, (e) => e.describe(v.all === true));
    case 'check': return withEditor(scenes, needed('the id of a scene'), true, async (e) => ({ scene: name, problems: await e.problems() }));
    case 'look': {
      const scene = needed('the id of a scene');
      if (!v.out) throw new Error('"look" needs --out <file.png>');
      const view = v.view ?? (v.turn || v.tilt || v.zoom ? 'front' : 'map');
      if (view !== 'map' && SIDES[view] === undefined) throw new Error(`--view must be map, ${Object.keys(SIDES).join(', ')}`);
      const side = view === 'map' ? undefined : { turn: number('turn', SIDES[view]), tilt: number('tilt', 40), zoom: number('zoom', 1) };
      return withEditor(scenes, scene, true, async (e) => {
        if (side && !(await e.solid())) throw new Error('--view, --turn, --tilt and --zoom are only for 3D scenes');
        await write(v.out!, await e.picture({ marks: !v.clean, ids: v.ids?.split(','), side }));
        return { picture: resolve(v.out!), ...(!side && { note: 'box_2d [ymin, xmin, ymax, xmax] in thousandths of this picture can be used in "apply"' }) };
      });
    }
    case 'apply': {
      const source = needed('a JSON file, or - for the standard input');
      const text = source === '-' ? await readInput() : await readFile(source, 'utf8');
      let file: { scene?: unknown; ops?: unknown };
      try {
        file = JSON.parse(text.replace(/^\uFEFF/, '')) as typeof file;
      } catch (e) {
        throw new Error(`${source} is not valid JSON: ${(e as Error).message}`);
      }
      if (typeof file?.scene !== 'string') throw new Error('the file needs "scene" (the id of a scene) and "ops" (a list of commands)');
      const scene = file.scene;
      const files = await readFiles(file.ops, source === '-' ? process.cwd() : dirname(resolve(source)));
      return withEditor(scenes, scene, false, async (e) => {
        const done = await e.run(scene, file.ops, files);
        const problems = await e.problems();
        if (v.out) await write(v.out, await e.picture({ marks: !v.clean, ids: v.ids?.split(',') }));
        const failed = v['dry-run'] ? null : await e.save();
        if (failed) throw new Error(`nothing was saved: ${failed}`);
        return { scene, saved: !v['dry-run'], done, problems, ...(v.out && { picture: resolve(v.out) }) };
      });
    }
    default: throw new Error(`there is no command "${command}". Commands: ${Object.keys(HELP.commands).join(' | ')}`);
  }
}

try {
  console.log(lines(await main()));
} catch (e) {
  console.log(JSON.stringify({ error: (e as Error).message }));
  process.exitCode = 1;
}
