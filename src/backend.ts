import { handleDisk, type Disk } from './disk';
import { demoPlace } from './demo';
import { toBase64 } from './files';
import { overview, readScene, saveScene, type Overview, type Place, type Save } from './store';
import { fileUrl } from './view';

export interface OpenScene { text: string; texts: Record<string, string>; /** The address of every file, by its path. */ files: Map<string, string> }

/** Where the page reads and writes: the server of this computer, a folder that the user opened, or the demo in the memory. */
export interface Backend {
  kind: 'server' | 'folder' | 'demo';
  overview(): Promise<Overview & { game: boolean }>;
  read(id: string): Promise<OpenScene>;
  save(id: string, save: Save<Blob>): Promise<void>;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const answer = await fetch(`/api${path}`, init);
  const data = (await answer.json()) as T & { error?: string };
  if (!answer.ok) throw new Error(data.error ?? `Lỗi ${answer.status}`);
  return data;
}

const server: Backend = {
  kind: 'server',
  overview: () => api('/scenes'),
  read: async (id) => {
    const { text, texts, files } = await api<{ text: string; texts: Record<string, string>; files: string[] }>(`/scenes/${encodeURIComponent(id)}`);
    return { text, texts, files: new Map(files.map((f) => [f, fileUrl(id, f)])) };
  },
  save: async (id, save) => {
    const files: Record<string, string> = {};
    for (const [path, blob] of Object.entries(save.files ?? {})) files[path] = await toBase64(blob);
    await api(`/scenes/${encodeURIComponent(id)}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Level-Editor': '1' }, body: JSON.stringify({ ...save, files }),
    });
  },
};

const onPlace = (kind: 'folder' | 'demo', place: Place): Backend => ({
  kind,
  overview: async () => ({ ...(await overview(place)), game: false }),
  read: async (id) => {
    const { text, texts, files } = await readScene(place, id);
    return { text, texts, files: new Map(await Promise.all(files.map(async (f) => [f, await place.scenes.url!(`${id}/${f}`)] as const))) };
  },
  save: async (id, save) => {
    const files: Record<string, Uint8Array<ArrayBuffer>> = {};
    for (const [path, blob] of Object.entries(save.files ?? {})) files[path] = new Uint8Array(await blob.arrayBuffer());
    await saveScene(place, id, { ...save, files });
  },
});

/** The server of this computer when the page comes from it, otherwise the demo. */
export async function firstBackend(): Promise<Backend> {
  // Only the development server has an /api; a page on the web must not ask for one.
  if (import.meta.env.DEV && (await fetch('/api/scenes').then((r) => r.headers.get('content-type')?.includes('json') ?? false, () => false))) return server;
  return onPlace('demo', await demoPlace());
}

// --- A folder of the user ---

type Picker = (o: { id: string; mode: 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
type WithPermission = FileSystemDirectoryHandle & { requestPermission(o: { mode: 'readwrite' }): Promise<PermissionState> };
const picker = (): Picker | undefined => (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker?.bind(window);
export const canOpenFolder = (): boolean => picker() !== undefined;

/** Below the opened folder the assets are looked for here. */
const ASSETS = ['assets', 'src/MyGame/assets', 'src/assets', 'android/assets', 'core/assets'];
const TRASH = '.level-editor-trash';

/** A part of a folder as a folder of its own. */
function below(disk: Disk, folder: string): Disk {
  const at = (path: string): string => (path === '' ? folder : `${folder}/${path}`);
  return {
    text: (p) => disk.text(at(p)), bytes: (p) => disk.bytes(at(p)), write: (p, c) => disk.write(at(p), c),
    remove: (p) => disk.remove(at(p)), list: (p) => disk.list(at(p)), url: (p) => disk.url!(at(p)),
  };
}

export async function placeInFolder(root: Disk): Promise<Place> {
  for (const assets of ASSETS) {
    if ((await root.text(`${assets}/scenes/scenes.json`)) === null) continue;
    const trash = below(root, TRASH);
    return {
      scenes: below(root, `${assets}/scenes`), languages: () => root.text(`${assets}/i18n/languages.json`),
      trash: {
        ...trash,
        write: async (path, content) => {
          // Git shall not see the trash.
          if ((await trash.text('.gitignore')) === null) await trash.write('.gitignore', '*\n');
          await trash.write(path, content);
        },
      },
    };
  }
  if ((await root.text('scenes.json')) !== null || (await root.text('scenes/scenes.json')) !== null) {
    throw new Error('Hãy chọn thư mục dự án game (thư mục chứa "assets"), không phải thư mục bên trong nó.');
  }
  throw new Error(`Không thấy scenes.json. Hãy chọn thư mục dự án game; tool tìm ở ${ASSETS.map((a) => `${a}/scenes`).join(', ')}.`);
}

/** The last folder waits in the browser, so it can be opened again with one click. */
function memory<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((yes, no) => {
    const open = indexedDB.open('level-editor', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('folder');
    open.onerror = () => no(open.error);
    open.onsuccess = () => {
      const request = work(open.result.transaction('folder', mode).objectStore('folder'));
      request.onsuccess = () => yes(request.result);
      request.onerror = () => no(request.error);
    };
  });
}
export const lastFolder = (): Promise<FileSystemDirectoryHandle | null> =>
  memory<FileSystemDirectoryHandle | undefined>('readonly', (s) => s.get('last')).then((h) => h ?? null, () => null);

/** Opens a folder: the last one, or one that the user chooses. Must be called by a click. */
export async function openFolder(last: FileSystemDirectoryHandle | null): Promise<Backend & { name: string }> {
  const handle = last ?? (await picker()!({ id: 'game', mode: 'readwrite' }));
  if (last && (await (last as WithPermission).requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('Trình duyệt chưa được phép mở thư mục này.');
  const place = await placeInFolder(handleDisk(handle));
  await memory('readwrite', (s) => s.put(handle, 'last')).catch(() => {});
  return { ...onPlace('folder', place), name: handle.name };
}
