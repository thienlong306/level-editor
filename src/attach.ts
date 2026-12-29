import { cutPicture } from './cutout';
import { fileName, fitPicture, type Slot } from './edit';
import { pictureSize, toPng, toRoomPicture } from './files';
import { setValue } from './json';
import { parseScene, thingsOf, type Sheet, type Thing } from './scene';

/** A file on its way into a scene: where it goes, its content, and the text of scene.json that names it. */
export interface Attached { path: string; blob: Blob; text: string }
type Size = { width: number; height: number };

/** The game plays MP3 only. A file without a name was checked before. */
function checkSound(file: Blob): void {
  if (file instanceof File && file.name && !/\.mp3$/i.test(file.name)) throw new Error('Chỉ dùng được file .mp3. Hãy đổi file âm thanh sang MP3 trước.');
}

/** Gives a file to an object. {@code still} is the size of its still image, which tells the grid of a sheet. */
export async function attach(text: string, t: Thing, slot: Slot, file: Blob, still?: Size): Promise<Attached> {
  const at = (name: string): string => `objects/${t.id}/${name}`;
  if (slot === 'sheet' || slot === 'found_sheet') {
    const sheet = t.entry[slot];
    const blob = await toPng(file);
    // The tests ask for the name of the still image with an ending.
    const name = sheet?.image ?? t.entry.image!.replace(/\.png$/, slot === 'sheet' ? '_sheet.png' : '_found_sheet.png');
    const size = await pictureSize(blob);
    // Every frame is as large as the still image, so the size of the sheet tells its grid.
    const grid: Pick<Sheet, 'columns' | 'rows'> | null = still && size.width % still.width === 0 && size.height % still.height === 0
      ? { columns: size.width / still.width, rows: size.height / still.height } : null;
    if (!sheet) text = setValue(text, [...t.path, slot], { image: name, columns: 1, rows: 1, ...grid });
    else if (grid) for (const key of ['columns', 'rows'] as const) if (sheet[key] !== grid[key]) text = setValue(text, [...t.path, slot, key], grid[key]);
    return { path: at(name), blob, text };
  }
  if (slot === 'sound') checkSound(file);
  const now = t.entry[slot];
  const name = now ?? fileName(t.id, t.kind === 'target', slot);
  // A picture that was painted on the magenta of the art guide is cut out of it.
  const blob = slot === 'image' ? (await cutPicture(file, false)) ?? (await toPng(file)) : slot === 'icon' ? await toPng(file) : file;
  if (now === undefined) text = setValue(text, [...t.path, slot], name);
  if (slot === 'image') {
    // The picture may have another shape than the one before.
    const { width, height } = await pictureSize(blob);
    text = fitPicture(text, thingsOf(parseScene(text)).find((o) => o.key === t.key)!, width, height);
  }
  return { path: at(name), blob, text };
}

export type SceneSlot = 'background' | 'floor' | 'walls' | 'music' | 'ambience';

/** Gives a file to the scene itself. */
export async function attachToScene(text: string, slot: SceneSlot, file: Blob): Promise<Attached> {
  const s = parseScene(text);
  if (slot === 'music' || slot === 'ambience') {
    checkSound(file);
    const name = s.audio?.[slot] ?? `${slot}_loop.mp3`;
    if (!s.audio) text = setValue(text, ['audio'], { [slot]: name });
    else if (!s.audio[slot]) text = setValue(text, ['audio', slot], name);
    return { path: `audio/background/${name}`, blob: file, text };
  }
  const key = slot === 'background' ? 'image' : slot;
  const { blob, end } = slot === 'background' ? { blob: await toPng(file), end: 'png' } : await toRoomPicture(file);
  const now = s.background?.[key];
  const name = now?.endsWith(`.${end}`) ? now : `${slot}.${end}`;
  if (now !== name) text = s.background ? setValue(text, ['background', key], name) : setValue(text, ['background'], { [key]: name });
  if (slot === 'background' && s.targets.length + (s.pieces?.length ?? 0) === 0) {
    // Nothing stands in the scene yet, so it can take the size of the picture.
    const { width, height } = await pictureSize(blob);
    text = setValue(setValue(text, ['width'], width), ['height'], height);
  }
  return { path: `images/${name}`, blob, text };
}
