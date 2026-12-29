import { KEY_COLOR } from './key-color.ts';
import { OPS, type Schema } from './ops-schema.ts';

/** The commands that make sense in a chat: the scene is open already, and the page takes care of files and thumbnail. */
const CHAT_OPS = ['add', 'update', 'copy', 'remove', 'scene'];
/** The STYLE line of design/art-briefs/ai-asset-kit.md. Every prompt for a picture starts with it, so all pictures match. */
const STYLE = 'flat vector paper-cut diorama illustration, layered cut-paper look, soft drop shadows between paper layers, warm muted palette of cream, caramel brown, dusty teal, soft coral and sage green, clean simple shapes, faint paper grain, soft light from the upper left, no text, no letters, no watermark, no logo';

/** Writes the fields of a command as short lines. Fields that are only for the other kind of scene are left out. */
function fields(s: Schema, solid: boolean, skip: string[], indent = '  '): string[] {
  const other = solid ? /^2D/ : /^3D/;
  /** A sentence inside a description that is about the other kind. */
  const aside = solid ? /2D: .*?(\. |\.?$)/g : /3D: .*?(\. |\.?$)/g;
  return Object.entries(s.properties ?? {}).flatMap(([name, f]) => {
    if (f.const || skip.includes(name) || other.test(f.description ?? '')) return [];
    const kind = f.enum ? f.enum.map((v) => JSON.stringify(v)).join(' | ') : f.type;
    const inner = f.properties ? f : f.items?.properties ? f.items : null;
    const line = `${indent}${name}${s.required?.includes(name) ? ' (needed)' : ''}: ${kind}. ${f.description ?? ''}`.replace(/the picture that "look" writes|the picture of "look --view map"/g, 'the attached picture').replace(/ ?"show" lists the clips\./, '').replace(aside, '').trimEnd();
    return [line, ...(inner ? fields(inner, solid, [], `${indent}  `) : [])];
  });
}

/** The text that the user pastes into Gemini together with the picture of the scene. */
export function makePrompt(scene: object, solid: boolean, wish: string): string {
  const skip = ['files'];
  const look = fields(OPS.update, solid, [...skip, 'id']);
  const commands = CHAT_OPS.map((name) => {
    const own = name === 'add' ? ['  id (needed), kind (needed): "target" | "piece", and the fields of "update"'] : name === 'update' ? ['  id (needed), and any of:', ...look] : fields(OPS[name], solid, skip);
    return `"${name}": ${OPS[name].description}\n${own.join('\n')}`;
  });
  return `You are the level designer of a calm hidden object game. The attached picture is the scene as it is now, with a grid of coordinates and the names of the objects. You change the scene by answering with JSON that I paste into my level editor.

WHAT I WANT (answer in the language of these words):
${wish.trim() || (solid ? 'Arrange the scene well.' : 'Fill the scene with 10 fitting objects to find.')}

HOW TO ANSWER
First two or three sentences about your idea. Then exactly one \`\`\`json block of this form, and nothing after it:
{ "ops": [
  { "op": "add", "id": "red_apple", "kind": "target", "names": { "en": "Red apple", "vi": "Táo đỏ" }, ${solid ? '"box_2d": [610, 180, 690, 235], "drop": true' : '"box_2d": [610, 180, 690, 235]'} },
  { "op": "update", "id": "red_apple", ${solid ? '"turn": 30' : '"rotation": 10'} } ]${solid ? '' : `,
  "pictures": { "red_apple": "a shiny red apple with one green leaf, seen from the front" }`} }
${solid ? 'You cannot make 3D models. A new object shows as a box until I give it a model.' : 'In "pictures" describe in English, for every NEW object, what is to be painted: the object alone, its colors and from which side it is seen. No background in the words.'}

PLACES
- box_2d is [ymin, xmin, ymax, xmax], 0 to 1000, measured on the attached picture from its TOP LEFT corner. Look at the picture and point at the real place.
${solid ? '- The picture is the room from above: the top is the back. x and z are metres from the middle of the floor. "drop": true puts the object on what is below it.' : '- x and y are game numbers, as on the grid: y counts from the BOTTOM up. Prefer box_2d, and never use both in one command. The points of "move" are x and y.'}

RULES
- "target" = an object to find, "piece" = decoration that may hide a part of it. Ids: small English letters, digits, _; pieces begin with fg_. Every target needs an English and a Vietnamese name under 20 letters.
- Every object stands on, lies on or hangs from something in the picture, at a size that fits the things around it. Nothing floats.
- Fair: at least half of a target stays visible, it does not lie on another target, and it is at least 5 percent of the picture wide. Keep 5 percent away from the edge.
- Do not repeat objects that are there. Do not use fields that are not listed below. Only valid JSON: no comments, no trailing commas.

COMMANDS
${commands.join('\n\n')}

THE SCENE NOW
${JSON.stringify(scene)}
`;
}

