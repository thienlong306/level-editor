import { copyFolder, type Disk } from './disk.ts';
import { filesOf, type SceneFile } from './files.ts';
import { setValue } from './json.ts';

/** The names the game allows for a scene and for an object. */
const ID = /^[A-Za-z0-9_-]+$/;
/** The places where the tool may write a file, and the kinds of files. */
const UPLOAD = /^(images|audio\/background|objects\/[A-Za-z0-9_-]+)\/[A-Za-z0-9_-]+\.(png|jpg|glb|mp3)$/;

/** Why something was not done. The number is the one a server answers with: 400 wrong, 404 not there, 409 changed by somebody else. */
export class StoreError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Where the scenes of a game lie. */
export interface Place {
  /** The folder "scenes" with scenes.json. */
  scenes: Disk;
  /** Where deleted and replaced files go. It must not be in the assets, because everything there goes into the game. */
  trash: Disk;
  /** The text of i18n/languages.json of the game, or null. */
  languages(): Promise<string | null>;
}
export interface Language { code: string; name: string }
export interface Overview { scenes: { id: string; available: boolean }[]; languages: Language[] }
export interface SceneTexts { text: string; texts: Record<string, string>; files: string[] }

/** The files of a new object that is made from another one: the id of that one, and for each file its old and its new name. */
export type NewObjects = Record<string, { from: string; files: Record<string, string> }>;

/** What the tool gives when it saves. */
export interface Save<Content = Uint8Array<ArrayBuffer>> {
  /** scene.json as the tool has read it (null for a scene that is new), and as it shall be. */
  base: string | null;
  text: string;
  /** The same for the texts, by language code. */
  baseTexts?: Record<string, string>;
  texts?: Record<string, string>;
  created?: NewObjects;
  /** New files, by their path from the folder of the scene. */
  files?: Record<string, Content>;
}

interface Index { scenes: { id: string; available?: boolean }[] }

async function languagesOf(place: Place): Promise<Language[]> {
  const text = await place.languages();
  if (text === null) return [{ code: 'en', name: 'English' }, { code: 'vi', name: 'Tiếng Việt' }];
  return (JSON.parse(text) as { languages: Language[] }).languages.map(({ code, name }) => ({ code, name }));
}

/** The scenes in the order of scenes.json, and the languages. */
export async function overview(place: Place): Promise<Overview> {
  const index = await place.scenes.text('scenes.json');
  if (index === null) throw new StoreError(404, 'Không thấy scenes.json');
  return { scenes: (JSON.parse(index) as Index).scenes.map((s) => ({ id: s.id, available: s.available !== false })), languages: await languagesOf(place) };
}

export async function readScene(place: Place, id: string): Promise<SceneTexts> {
  if (!ID.test(id)) throw new StoreError(400, 'Id của màn không hợp lệ');
  const text = await place.scenes.text(`${id}/scene.json`);
  if (text === null) throw new StoreError(404, `Màn ${id} chưa có scene.json`);
  const texts: Record<string, string> = {};
  for (const { code } of await languagesOf(place)) texts[code] = (await place.scenes.text(`${id}/i18n/${code}.json`)) ?? '{\n}\n';
  return { text, texts, files: await place.scenes.list(id) };
}

const objectIds = (s: SceneFile): Set<string> => new Set([...(s.pieces ?? []), ...(s.targets ?? [])].map((o) => o.id ?? ''));

function parseSceneFile(text: string, id: string): SceneFile {
  let data: SceneFile;
  try {
    data = JSON.parse(text) as SceneFile;
  } catch {
    throw new StoreError(400, 'Nội dung không phải JSON hợp lệ');
  }
  if (data?.id !== id) throw new StoreError(400, 'Id trong scene.json không khớp thư mục');
  for (const object of objectIds(data)) if (!ID.test(object)) throw new StoreError(400, `Id của vật không hợp lệ: ${object}`);
  return data;
}

/**
 * Writes a scene, only if its files are still the ones the tool has read, and keeps the folders of the objects in step with it: a new
 * object gets its files, and the folder of an object that is gone goes to the trash, from where it comes back when the object does.
 */
