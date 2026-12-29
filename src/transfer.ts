import { strToU8, unzip, zip, type Zippable } from 'fflate';
import { below, type Disk } from './disk';
import { setValue } from './json';
import type { Place } from './store';

type Bytes = Uint8Array<ArrayBuffer>;
/** A file that the user gives, with its path. It is read only when it is needed. */
export interface Given { path: string; bytes(): Promise<Bytes> }

/** What the page remembers about where its scenes came from. */
interface Origin {
  /** True when scenes.json was uploaded too, so the whole folder can go back. */
  index: boolean;
  /** The scenes that were uploaded. The others were made here, and scenes.json of the game does not know them. */
  uploaded: string[];
}

/** The scenes that live in the browser: a folder with "scenes", "i18n" and the trash. */
export interface Workspace extends Place { root: Disk }

export const workspaceIn = (root: Disk): Workspace => ({
  root, scenes: below(root, 'scenes'), trash: below(root, 'trash'), languages: () => root.text('i18n/languages.json'),
});

const originOf = async (w: Workspace): Promise<Origin> => JSON.parse((await w.root.text('origin.json')) ?? '{"index":false,"uploaded":[]}') as Origin;

/** Folders that only hold copies, and files of the operating system. */
const NOISE = /(^|\/)(node_modules|build|dist|bin|out|\.git|\.gradle|\.trash|\.level-editor-trash|__MACOSX)\/|(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i;
const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const depth = (path: string): number => path.split('/').length;
const under = (folder: string, path: string): boolean => folder === '' || path.startsWith(`${folder}/`);
const inside = (folder: string, path: string): string => (folder === '' ? path : path.slice(folder.length + 1));

/** What an upload holds. */
export interface Upload {
  /** True when it is a whole folder "scenes" with its scenes.json; it takes the place of everything on the page. */
  whole: boolean;
  scenes: { id: string; folder: string }[];
  /** The folder of scenes.json. */
  folder: string;
  files: Given[];
}

/** Finds the scenes in what the user gave: one scene, the folder "scenes", the assets or the whole project. */
export async function inspect(given: Given[]): Promise<Upload> {
  const files = given.map((f) => ({ ...f, path: f.path.replaceAll('\\', '/').replace(/^\/+/, '') })).filter((f) => !NOISE.test(f.path));
  const found = files.filter((f) => /(^|\/)scene\.json$/.test(f.path)).sort((a, b) => depth(a.path) - depth(b.path));
  const scenes: Upload['scenes'] = [];
  for (const f of found) {
    let id: unknown;
    try {
      id = (JSON.parse(new TextDecoder().decode(await f.bytes()).replace(/^\uFEFF/, '')) as { id?: unknown }).id;
    } catch {
      throw new Error(`${f.path} không phải JSON hợp lệ`);
    }
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`${f.path} không có "id" hợp lệ`);
    if (!scenes.some((s) => s.id === id)) scenes.push({ id, folder: folderOf(f.path) }); // a copy lies deeper than the real one
  }
  if (scenes.length === 0) throw new Error('Không thấy file scene.json nào. Hãy chọn thư mục của một màn, hoặc thư mục "scenes" của game.');
  const index = files.filter((f) => /(^|\/)scenes\.json$/.test(f.path)).sort((a, b) => depth(a.path) - depth(b.path))
    .find((f) => scenes.some((s) => folderOf(s.folder) === folderOf(f.path)));
  return { whole: index !== undefined, scenes, folder: index ? folderOf(index.path) : '', files };
}

/** Puts an upload into the browser. Everything is read before anything is changed. */
export async function bring(w: Workspace, up: Upload): Promise<void> {
  const write = new Map<string, Bytes>();
  if (up.whole) {
    for (const f of up.files) if (under(up.folder, f.path)) write.set(`scenes/${inside(up.folder, f.path)}`, await f.bytes());
    const beside = folderOf(up.folder);
    const languages = up.files.find((f) => f.path === (beside ? `${beside}/i18n/languages.json` : 'i18n/languages.json'));
    if (languages && up.folder !== '') write.set('i18n/languages.json', await languages.bytes());
    await w.root.remove('scenes');
    await w.root.remove('i18n');
  } else {
    for (const { id, folder } of up.scenes) for (const f of up.files) if (under(folder, f.path)) write.set(`scenes/${id}/${inside(folder, f.path)}`, await f.bytes());
    for (const { id } of up.scenes) await w.scenes.remove(id);
  }
  for (const [path, content] of write) await w.root.write(path, content);
  const old = await originOf(w);
  const ids = up.scenes.map((s) => s.id);
  if (!up.whole) {
    let index = (await w.scenes.text('scenes.json')) ?? '{\n  "scenes": [\n  ]\n}\n';
    for (const id of ids) {
      const all = (JSON.parse(index) as { scenes: { id: string }[] }).scenes;
      if (all.some((s) => s.id === id)) continue;
      const last = all.at(-1);
      index = setValue(index, ['scenes', all.length], { id, unlock: last ? { type: 'scene_completed', scene: last.id } : { type: 'always' } });
    }
    await w.scenes.write('scenes.json', index);
  }
  const origin: Origin = { index: up.whole || old.index, uploaded: up.whole ? ids : [...new Set([...old.uploaded, ...ids])] };
  await w.root.write('origin.json', JSON.stringify(origin));
}