/** The page that an assistant can read on the web: the same rules, without a scene. */
export const makeGuide = (site: string): string => `# Level Editor: guide for AI assistants

This tool edits the scenes of a hidden object game in the browser${site ? ` (${site})` : ''}. You cannot open the files of the user. You help by writing JSON:
the user presses "Gemini" in the tool, gives you the text and the picture of the scene, and pastes your answer back.

**Without the picture and the text of the scene do not invent places.** Ask the user to press "Chép câu lệnh" and "Chép ảnh màn" in the tool and to paste both.
The JSON Schema of every command is in ops.schema.json.

## The text for a 2D scene

${makePrompt({ note: 'the tool puts the scene here' }, false, '(the wish of the user)')}
## The text for a 3D scene

${makePrompt({ note: 'the tool puts the scene here' }, true, '(the wish of the user)')}
## Pictures

${objectPicture('(the object)')}

${backgroundPicture('(the place)')}
`;

export interface Answer { ops: unknown; pictures: Record<string, string> }

/** Takes the JSON out of an answer that was copied whole, with or without the words around it. */
export function readAnswer(text: string): Answer {
  const blocks = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((m) => m[1]);
  const [first, last] = [text.search(/[{[]/), Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'))];
  if (first >= 0 && last > first) blocks.push(text.slice(first, last + 1));
  if (blocks.length === 0) throw new Error('there is no JSON in the answer');
  let problem = '';
  for (const block of blocks) {
    // Copying from a page can change spaces; a comma too many at the end of a list is a usual slip.
    const clean = block.replace(/[\u00A0\u2007\u202F]/g, ' ').replace(/,(\s*[}\]])/g, '$1');
    try {
      const data = JSON.parse(clean) as { ops?: unknown; pictures?: unknown } | unknown[];
      const { ops, pictures } = Array.isArray(data) ? { ops: data, pictures: undefined } : data;
      if (!Array.isArray(ops)) throw new Error('the JSON has no list "ops"');
      const words = Object.entries((pictures ?? {}) as object).filter((e): e is [string, string] => typeof e[1] === 'string');
      return { ops, pictures: Object.fromEntries(words) };
    } catch (e) {
      problem ||= (e as Error).message;
    }
  }
  throw new Error(`the JSON cannot be read: ${problem}`);
}

export const errorReply = (message: string): string =>
  `The level editor refused your JSON and changed nothing:\n${message}\n\nCorrect this and answer with the whole JSON block again.`;

/** What the user pastes after the commands were done, with a new picture. */
export function reviewPrompt(scene: object, problems: string[], wish: string): string {
  return `I pasted your JSON. The attached picture shows the scene now. Look at every object: does it stand on something, does its size fit, is it fair to find, does it cover another one?
${problems.length > 0 ? `The level editor reports:\n- ${problems.join('\n- ')}\n` : ''}${wish.trim() ? `I also want: ${wish.trim()}\n` : ''}If something must change, answer with one \`\`\`json block with only the commands for the changes, in the same form as before ("update" for objects that are there). If all is good, say so without JSON.

THE SCENE NOW
${JSON.stringify(scene)}
`;
}

/** The words for painting one object. */
export const objectPicture = (what: string): string =>
  `${STYLE}

Paint one single object: ${what}. The object alone, whole, in the middle of a square picture, with a margin of about 10 percent on every side. The background is one flat pure magenta (${KEY_COLOR}) up to every edge, without shadow, floor or gradient. No magenta or pink in the object itself. No frame.`;

/** The words for painting several objects in one picture; the tool cuts them apart by the grid. */
export function sheetPicture(what: string[], columns: number, rows: number): string {
  return `${STYLE}

Paint ONE picture with ${what.length} separate objects in a grid of ${columns} columns and ${rows} rows, all cells of the same size. Each object alone and whole in the middle of its cell, filling about 70 percent of it, with wide empty space to its neighbors. Nothing touches or overlaps, nothing reaches into another cell.

Row by row, from left to right:
${what.map((w, i) => `${i + 1}. (row ${Math.floor(i / columns) + 1}, column ${(i % columns) + 1}) ${w}`).join('\n')}
${what.length < columns * rows ? 'The cells that are left stay empty.\n' : ''}
The background is one flat pure magenta (${KEY_COLOR}) everywhere, up to every edge, without shadow, floor, gradient or lines between the cells. No magenta or pink in the objects. No numbers, no words, no frame.`;
}

export const backgroundPicture = (what: string): string =>
  `${STYLE}

Paint the background of a hidden object game: ${what}. Square picture, seen straight from the front, evenly lit, with many shelves, tables, corners and floor areas where small objects are placed later. Leave these places empty. No people, no animals, no frame.`;