export async function saveScene(place: Place, id: string, save: Save): Promise<void> {
  const { scenes, trash } = place;
  const { base, text, baseTexts = {}, texts = {}, created = {}, files = {} } = save;
  if (!ID.test(id)) throw new StoreError(400, 'Id của màn không hợp lệ');
  const changed = new StoreError(409, 'Màn này đã bị sửa ở nơi khác sau khi bạn mở. Hãy tải lại màn trước khi lưu.');
  if ((await scenes.text(`${id}/scene.json`)) !== base) throw base === null ? new StoreError(409, `Đã có màn tên ${id}`) : changed;
  const next = parseSceneFile(text, id);
  const before = base === null ? {} : parseSceneFile(base, id);
  if (!next.targets?.length) throw new StoreError(400, 'Màn cần ít nhất một vật cần tìm, nếu không game sẽ không mở được.');
  const index = base === null ? await scenes.text('scenes.json') : '';
  if (index === null) throw new StoreError(404, 'Không thấy scenes.json');
  if (base === null && (JSON.parse(index) as Index).scenes.some((s) => s.id === id)) throw new StoreError(409, `scenes.json đã có màn ${id}`);
  const languages = (await languagesOf(place)).map((l) => l.code);
  for (const [code, words] of Object.entries(texts)) {
    if (!languages.includes(code)) throw new StoreError(400, `Không có ngôn ngữ ${code}`);
    JSON.parse(words);
    const now = await scenes.text(`${id}/i18n/${code}.json`);
    if (now !== null && now !== baseTexts[code]) throw changed;
  }
  for (const name of Object.keys(files)) if (!UPLOAD.test(name)) throw new StoreError(400, `Tên file không hợp lệ: ${name}`);
  for (const { from, files: names } of Object.values(created)) {
    if (!ID.test(from)) throw new StoreError(400, 'Id của vật gốc không hợp lệ');
    for (const [name, copy] of Object.entries(names)) if (/[\\/]|^\.\.?$/.test(name) || /[\\/]|^\.\.?$/.test(copy)) throw new StoreError(400, 'Tên file không hợp lệ');
  }

  const now = objectIds(next);
  const old = objectIds(before);
  const objects = `${id}/objects`;
  const there = async (disk: Disk, folder: string): Promise<boolean> => (await disk.list(folder)).length > 0;
  /** Puts the folder of an object into the trash; one with the same name that lies there gets the time behind its name. */
  const discardObject = async (object: string): Promise<void> => {
    const to = `${id}/${object}`;
    if (await there(trash, to)) {
      await copyFolder(trash, to, trash, `${to}~${Date.now()}`);
      await trash.remove(to);
    }
    await copyFolder(scenes, `${objects}/${object}`, trash, to);
    await scenes.remove(`${objects}/${object}`);
  };
  const discardFile = async (name: string): Promise<void> => {
    const content = await scenes.bytes(`${id}/${name}`);
    if (content === null) return;
    const to = `${id}/files/${name}`;
    const last = await trash.bytes(to);
    if (last !== null) await trash.write(`${to}~${Date.now()}`, last);
    await trash.write(to, content);
    await scenes.remove(`${id}/${name}`);
  };

  const made: string[] = [];
  try {
    for (const object of now) {
      const to = `${objects}/${object}`;
      if (old.has(object) || (await there(scenes, to))) continue;
      made.push(to);
      const source = created[object];
      if (!source) await copyFolder(trash, `${id}/${object}`, scenes, to);
      else {
        for (const [name, copy] of Object.entries(source.files)) {
          const content = await scenes.bytes(`${objects}/${source.from}/${name}`);
          if (content) await scenes.write(`${to}/${copy}`, content); // the game draws a placeholder for a missing file
        }
      }
    }
    for (const [name, content] of Object.entries(files)) {
      await discardFile(name);
      await scenes.write(`${id}/${name}`, content);
    }
    await scenes.write(`${id}/scene.json`, text);
  } catch (e) {
    for (const folder of made) await scenes.remove(folder);
    throw e;
  }
  for (const [code, words] of Object.entries(texts)) await scenes.write(`${id}/i18n/${code}.json`, words);
  for (const object of old) if (!now.has(object)) await discardObject(object);
  const named = filesOf(next);
  for (const file of filesOf(before)) if (!named.has(file)) await discardFile(file);
  if (base === null) {
    // The game reads the scene from now on. It opens when the one before it is completed.
    const all = (JSON.parse(index) as Index).scenes;
    const last = all.at(-1);
    const unlock = last ? { type: 'scene_completed', scene: last.id } : { type: 'always' };
    await scenes.write('scenes.json', setValue(index, ['scenes', all.length], { id, unlock }));
  }
}