/** Takes a scene off the page. A scene that waited for it waits for what it waited for. */
export async function dropScene(w: Workspace, id: string): Promise<void> {
  let index = (await w.scenes.text('scenes.json'))!;
  const all = (JSON.parse(index) as { scenes: { id: string; unlock?: { type?: string; scene?: string } }[] }).scenes;
  const at = all.findIndex((s) => s.id === id);
  if (at >= 0) {
    all.forEach((s, i) => {
      if (s.unlock?.scene === id) index = setValue(index, ['scenes', i, 'unlock'], all[at].unlock ?? { type: 'always' });
    });
    index = setValue(index, ['scenes', at], undefined);
    const first = (JSON.parse(index) as { scenes: { unlock?: { type?: string } }[] }).scenes[0];
    if (first && first.unlock?.type !== 'always') index = setValue(index, ['scenes', 0, 'unlock'], { type: 'always' });
    await w.scenes.write('scenes.json', index);
  }
  await w.scenes.remove(id);
}

/** True when the whole folder "scenes" can be given back, because scenes.json of the game is there. */
export const hasIndex = async (w: Workspace): Promise<boolean> => (await originOf(w)).index;

const pack = (files: Zippable): Promise<Blob> => new Promise((yes, no) => zip(files, (e, data) => (e ? no(e) : yes(new Blob([data as Bytes], { type: 'application/zip' })))));
/** Pictures, sounds and models are packed already; packing them again only takes time. */
const add = (files: Zippable, path: string, content: Uint8Array): void => void (files[path] = [content, { level: /\.(json|txt)$/.test(path) ? 6 : 0 }]);

/** Gives one scene back as a ZIP with its folder, or everything as the folder "scenes". */
export async function pickUp(w: Workspace, id: string | null): Promise<Blob> {
  const files: Zippable = {};
  if (id === null) {
    for (const f of await w.root.list('scenes')) add(files, `scenes/${f}`, (await w.root.bytes(`scenes/${f}`))!);
    return pack(files);
  }
  for (const f of await w.scenes.list(id)) add(files, `${id}/${f}`, (await w.scenes.bytes(`${id}/${f}`))!);
  const { uploaded } = await originOf(w);
  if (!uploaded.includes(id)) {
    add(files, 'THEM-VAO-scenes.json.txt', strToU8(`Màn "${id}" là màn mới. Chép thư mục ${id} vào assets/scenes/ của game, rồi thêm mục này vào cuối danh sách trong assets/scenes/scenes.json
(đổi ID-MAN-DUNG-TRUOC thành id của màn đứng trước nó):

    { "id": "${id}", "unlock": { "type": "scene_completed", "scene": "ID-MAN-DUNG-TRUOC" } }
`));
  }
  return pack(files);
}

export async function readZip(blob: Blob): Promise<Given[]> {
  const data = new Uint8Array(await blob.arrayBuffer());
  const all = await new Promise<Record<string, Uint8Array>>((yes, no) => unzip(data, (e, r) => (e ? no(new Error('Không mở được file ZIP này.')) : yes(r))));
  return Object.entries(all).filter(([path]) => !path.endsWith('/')).map(([path, bytes]) => ({ path, bytes: async () => bytes as Bytes }));
}

const fromFile = (path: string, file: File): Given => ({ path, bytes: async () => new Uint8Array(await file.arrayBuffer()) });

/** Reads what the user chose: a folder, or a ZIP. */
export async function fromInput(files: FileList): Promise<Given[]> {
  if (files.length === 1 && /\.zip$/i.test(files[0].name)) return readZip(files[0]);
  return [...files].map((f) => fromFile(f.webkitRelativePath || f.name, f));
}

/** Reads what the user dropped on the page: folders, or a ZIP. Must be called at once in the event. */
export function fromDrop(data: DataTransfer): Promise<Given[]> {
  const entries = [...data.items].map((i) => i.webkitGetAsEntry()).filter((e) => e !== null);
  const walk = async (e: FileSystemEntry): Promise<Given[]> => {
    if (e.isFile) {
      const file = await new Promise<File>((yes, no) => (e as FileSystemFileEntry).file(yes, no));
      return /\.zip$/i.test(file.name) ? readZip(file) : [fromFile(e.fullPath, file)];
    }
    const reader = (e as FileSystemDirectoryEntry).createReader();
    const all: FileSystemEntry[] = [];
    for (;;) {
      const some = await new Promise<FileSystemEntry[]>((yes, no) => reader.readEntries(yes, no)); // it gives them in parts
      if (some.length === 0) break;
      all.push(...some);
    }
    return (await Promise.all(all.map(walk))).flat();
  };
  return Promise.all(entries.map(walk)).then((all) => all.flat());
}
